# Print EP and lot boundary

A static frontend for the ArcGIS Online Experience Builder Embed widget for printing cadastral lot boundaries using Enclosre permit boundary


## User flow

1. Opening the app loads the configured ArcGIS Online services.
2. Upload a zipped shapefile (.shp, .shx, .dbf and .prj). 
3. Expand Shapefile style below upload to adjust line colour/width, point size and polygon fill/opacity.
4. Choose 1–3 total regions, review the numbered frames, then click **Confirm regions**.
5. Set JPG/TIFF, paper size, orientation and DPI. Tile detail is automatic.
   Optionally include a single PDF, then **Export map sheets**.

## Configured services

Edit to change services:

- CADASTRAL_SERVICE_URL: the ArcGIS Online utility.arcgis.com service proxy root
- OUTLINE_LAYER_URL: the proxy root plus /23
- LABEL_LAYER_URL: the proxy root plus /1


## Embedding

Host the static files over HTTPS, then put the app URL in the Experience Builder Embed
widget. The map starts over Sydney and stays in the upper pane. The upload, region review
and export controls scroll independently below it. There are no Fit area or Compact map
buttons; uploading automatically fits the shapefile, and each region has a View button. The iframe must
permit JavaScript, file selection, downloads and sign-in dialogs. If using sandboxed iframe
HTML, appropriate allowances include allow-scripts, allow-same-origin, allow-forms,
allow-downloads and allow-popups. Test in the published experience as enterprise policies
may restrict these operations.



## Hosting and checks

Use VS Code Live Server or any static host with JavaScript MIME types for .mjs.
The project is entirely frontend JavaScript; no  server is needed.
For GitHub Pages, select GitHub Actions under Settings > Pages; the included workflow
publishes only the app files. Internet access is required for ArcGIS, shpjs and jsPDF.


## Files in this project

| File | Purpose |
| --- | --- |
| index.html | Widget controls and map container |
| styles.css | Widget layout and styling |
| app.mjs | Upload, sign-in, preview and UI workflow |
| config.mjs | Layer URLs and export defaults; edit this for configuration |
| shapefile-local.mjs | Browser shapefile geometry conversion |
| regions.mjs | Region splitting, page dimensions and tile planning |
| export-engine.mjs | Request map tiles and create per-region images and PDF |
| print-rendering.mjs | Print label/stroke sizing and georeferenced image placement |
| image-formats.mjs | TIFF and JPEG encoding with print DPI |
| tile-export.mjs | Draw shapefile overlays and package ZIP downloads |
| tests/export.test.mjs | Functional checks for the exporter |
| .github/workflows/pages.yml | GitHub Pages deployment |
