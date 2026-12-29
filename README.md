# NOVA GEO INTELLIGENCE

Browser-only photo geolocation research prototype. Hosted on GitHub Pages.

## Four-stage analysis

1. **EXIF / XMP / IPTC** — Read metadata locally. GPS stays hidden until the user explicitly chooses to display it.
2. **AI geolocation** — GeoCLIP Large (Q4, approximately 236.8 MB model weights) embeds the photo and compares it against the model's 100,000-coordinate GPS gallery. The browser uses ONNX Runtime Web with WASM CPU. For non-square photos, the app uses a center crop and up to four corner crops, then averages the normalized embeddings.
3. **Visual reference search** — Japanese and English OCR runs locally with Tesseract.js. Safe text/place-name queries are sent to Wikimedia Commons to find public reference images. The selected local photo and downloaded thumbnails are compared using FAST keypoints and oriented BRIEF descriptors.
4. **Map / OSINT corroboration** — The app queries OpenStreetMap Overpass around the top GeoCLIP candidates for named places, roads, buildings, water features, natural features, tourism and historic tags. OCR place names are compared with nearby map names. Candidates can be re-ranked only when explicit corroborating evidence exists: OCR/map-name matches or visually matching public Commons images with GPS metadata near a candidate.

## Privacy and network use

- The original selected photo is decoded and analysed in the browser; the image itself is not uploaded.
- EXIF, GPS and OCR are processed locally. Exact EXIF GPS remains hidden until the user explicitly reveals it.
- OCR place/name search phrases are sent to Wikimedia Commons. Candidate coordinates are sent to public OpenStreetMap Overpass endpoints. These are external requests needed for the corroboration stages.
- The GeoCLIP model, Tesseract OCR runtime/language files, Commons thumbnails and map tiles are downloaded from their respective public services.
- The OCR query filter excludes obvious contact / telephone / postal-address lines. It is not a guarantee that all sensitive text can be recognized and filtered perfectly.
- The application is intended for public landmarks and general scene research. Do not use it to identify a private person's home, routine or sensitive whereabouts.

## Important accuracy limits

- GeoCLIP returns a ranking over its 100,000-coordinate gallery. Its rank or softmax-derived gallery score is **not** a calibrated probability and is not an exact GPS fix. A true location may be absent from the gallery.
- Multi-crop can help when a landmark occupies only part of a wide/tall image, but can also change rankings. It is not a measured accuracy guarantee.
- Commons is a limited public-image search, not a search of the entire Internet and not a general Google-style reverse image search.
- FAST + BRIEF match counts are supporting visual evidence, not a calibrated confidence score. They are sensitive to viewpoint, resolution, lighting and image compression.
- OpenStreetMap corroboration evaluates map features around candidate coordinates; it does not automatically compare Street View panoramas, exact rooflines, shadows or manholes. OSM coverage varies by location.
- When OCR, Commons or Overpass is unavailable, GeoCLIP results remain available and the UI reports the missing corroboration stage.
- The model and APIs have not been validated against a comprehensive, independently labelled real-photo benchmark. Do not treat results as proof of a person's location.

## Development and tests

No build step is required. Open the GitHub Pages URL or run a local static HTTP server. Opening `index.html` directly via `file://` may block JavaScript module imports and network fetches.

CI checks JavaScript syntax, unit tests, smoke checks, a 100-point+ static audit, Chromium browser integration and public landmark data. Chromium automation verifies the processing pipeline with synthetic test imagery. It does not establish real-world location accuracy or replace testing on iPad Safari / Android Chrome.

## Technologies

- GeoCLIP: https://github.com/VicenteVivan/GeoCLIP
- GeoCLIP model: https://huggingface.co/Xenova/geoclip-large-patch14
- Transformers.js: https://github.com/huggingface/transformers.js
- ONNX Runtime Web: https://onnxruntime.ai/docs/get-started/with-javascript/web.html
- OpenCV.js: https://docs.opencv.org/4.x/d5/d10/tutorial_js_root.html
- Tesseract.js: https://github.com/naptha/tesseract.js
- Wikimedia Commons API: https://commons.wikimedia.org/wiki/Commons:API
- OpenStreetMap Overpass API: https://wiki.openstreetmap.org/wiki/Overpass_API
- Leaflet: https://leafletjs.com/
- OpenStreetMap: https://www.openstreetmap.org/copyright
