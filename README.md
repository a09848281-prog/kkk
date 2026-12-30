# NOVA GEO INTELLIGENCE v0.11.0

Browser-based photo geolocation research prototype. Hosted on GitHub Pages.

## Japan-only location analysis

The active location workflow is restricted to Japanese land polygons. It does not rank South Korea, China, Taiwan, or other countries as location candidates.

1. **EXIF / XMP / IPTC** — Read metadata locally. Exact EXIF GPS remains hidden until the user explicitly chooses to display it.
2. **GeoCLIP image features** — Decode the selected photo into local Canvas pixels and construct a Transformers.js `RawImage` directly from the RGBA pixel buffer. This avoids asking the model to decode a second image URL.
3. **Japan land filtering** — Load the simplified 47-prefecture GeoJSON geometry in `data/japan-land.json`. Candidate GPS gallery coordinates are filtered using point-in-polygon checks, including polygon holes. Coordinates outside the Japanese land polygons are excluded.
4. **Three-stage search** — Score the Japan-only subset of GeoCLIP's 100,000-point coordinate gallery, then refine around spatially separated top results. The second pass uses approximately 1.5 km grid spacing; the final pass uses approximately 0.4 km spacing. Grid points are kept only when they fall inside the Japan land geometry.
5. **Evidence corroboration** — Japanese/English OCR runs locally after a low-information-image check; only OCR words with confidence of at least 75/100 that appear in both the original and Otsu-contrast views are retained; symbol-only/digit-only noise is discarded. OCR is skipped on nearly uniform images. Place-name queries are sent to Wikimedia Commons; reference thumbnails are compared with FAST keypoints and oriented BRIEF descriptors. Top domestic candidates are checked against OpenStreetMap Overpass and public KartaView street-level photo records. KartaView photos near the top three candidate points (250 m search radius per candidate) are compared with the input using FAST + oriented BRIEF descriptors; up to six images are compared.
6. **Evidence fusion** — GeoCLIP ranking is kept as the baseline. A candidate is re-ranked only when corroborating OCR/map-name matches, GPS-tagged visual references, or KartaView images satisfy both descriptor and GeoCLIP image-embedding checks.

## Image decoding and ORB

- File format is detected from its binary signature first, then MIME type and extension. The actual image bytes take precedence when the filename or browser MIME type is wrong.
- Every selected photo is normalized locally to JPEG for preview, Canvas analysis, ORB, and GeoCLIP. The original file remains separate for EXIF/XMP/IPTC parsing.
- If native browser decoding fails, HEIC/HEIF uses heic2any, TIFF uses UTIF.js, and AVIF uses the jSquash/libavif WASM decoder. The app reports the detected format, conversion method, output dimensions, and MIME/extension mismatches.
- Browser-native decoding is attempted first for formats the device already supports; HEIC/TIFF/AVIF fallback libraries are downloaded only when needed.
- ORB uses `cv.matFromImageData` to create the OpenCV matrix from Canvas pixels. It falls back to `cv.imread` only for builds without the pixel-data API.
- If OpenCV cannot initialize, FAST-9 + oriented BRIEF-256 remains available as a browser-side fallback.
- GeoCLIP builds `RawImage` from the Canvas RGBA pixel buffer using the documented constructor, with a `fromCanvas` fallback for non-standard builds.

## Image reliability and OCR\n\n- Nearly uniform, blurred or visually featureless images are not forced through location ranking. The photo signal check measures luminance variation and edge density; it is a conservative abstention check, not a scene classifier.\n- Tesseract runs in sparse-text mode on both the original and an Otsu-thresholded contrast view. Words below 75/100 confidence, repeated-character noise, punctuation-only tokens and digit-only fragments are rejected before any place-name search. The UI reports when OCR is skipped or no trustworthy words remain.\n- OCR confidence is not a geolocation confidence score. A high-confidence word may still be read incorrectly, so it is never used as a sole location proof.\n\n## Public street-level imagery\n\n- The map layer selector also offers the Geospatial Information Authority of Japan's seamless aerial-photo tile layer for manual candidate verification. It is not an automatic image-to-aerial matching model. See the official GSI Maps information and tile definitions.\n- KartaView is a crowdsourced street-level imagery platform. The app queries public photo metadata near the top three domestic candidates (250 m radius) and downloads up to eight candidate thumbnails for local visual feature comparison. Public API endpoints are used without a user token; availability and coverage vary by area.\n- If a KartaView image does not allow browser CORS access, its metadata/thumbnail may still be displayed but the app marks visual comparison unavailable. No image match is interpreted as proof of location. Strong descriptor matches only add a small supporting score.\n- This is not Google Street View coverage and does not provide a continuous navigable panorama. Google Street View Static API requires a key and billing-enabled project, so it is not used.\n\n## Important accuracy limits

