# NOVA GEO INTELLIGENCE v0.22.0

## v0.22.0 — 20-second fast prediction and bounded evidence fusion

- The primary prediction button now runs with a 19-second internal deadline, leaving a small margin for UI rendering. The interface returns one final result or one explicit unresolved result rather than leaving the user waiting indefinitely.
- Fast GeoCLIP inference uses one full-scene image view and geographically distributed samples from the Japanese coordinate gallery and nationwide grid. Small local refinement is retained when time remains.
- Landmark inference uses one full-scene view and CLIP only in fast mode. SigLIP's second model, DINOv2 reference re-ranking, repeated OCR verification, full-municipality Overpass requests and serial multi-intersection searches are left out of the timed path.
- OCR, Wikimedia Commons, OpenStreetMap, KartaView and GSI elevation checks run with much smaller request counts and strict per-stage wait limits. Available evidence is fused into one answer.
- If evidence is insufficient, the app abstains instead of displaying a guessed coordinate. GeoCLIP similarity alone is not presented as proof or as a calibrated probability.
- The 20-second target applies after AI/model and geographic data have been prepared and cached. The initial download and offline-data preparation can take longer, depending on network speed, browser storage and device performance. A cold first run is not guaranteed to finish in 20 seconds.
- This is a fast-response mode, not a claim of improved real-photo benchmark accuracy. Accuracy still requires testing against held-out photos with known locations.

Browser-based photo geolocation research prototype. Hosted on GitHub Pages.

## Previous v0.21.0 — single-result landmark and scene fusion

- The result panel now displays **one final location only**. The map also displays one final marker. Intermediate GeoCLIP candidates remain internal to the ranking and are not shown as competing answers.
- Landmark recognition runs CLIP ViT-B/32 and SigLIP base independently. Each model evaluates a full-scene view, a central crop, and a subject-focused crop using both photograph and illustration prompt modes. Prompt variants include the catalog description, query, aliases and generic/foreign distractors.
- The complete candidate-label list is passed to each zero-shot image-classification call. CLIP and SigLIP run sequentially and each owned pipeline is released before the next is loaded to reduce peak memory.
- The recognized landmark name and aliases are used to search Wikimedia Commons even when OCR finds no visible text. Public reference photos are compared using FAST/BRIEF geometry and DINOv2 descriptors; DINO patch correspondences are checked with affine RANSAC so scale, rotation and modest viewpoint changes do not have to behave like a pure translation. A Commons reference-photo GPS becomes a candidate only when the text context and strong visual/geometric tests agree.
- Valid Japan EXIF GPS from the original photo is included as a first-priority data source. The final result labels it as file metadata and warns that tags can be copied or edited.
- A strong CLIP/SigLIP landmark result influences nearby GeoCLIP locations. A landmark anchor may be shown only with an explicit note that it is the landmark's reference coordinate, not necessarily the photographer's position.
- Estimated model weights are about **612 MB**: GeoCLIP 189.5 MB + DINOv2 15 MB + CLIP 189.4 MB + SigLIP 218 MB. Tokenizers, OCR files, Japan data, IndexedDB vectors, runtime files and browser memory are additional. The first-run storage guard remains 1 GB; actual browser quotas vary.
- Functional tests now verify Tokyo Tower label ranking, model agreement, all-label return, one-result fusion, EXIF priority, and strong/weak Commons GPS matches. The browser integration uses deterministic mock landmark classifiers; it does **not** measure real-world Tokyo Tower accuracy or establish a geolocation error bound.

## Previous release: v0.19.0 prediction, evidence and offline setup improvements

