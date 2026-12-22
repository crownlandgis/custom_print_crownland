import { CONFIG, resolveMapService } from "./config.mjs";
import { toFeatureCollection } from "./shapefile-local.mjs";
import { splitExtent, pageSize } from "./regions.mjs";
import { exportMaps } from "./export-engine.mjs";

const $ = (id) => document.getElementById(id);
const state = { layers: [], graphics: [], extent: null, regions: [], approved: false, sources: [], busy: false, urls: [], controller: null };
const colours = ["#177e89", "#9a5ad1", "#d08013"];
function status(message, error = false) { $("app-status").textContent = message; $("app-status").classList.toggle("error", error); }
function friendlyError(error) {
  const codes = [error.code, error.details?.httpStatus, error.details?.raw?.code, error.details?.raw?.error?.code];
  if (codes.some((code) => Number(code) === 403) || /403|GWM_0003|permissions to access/i.test(error.message || "")) {
    return "ArcGIS Online denied access to the service proxy (403). Check the layer item's sharing and stored service credentials. A private item may also require ArcGIS Online sign-in.";
  }
  return `${error.message || error}. If the browser reports CORS, the service must allow ${location.origin}, including its token and image endpoints.`;
}
function style() {
  const width = Number($("line-width").value), pointSize = Number($("point-size").value);
  if (!(width >= .5 && width <= 8 && pointSize >= 2 && pointSize <= 24)) throw new Error("Use a line width of 0.5–8 and point size of 2–24.");
  return { stroke: $("stroke").value, width, pointSize, fill: $("fill").value, fillOpacity: Number($("fill-opacity").value) / 100 };
}
function colourArray(hex, alpha) { return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), alpha]; }
function symbol(type, appearance) {
  const outline = { color: appearance.stroke, width: appearance.width };
  if (["point", "multipoint"].includes(type)) return { type: "simple-marker", color: appearance.stroke, size: appearance.pointSize, outline };
  if (type === "polyline") return { type: "simple-line", ...outline };
  return { type: "simple-fill", color: colourArray(appearance.fill, appearance.fillOpacity), outline };
}
function syncControls() {
  $("upload").disabled = state.busy;
  $("file").disabled = state.busy;
  $("style-controls").disabled = state.busy || !state.extent;
  $("region-controls").disabled = state.busy || !state.extent;
  $("export-settings").disabled = state.busy || !state.approved;
  $("export").disabled = state.busy || !state.approved || !state.sources.length;
  $("retry-signin").disabled = state.busy;
}
function invalidateDownloads() {
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls = []; $("downloads").hidden = true; $("download-links").replaceChildren();
}
function addDownload(name, blob, label = name) {
  const url = URL.createObjectURL(blob); state.urls.push(url);
  const link = document.createElement("a"); link.href = url; link.download = name;
  link.textContent = label; link.className = "download"; $("download-links").append(link);
  link.target = "_blank";
}