- "Japan only" means points are constrained to the Japan land polygons in the included dataset. Border geometry is a simplified prefecture dataset, not a legal survey or an authoritative maritime-boundary model.
- GeoCLIP still uses its pretrained global model. Restricting its candidate coordinates to Japan changes the search space; it does not fine-tune the model specifically for Japanese scenes.
- The 1.5 km and 0.4 km figures describe candidate grid spacing, not guaranteed location accuracy. The mobile-optimized v0.9.0 pass uses 3 image crops, 256-coordinate inference batches, and fewer refinement seeds to reduce memory and main-thread blocking. GeoCLIP may have kilometre-scale error or fail on indoor, generic, heavily cropped, night, or low-quality photos. Candidate spacing is not accuracy; the app must be treated as uncertain when independent references do not agree.
- GeoCLIP scores and candidate ranks are not calibrated probabilities.
- Commons is a limited public-image search, not a search of the entire Internet. FAST+BRIEF match counts are supporting evidence, not a calibrated confidence score.
- OSM feature corroboration depends on local map coverage. KartaView availability also depends on public contributor coverage; it does not automatically compare Google Street View panoramas, roofline geometry, shadow direction, or manholes.
- When OCR, Commons, or Overpass is unavailable, the Japan-only GeoCLIP candidates remain available and the UI reports the missing evidence stage.

## Privacy and network use

- The selected photo pixels are analysed locally in the browser; the original photo is not uploaded.
- EXIF, GPS, and OCR are processed locally. EXIF coordinates stay hidden unless explicitly revealed.
- OCR place/name phrases are sent to Wikimedia Commons. The top three Japan candidate coordinates are sent to public OpenStreetMap Overpass and KartaView endpoints to retrieve nearby map and street-image metadata.
- The model weights (GeoCLIP and optional DINOv2), image conversion libraries (only when needed), 100K-coordinate gallery, Japan land geometry, OCR runtime/language data, Commons/KartaView thumbnails, public KartaView photo metadata, and map tiles are downloaded from their respective services. Original photo bytes remain in the browser and are not sent to conversion-library CDNs.
- OCR query filtering excludes obvious telephone, email, and postal-address lines, but cannot guarantee that every sensitive string will be recognised and removed.
- Use this prototype for public landmarks and general scene research, not to identify a private person's home, routine, or sensitive whereabouts.

## Development and tests

Serve the repository through HTTP or GitHub Pages. Opening `index.html` directly with `file://` may block ES module imports and network requests.

CI validates JavaScript syntax, unit tests, smoke tests, a 100-point+ static audit, Chromium browser integration, and landmark/land-geometry data. Automated tests use synthetic images and do not establish real-world geolocation accuracy or replace iPad Safari / Android Chrome device testing.

## Data and technology sources

- GeoCLIP model and 100K coordinate gallery: https://huggingface.co/Xenova/geoclip-large-patch14
- GeoCLIP paper: https://arxiv.org/abs/2309.16020
- Transformers.js image API: https://huggingface.co/docs/transformers.js/v3.8.1/api/utils/image
- OpenCV.js Canvas-to-Mat API: https://docs.opencv.org/5.0/js_tutorials/js_gui/js_image_display/js_image_display.html
- Japan prefecture polygons: https://github.com/dataofjapan/land
- Tesseract.js: https://github.com/naptha/tesseract.js
- Wikimedia Commons API: https://commons.wikimedia.org/wiki/Commons:API
- OpenStreetMap Overpass API: https://wiki.openstreetmap.org/wiki/Overpass_API
- Leaflet: https://leafletjs.com/