- The Japan search now combines the GeoCLIP coordinate gallery with an independent nationwide 8 km reference grid across all 47 prefectures. The grid spacing is a search-sampling interval, **not** a location-accuracy guarantee.
- GeoCLIP coordinate embeddings are precomputed during first-run setup and stored in IndexedDB. Later predictions reuse stored coordinate vectors instead of recomputing every location embedding. If persistent storage is unavailable or full, setup reports that limitation rather than claiming the cache was saved.
- A strong KartaView match must pass image-similarity and local geometric-consistency checks. Its public reference-photo GPS is presented as a separate candidate with thumbnail and source link. The reference-photo GPS is not claimed to be the uploaded photo's exact capture coordinate.
- The map uses official GSI standard-map and seamless-aerial-photo tiles, with OpenStreetMap as a fallback if the standard GSI tiles cannot load. Aerial-photo tiles are available at zoom levels 14–18.
- The first-run setup button downloads GeoCLIP, DINOv2, landmark CLIP, OCR language data, static Japan data, the coordinate-vector cache and the app/map runtime. Expected model weights are approximately 400 MB; OCR, coordinate vectors, browser runtime and other assets add storage. The app checks a 1 GB added-storage budget, but browser quotas and persistent-storage permission vary by device.
- GeoCLIP-only candidates are explicitly labelled "未検証". The candidate list first shows an early provisional ranking, then replaces it with evidence-aware results after the public-data checks finish.

## Important accuracy and service limitations

- A high image-similarity score is not a probability and does not prove that a place is correct. Photos without identifiable public reference imagery, GPS metadata, readable place names or distinctive geographic clues can remain ambiguous.
- An 8 km nationwide sampling grid, followed by local refinement, improves geographic coverage but does not imply 8 km or 300 m real-world accuracy.
- KartaView, OpenStreetMap, Nominatim, Overpass, Wikimedia Commons and GSI are external public services with coverage, availability, licensing, attribution and usage constraints. They may not cover every road or building. This browser prototype does not bulk-download the nationwide map tiles.
- Photo pixels are processed locally, but OCR-derived search terms and candidate coordinates are sent to the public services listed in the app's privacy notice. Avoid uploading images containing sensitive information.
- The current app is a research prototype, not a validated commercial geolocation service. Commercial use requires an appropriately licensed data/model stack, a representative held-out Japanese benchmark, false-positive and top-k measurements, privacy/security review, and operating agreements or compliant usage plans for external APIs.

v0.16.0 also carries forward the v0.15.1 geocoding hotfix: public Nominatim reverse-geocoding requests send only the site's origin as Referer, while requests remain serialized and cached. The public Nominatim service is not an unlimited or bulk commercial geocoder; production-scale use requires a compliant provider or self-hosted deployment.

## v0.16.0 visual landmark recognition for photos and illustrations