async function initialize() {
  // Await SDK initialization explicitly; independent module tags can race.
  await import("https://js.arcgis.com/5.2/index.js");
  const [FeatureLayer, Field, Graphic, Polygon, Extent, MapImageLayer, GraphicsLayer, request, identityManager, ServerInfo, webMercatorUtils] = await $arcgis.import([
    "@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/layers/support/Field.js", "@arcgis/core/Graphic.js",
    "@arcgis/core/geometry/Polygon.js", "@arcgis/core/geometry/Extent.js", "@arcgis/core/layers/MapImageLayer.js",
    "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/request.js", "@arcgis/core/identity/IdentityManager.js",
    "@arcgis/core/identity/ServerInfo.js", "@arcgis/core/geometry/support/webMercatorUtils.js",
  ]);
  const mapElement = document.querySelector("arcgis-map");
  await mapElement.viewOnReady();
  const view = mapElement.view, map = mapElement.map;
  const defaults = CONFIG.exportDefaults;
  $("paper").value = defaults.paper;
  $("orientation").value = defaults.orientation;
  $("dpi").value = String(defaults.dpi);
  function updateResolutionChoices() {
    for (const option of $("dpi").options) {
      const size = pageSize($("paper").value, $("orientation").value, Number(option.value));
      option.disabled = size.width * size.height > CONFIG.maxPagePixels;
    }
    if ($("dpi").selectedOptions[0].disabled) $("dpi").value = "300";
  }
  updateResolutionChoices();
  $("paper").addEventListener("change", updateResolutionChoices);
  $("orientation").addEventListener("change", updateResolutionChoices);
  const regionLayer = new GraphicsLayer({ title: "Approved export regions" });
  map.add(regionLayer);
  identityManager.registerServers(CONFIG.tokenServers.map((server) => new ServerInfo(server)));
  // No assumption of shared authentication with the containing Experience Builder app.
  const goTo = async (extent) => { try { await view.goTo(Extent.fromJSON(extent).expand(1.08)); } catch (error) { if (error.name !== "AbortError") status(error.message, true); } };

  function clearSources() {
    for (const { layer } of state.sources) { map.remove(layer); layer.destroy(); }
    state.sources = [];
  }
  function resetApproval() {
    state.approved = false; invalidateDownloads();
    $("approval-status").textContent = "Review the coloured regions, then approve to continue.";
    syncControls();
  }
  function updateRegions() {
    if (!state.extent) return;
    resetApproval();
    state.regions = splitExtent(state.extent, Number($("region-count").value), $("split-direction").value);
    regionLayer.removeAll(); $("region-list").replaceChildren();
    // Overall bounds stay visible as a dashed frame.
    regionLayer.add(new Graphic({ geometry: Polygon.fromExtent(Extent.fromJSON(state.extent)),
      symbol: { type: "simple-fill", style: "none", outline: { color: "#354d42", width: 2, style: "dash" } } }));
    for (const [index, extent] of state.regions.entries()) {
      const geometry = Polygon.fromExtent(Extent.fromJSON(extent));
      regionLayer.add(new Graphic({ geometry,
        symbol: { type: "simple-fill", color: colourArray(colours[index], .06), outline: { color: colours[index], width: 2 } },
        popupTemplate: { title: `Export region ${index + 1}`, content: "One print sheet will be created for this region." } }));
      regionLayer.add(new Graphic({ geometry: geometry.extent.center,
        symbol: { type: "text", text: `Region ${index + 1}`, color: colours[index], haloColor: "white", haloSize: 2, font: { size: 12, weight: "bold" } } }));
      const row = document.createElement("div"); row.className = "region-row"; row.style.setProperty("--region", colours[index]);
      const label = document.createElement("span"); label.textContent = `Region ${index + 1} · one map sheet`;
      const button = document.createElement("button"); button.textContent = "View"; button.addEventListener("click", () => goTo(extent));
      row.append(label, button); $("region-list").append(row);
    }
  }
  function applyStyle() {
    try {
      const appearance = style();
      for (const layer of state.layers) layer.renderer = { type: "simple", symbol: symbol(layer.geometryType, appearance) };
      $("opacity-value").textContent = `${Math.round(appearance.fillOpacity * 100)}%`;
      document.querySelector(".key i").style.background = appearance.stroke;
      invalidateDownloads();
    } catch (error) { status(error.message, true); }
  }

  $("upload").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", async () => {
    const file = $("file").files[0]; if (!file) return;
    const candidates = [];
    state.busy = true; syncControls();
    status(`Reading ${file.name} locally…`);
    try {
      if (!/\.zip$/i.test(file.name)) throw new Error("Choose a ZIP shapefile.");
      const { default: shp } = await import("https://cdn.jsdelivr.net/npm/shpjs@6.2.0/dist/shp.esm.js");
      const collection = toFeatureCollection(await shp(await file.arrayBuffer()));
      const graphics = [];
      for (const item of collection.layers) {
        const source = item.featureSet.features.map((feature) => {
          const graphic = Graphic.fromJSON(feature);
          graphic.geometry = webMercatorUtils.geographicToWebMercator(graphic.geometry);
          graphics.push(graphic); return graphic;
        });
        const layer = new FeatureLayer({ title: item.layerDefinition.name, objectIdField: "FID", source,
          fields: item.layerDefinition.fields.map((field) => Field.fromJSON(field)),
          renderer: { type: "simple", symbol: symbol(source[0].geometry.type, style()) } });
        candidates.push(layer); await layer.load();
      }
      const bounds = await Promise.all(candidates.map((layer) => layer.queryExtent()));
      let extent = bounds.reduce((combined, { extent }) => extent ? combined ? combined.union(extent) : extent.clone() : combined, null);
      if (!extent) throw new Error("No valid geometry was found.");
      // A point or horizontal/vertical line needs a small usable export envelope.
      if (!extent.width) { extent.xmin -= 50; extent.xmax += 50; }
      if (!extent.height) { extent.ymin -= 50; extent.ymax += 50; }
      for (const layer of state.layers) { map.remove(layer); layer.destroy(); }
      state.layers = candidates; map.addMany(candidates);
      state.extent = extent.toJSON(); state.graphics = graphics.map((graphic) => graphic.geometry.toJSON());
      map.reorder(regionLayer, map.layers.length - 1);
      $("extent-values").textContent = JSON.stringify(state.extent, null, 2);
      $("file-summary").textContent = `${file.name} · ${graphics.length.toLocaleString()} feature${graphics.length === 1 ? "" : "s"}`;
      $("map-empty").hidden = true;
      updateRegions(); await goTo(state.extent);
      status("Shapefile added. Adjust its appearance and review the export regions.");
    } catch (error) {
      for (const layer of candidates) if (!state.layers.includes(layer)) layer.destroy();
      status(`Unable to add shapefile: ${error.message}`, true);
    } finally { state.busy = false; $("file").value = ""; syncControls(); }
  });
  for (const id of ["stroke", "line-width", "point-size", "fill", "fill-opacity"]) $(id).addEventListener("input", applyStyle);
  for (const id of ["region-count", "split-direction"]) $(id).addEventListener("change", updateRegions);

  async function loadSources() {
    state.busy = true; syncControls(); invalidateDownloads();
    clearSources();
    const pending = [];
    try {
      const settings = [CONFIG.outline, CONFIG.labels].map(resolveMapService).filter(Boolean);
      // Let the SDK load the Online service proxy. Do not force a separate
      // username/password sign-in to the original standalone NSW server.
      if (!settings.length) throw new Error("Enable and configure at least one map service.");
      // Identical services with identical sublayers need only one request per tile.
      const unique = settings.filter((setting, i) => settings.findIndex((s) => s.url === setting.url && JSON.stringify(s.sublayerIds) === JSON.stringify(setting.sublayerIds)) === i);
      for (const setting of unique) {
        status(`Loading ${setting.title}… Sign in if prompted.`);
        const layer = new MapImageLayer({ title: setting.title, url: setting.url,
          ...(setting.sublayerIds ? { sublayers: setting.sublayerIds.map((id) => ({ id, visible: true })) } : {}) });
        pending.push({ ...setting, layer });
        await layer.load();
      }
      clearSources(); state.sources = pending;
      pending.forEach(({ layer }, index) => map.add(layer, index));
      $("retry-signin").hidden = true;
      status(state.extent ? "Cadastral layers loaded. Review your regions and export." : "Cadastral layers loaded. Upload a shapefile to begin.");
    } catch (error) {
      pending.forEach(({ layer }) => layer.destroy());
      $("retry-signin").hidden = false;
      status(`Could not load cadastral layers. ${friendlyError(error)}`, true);
    } finally { state.busy = false; syncControls(); }
  }
  $("approve").addEventListener("click", () => {
    state.approved = true;
    $("approval-status").textContent = `${state.regions.length} region${state.regions.length === 1 ? "" : "s"} approved. Changes to the split require approval again.`;
    syncControls();
    status(state.sources.length ? "Regions approved. Choose the image format and export." : "Regions approved. Use Sign in / retry to connect the cadastral layers before export.");
  });
  $("retry-signin").addEventListener("click", loadSources);
  $("export-settings").addEventListener("change", invalidateDownloads);
  $("cancel").addEventListener("click", () => state.controller?.abort());
  $("export").addEventListener("click", async () => {
    if (!state.approved || !state.sources.length) return;
    for (const field of document.querySelectorAll("#export-settings input")) {
      if (!field.reportValidity()) return;
    }
    const controller = new AbortController(); state.controller = controller; state.busy = true;
    syncControls(); invalidateDownloads(); $("cancel").hidden = false; $("progress").hidden = false;
    try {
      const options = { paper: $("paper").value,
        orientation: $("orientation").value, dpi: Number($("dpi").value),
        format: $("format").value,
        includePDF: $("include-pdf").checked, style: style() };
      const result = await exportMaps({ request, Extent, regions: state.regions, sources: state.sources,
        geometries: state.graphics, options, signal: controller.signal,
        onProgress: (message, percent) => { $("export-progress").textContent = message; $("progress").value = percent; } });
      addDownload("map_sheets.zip", result.zip, "Download all map sheets (ZIP)");
      for (const { name, blob } of result.artifacts) addDownload(name, blob);
      $("downloads").hidden = false; $("progress").value = 100;
      $("export-progress").textContent = `Complete. Choose a download below.${result.manifest.warning ? " " + result.manifest.warning : ""}`;
      status(`Your map sheets are ready. Each approved region has its own image.${result.manifest.warning ? " " + result.manifest.warning : ""}`);
    } catch (error) {
      $("export-progress").textContent = controller.signal.aborted ? "Export cancelled. You can start again." : `Export failed: ${error.message}`;
      if (!controller.signal.aborted) status(friendlyError(error), true);
    } finally { state.busy = false; state.controller = null; $("cancel").hidden = true; syncControls(); }
  });
  window.addEventListener("pagehide", invalidateDownloads);
  syncControls();
  await loadSources();
}

initialize().catch((error) => status(`Unable to initialize the map: ${error.message}. Check your network connection and reload.`, true));