- The old catalogue was previously used only to add the nearest landmark name to a GeoCLIP GPS candidate. It did not visually recognize a named landmark. v0.16.0 adds a separate image-to-text recognition stage.
- A second CLIP model, `Xenova/clip-vit-base-patch32`, compares the selected image with descriptive candidate prompts for 37 public landmarks, plus generic structure distractors. The catalogue includes descriptive shape prompts and aliases for Tokyo Tower, Tokyo Skytree, and other Japanese towers/landmarks.
- Every selected image is evaluated twice: a photograph prompt and an illustration/drawing prompt. The panel shows each prompt's relative score, the winning style, and whether both prompt modes independently rank the landmark near the top.
- The separate recognition result never overwrites the GeoCLIP coordinate ranking. A landmark's displayed map coordinate is the landmark's reference anchor, not the photograph's camera position.
- The recognition model is lazy-loaded and released after the two prompt passes. The selected integrated Q4 ONNX file, `model_q4.onnx`, is approximately 189.4 MB. The combined model-weight estimate for GeoCLIP + DINOv2 + CLIP is around 397 MB; tokenizer/configuration assets, WASM runtime, browser caches and peak working memory are additional and vary by device. Q4 is chosen over Q4F16 for CPU/WASM compatibility; FP16-oriented quantization is better suited to supported GPU execution and may be slow or unsupported on CPU.
- The CLIP model repository displays an MIT license. This does not automatically clear every upstream training dataset, every dependency or downstream data use. See `THIRD_PARTY_NOTICES.md` and review the exact model files before commercial distribution.
- CLIP scores are relative to the candidate labels and prompt template; they are not calibrated probabilities, proof of landmark identity, camera location, or GPS accuracy. A drawing with simplified or stylized features may still be misclassified. Confirm the returned landmark using the comparison prompts and map context.
- Browser QA uses an injected deterministic classifier to test the image/illustration display path without downloading the ~189.4 MB CLIP model on every CI run. That test validates wiring and score presentation, not real-model recognition accuracy.
- A separate real-model benchmark was run in Chromium against the unlabeled bundled Tokyo Tower illustration fixture. The actual Q4 CLIP model ranked 東京タワー first overall and first among Japanese landmarks: illustration prompt score 0.6630, photograph prompt score 0.5387, both prompts rank 1; Eiffel Tower was the top outside-Japan distractor at 0.3514. This is one synthetic illustration fixture, not a broad accuracy benchmark. [GitHub Actions run](https://github.com/a09848281-prog/kkk/actions/runs/52769204167).



## v0.15.0 municipal and regional investigation

- A new regional investigation stage runs after the initial Japan-only GeoCLIP candidates and independent OCR/reference-image corroboration are available.
- The top ten GeoCLIP candidates are provided to the regional stage; up to five geographically separated seeds are reverse-geocoded with Nominatim. The spacing reduces the chance that the first high-scoring prefecture monopolizes regional corroboration. Requests are serialized at approximately one request per second and successful results are cached in localStorage for 30 days.
- When Nominatim provides an administrative OSM relation, the app queries eligible roads, buildings, crossings/traffic controls, public amenities, tourism and shop features inside that mapped area through Overpass. If no usable relation or area result exists, it searches a bounded radius around every retained seed instead of silently using only the first seed.
- The engine reconstructs intersection candidates from shared OSM road nodes and incident road-arm topology (so a four-way junction represented as two through-ways is not lost), and retains road names/types and mapped crossing/traffic-signal tags. It extracts building-type/count/height/colour tags when present, plus public POI categories. Visual colour and edge-orientation statistics are calculated locally from the selected image.
- Existing KartaView comparisons are linked to nearby public intersection candidates using their returned latitude/longitude. A prior field-name mismatch (latitude/longitude vs lat/lon) is covered by a regression test.
- For up to 20 geographically distributed mapped intersections per run, the app performs rate-limited KartaView public-image searches and reranks up to 48 returned images against the source photo. It surfaces a separate strong-match list only when high GeoCLIP image similarity is accompanied by independent local feature/patch geometry consistency; this list is evidence for review, not a calibrated location probability.
- The UI reports data-source and coverage limits. It explicitly labels area queries as incomplete because OSM is community-mapped, Overpass has element/query caps, and many buildings/intersections/colours are not mapped.
- Individual private residences, owners and residential address-level candidates are not displayed. Building data is presented as aggregated morphology/context.
- Regional investigation failures are isolated: the GeoCLIP ranking remains available if Nominatim/Overpass is blocked or unavailable.
- OSM and Nominatim are public services, not unlimited free compute APIs. Respect service policies, rate limits, caching, attribution and availability. The app does not use an API key, but it still depends on external networks and provider capacity.

## Commercial-use status and accuracy

- StreetCLIP is disabled in the commercial-safe workflow because the distributed ONNX model is marked CC BY-NC 4.0. Do not enable it in a commercial distribution without replacing it with a suitably licensed model and completing review.
- GeoCLIP ONNX model distribution, DINOv2 weights, Transformers.js, OSM data, KartaView imagery and each Wikimedia Commons file have separate license/attribution obligations. Repository/model-card license labels do not automatically clear training datasets, dependencies, every individual image or downstream distribution. Review the actual artifact, model card, data provenance and terms before commercial release.
- OpenStreetMap data is ODbL; attribution and share-alike obligations may apply to derived databases. KartaView imagery carries per-platform/contributor terms (including CC BY-SA attribution); Commons image licenses vary by file. Nominatim public-server policy is restrictive and unsuitable for bulk geocoding. No provider is treated as an unlimited production backend.
- This is still a browser-based research/prototype application, not a commercially certified geolocation product. No 10–30 m, 100 m or other location accuracy is guaranteed. Candidate spacing, AI similarity, match count and rank are not calibrated probabilities or meter-accuracy estimates.
- 10–30 m performance must be demonstrated on a held-out, permissioned Japan benchmark with ground-truth coordinates, capture dates/view directions, photo-vs-illustration splits and per-region metrics before any accuracy claim.
- The current browser client runs the GeoCLIP/DINOv2 and image processing locally, but queries for OCR text, candidate coordinates and public reference metadata are sent to third-party public services. Do not use private/sensitive photographs unless the user understands those outbound queries and has permission.


## Japan-only location analysis

The active location workflow is restricted to Japanese land polygons. It does not rank South Korea, China, Taiwan, or other countries as location candidates.

### Optional StreetCLIP region model

- GeoCLIP uses BnB4 vision (~180 MB) and UINT8 coordinate (~9.5 MB) weights, about 190 MB combined.
- Optional StreetCLIP Q4F16 (~298 MB) ranks 47 prefecture-capital labels. Its top three results add a capped grid covering the full land polygons of those prefectures; they never remove original GeoCLIP candidates. Grid spacing adapts to polygon size to bound the work.
- StreetCLIP is a region classifier, not a GPS-coordinate regressor or calibrated probability. The option is off by default.
- StreetCLIP is licensed CC BY-NC 4.0 (non-commercial only). Its model card says geolocating private user photos is out of scope and discouraged. Use only for public landmarks/general scenery research. DINOv2 is skipped when StreetCLIP is enabled so combined model weights stay around 488 MB.

1. **EXIF / XMP / IPTC** — Read metadata locally. Exact EXIF GPS remains hidden until the user explicitly chooses to display it.
2. **GeoCLIP image features** — Decode the selected photo into local Canvas pixels and construct a Transformers.js `RawImage` directly from the RGBA pixel buffer. This avoids asking the model to decode a second image URL.
3. **Japan land filtering** — Load the simplified 47-prefecture GeoJSON geometry in `data/japan-land.json`. Candidate GPS gallery coordinates are filtered using point-in-polygon checks, including polygon holes. Coordinates outside the Japanese land polygons are excluded.
4. **Three-stage search** — Score the Japan-only subset of GeoCLIP's 100,000-point coordinate gallery, then refine around spatially separated top results. The second pass uses approximately 1.5 km grid spacing; the final pass uses approximately 0.3 km spacing. StreetCLIP adds a bounded grid across the full land polygons of its top three predicted prefectures; this is additive, not a hard filter. Grid spacing is not location accuracy. Grid points are kept only when they fall inside the Japan land geometry.
5. **Evidence corroboration** — Japanese/English OCR runs locally after a low-information-image check. Only words with confidence >=75/100 that appear in both the original and Otsu-contrast views are retained. Place-name queries are sent to Wikimedia Commons; reference thumbnails are compared locally. Top domestic candidates are checked against OpenStreetMap Overpass and public KartaView street-level photo records. Up to six KartaView frames are compared using mutual FAST+BRIEF keypoints, geometric consistency, and (when enabled) DINOv2 global and patch descriptors.
6. **Evidence fusion** — GeoCLIP is the location candidate generator. OCR/map names, geotagged public reference images, and independently verified KartaView visual matches provide capped supporting evidence. The GSI terrain profile is shown separately and does not affect rank. This is heuristic corroboration, not a calibrated probability or proven location accuracy.

## v0.14.0 accuracy and evidence pipeline

- GeoCLIP remains the Japan-land-only GPS candidate generator with national, regional, and fine refinement stages.
- DINOv2 now provides both a global image descriptor and patch-level descriptors for public reference images. Mutual nearest patch pairs are checked for coherent spatial displacement and 4×4 image coverage. This is a local patch matcher, not a trained AnyLoc/VLAD implementation.
- FAST/BRIEF matching now retains normalized keypoint coordinates and filters mutual descriptor matches using robust geometric displacement consistency. This reduces false support from repetitive windows, trees, and road textures.
- Commons and KartaView reference images can be checked with DINOv2 global and local descriptors. Candidate re-ranking is conservative: the extra score is only applied when the required independent image and location signals agree.
- The top three candidates receive a five-point elevation profile from the Geospatial Information Authority of Japan (center plus north/east/south/west at roughly 220 m). Elevation and local relief are displayed for manual terrain inspection; they do not automatically change candidate rank.
- The added GSI endpoint is experimental and can be unavailable or changed. Terrain lookup is optional and failures do not stop the primary GeoCLIP result.
- AnyLoc and LightGlue are not claimed as bundled pretrained models in this release. The public AnyLoc project currently describes its Torch Hub interface as work-in-progress; LightGlue requires a compatible keypoint detector/descriptor and model interface, so simply adding its name or weights would not create a working browser feature.

## Image decoding and ORB

- File format is detected from its binary signature first, then MIME type and extension. The actual image bytes take precedence when the filename or browser MIME type is wrong.
- Every selected photo is normalized locally to JPEG for preview, Canvas analysis, ORB, and GeoCLIP. The original file remains separate for EXIF/XMP/IPTC parsing.
- If native browser decoding fails, HEIC/HEIF uses heic2any, TIFF uses UTIF.js, and AVIF uses the jSquash/libavif WASM decoder. The app reports the detected format, conversion method, output dimensions, and MIME/extension mismatches.
- Browser-native decoding is attempted first for formats the device already supports; HEIC/TIFF/AVIF fallback libraries are downloaded only when needed.
- ORB uses `cv.matFromImageData` to create the OpenCV matrix from Canvas pixels. It falls back to `cv.imread` only for builds without the pixel-data API.
- If OpenCV cannot initialize, FAST-9 + oriented BRIEF-256 remains available as a browser-side fallback.
- GeoCLIP builds `RawImage` from the Canvas RGBA pixel buffer using the documented constructor, with a `fromCanvas` fallback for non-standard builds.

## Image reliability and OCR

- Nearly uniform, blurred or visually featureless images are not forced through location ranking. The photo signal check measures luminance variation and edge density; it is a conservative abstention check, not a scene classifier.
- Tesseract runs in sparse-text mode on both the original and an Otsu-thresholded contrast view. Only exact words present in both passes with confidence >=75/100 are used for place-name searches. Repeated-character noise, punctuation-only tokens and digit-only fragments are rejected. The UI reports when OCR is skipped or no trustworthy words remain.
- OCR confidence is not a geolocation confidence score. A word can still be misread by both passes, so OCR is never used as sole location proof.

## Public street-level imagery

- The map layer selector also offers the Geospatial Information Authority of Japan's seamless aerial-photo tile layer for manual candidate verification. It is not an automatic image-to-aerial matching model.
- KartaView is a crowdsourced street-level imagery platform. The app queries public photo metadata near the top five domestic candidates (500 m radius) and compares up to six public frames locally. Public API endpoints are used without a user token; availability and coverage vary by area.
- With StreetCLIP disabled, DINOv2-small ONNX Q4 (~16.9 MB) downloads only when usable KartaView frames are found. When StreetCLIP is enabled, DINOv2 is skipped to stay within the approximate 500 MB combined model-weight budget. If a reference frame is not CORS-accessible or a model fails, the app records the comparison as unavailable rather than a match.
- StreetCLIP model card and license: https://huggingface.co/onnx-community/StreetCLIP-ONNX (CC BY-NC 4.0; non-commercial use only). Do not use it for private-photo geolocation.
- This is not Google Street View coverage and does not provide a continuous navigable panorama. Google Street View Static API requires a key and billing-enabled project, so it is not used.

## Terrain data and service limits

The app queries the Geospatial Information Authority of Japan elevation API for up to three candidate points and four nearby compass directions. The elevation and hsrc values are shown as terrain context. GSI identifies this endpoint as experimental; availability and coverage vary, and requests are deliberately spaced. Terrain data is not an automatic image-to-heightmap match and does not by itself confirm a candidate.

## Network resilience and mobile stability

- Temporary HTTP 408/425/429/5xx and browser network failures use bounded retries with exponential backoff, per-attempt timeouts, and Retry-After support. Permanent client errors such as 404 are not retried.
- Transformers.js uses one shared import promise to prevent overlapping CDN imports. Model files, GPS gallery data, and Japan boundary data use bounded retry behavior and browser caching.
- Public Commons/KartaView JSON and reference-image requests use bounded retries. KartaView requests are limited to two concurrent API calls to reduce bursts on mobile networks. OpenStreetMap retains its secondary endpoint as a fallback.
- Startup no longer depends on the optional landmark catalogue or map service. If either is unavailable, photo analysis can still start. External reference-service failures must not erase already-computed GeoCLIP candidates.

## Important accuracy limits

- "Japan only" means points are constrained to the Japan land polygons in the included dataset. Border geometry is a simplified prefecture dataset, not a legal survey or an authoritative maritime-boundary model.
- GeoCLIP still uses its pretrained global model. Restricting its candidate coordinates to Japan changes the search space; it does not fine-tune the model specifically for Japanese scenes.
- The 1.5 km and 0.4 km figures describe candidate grid spacing, not guaranteed location accuracy. The mobile-optimized v0.11.0 pass uses 3 image crops, 256-coordinate inference batches, and fewer refinement seeds to reduce memory and main-thread blocking. GeoCLIP may have kilometre-scale error or fail on indoor, generic, heavily cropped, night, or low-quality photos. Candidate spacing is not accuracy; the app must be treated as uncertain when independent references do not agree.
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
- DINOv2-small ONNX / Transformers.js pipeline: https://huggingface.co/onnx-community/dinov2-small-ONNX
- KartaView public API: https://api.kartaview.org/2.0/photo/
- GSI map tiles: https://maps.gsi.go.jp/development/ichiran.html
- Transformers.js image API: https://huggingface.co/docs/transformers.js/v3.8.1/api/utils/image
- OpenCV.js Canvas-to-Mat API: https://docs.opencv.org/5.0/js_tutorials/js_gui/js_image_display/js_image_display.html
- Japan prefecture polygons: https://github.com/dataofjapan/land
- Tesseract.js: https://github.com/naptha/tesseract.js
- Wikimedia Commons API: https://commons.wikimedia.org/wiki/Commons:API
- OpenStreetMap Overpass API: https://wiki.openstreetmap.org/wiki/Overpass_API
- Leaflet: https://leafletjs.com/


## v0.13.0 network reliability

- Response-body inactivity is detected after a bounded no-data interval. A stalled streaming response is aborted rather than hanging indefinitely.
- JSON and image responses retry the complete request when the body is interrupted or truncated; permanent HTTP errors such as 404 are not retried.
- GeoCLIP, DINOv2, and optional StreetCLIP model initialization retry the affected model load after transient download failures. Large model files stay streamed instead of being buffered into a second in-memory copy.
- Overpass, KartaView/Wikimedia JSON, the GPS gallery, and Japan land geometry use full request-plus-body retries.
- Leaflet tries jsDelivr first and falls back to unpkg if the first CDN cannot be reached.
- Retries improve recovery but cannot bypass a persistently blocked provider, DNS failure, browser CORS restriction, or a device running out of memory.


Release validation: automated CI checks the v0.22.0 fast prediction path before deployment.
