# Technology implementation matrix — v0.16.0

This matrix distinguishes code that actually executes in the current browser build from candidate technologies that still require compatible model exports, weights, data rights, benchmarks, or a separate inference runtime. A name in the backlog is not represented as an implemented feature.

## Active in the browser build

| Capability | Current implementation | Status / limit |
|---|---|---|
| Japan-only geographic candidate generation | GeoCLIP image/location models + 100K coordinate gallery, Japan polygon filtering, multi-stage refinement | Active; rank is not a probability |
| Image embedding | CLIP processor used by GeoCLIP | Active |
| Named-landmark recognition | CLIP ViT-B/32 Q4 CPU zero-shot image classification with photograph and illustration prompts, 37 public landmark descriptions plus generic negatives | Active, separate from GPS ranking; relative scores only |
| Japanese tower catalogue | Tokyo Tower, Tokyo Skytree, Fukuoka Tower, Sapporo TV Tower, MIRAI TOWER, Kyoto Tower, Kobe Port Tower, Yokohama Marine Tower, Tsutenkaku and other public landmarks | Active; anchor coordinates represent the landmark, not the camera position |
| General visual descriptor | DINOv2-small ONNX Q4 | Active; small-model descriptor, not a dedicated Japan VPR model |
| Patch matching | DINOv2 patch descriptors, mutual nearest matches, translation consistency | Active; not full homography/RANSAC |
| Local binary features | OpenCV ORB or FAST + BRIEF fallback | Active |
| Image format normalization | Browser decode plus conditional HEIC/TIFF/AVIF conversion | Active |
| EXIF/XMP/IPTC | Local metadata parsing | Active; GPS remains hidden until the user reveals it |
| OCR | Tesseract.js Japanese/English, original + Otsu consensus | Active; OCR is corroboration, not location proof |
| Public image search | Wikimedia Commons metadata/search | Active; limited search and per-file license |
| Street-level reference images | KartaView public photo metadata + local visual comparison | Active where coverage/CORS allow |
| Intersection-level reference search | Up to 20 geographically distributed mapped public intersections, rate-limited KartaView searches, up to 48 images reranked, GeoCLIP + DINOv2/FAST-BRIEF independent geometry gates for a separate strong-match list | Active with bounded query budget; no full-city imagery coverage guarantee or calibrated probability |
| Map feature lookup | OpenStreetMap Overpass | Active for queried candidate neighborhoods |
| Terrain context | GSI elevation profile | Active as displayed context; not automatic image-to-DEM registration |
| Municipal reverse geocoding | Nominatim, serialized requests and localStorage cache | Active; public service policy/coverage constraints |
| Municipal OSM area query | Mapped administrative relation where available; bounded radius fallback per retained seed | Active; incomplete community mapping |
| Intersection candidates | Shared OSM road-node topology + traffic signal/crossing tags | Active; depends on complete road way node geometry in returned data |
| Building morphology | OSM building type, mapped level/height/colour fields and counts | Active as aggregate context only; no individual private-house output |
| Public POIs | OSM amenity/tourism/shop/historic/leisure tags | Active; incomplete |
| Visual clue statistics | Local colour ratios, red-region connected components, edge orientation histogram | Active; colour blob is not an object/house detector |
| Evidence linking | KartaView photo coordinate ↔ nearby public OSM intersection | Active; association distance is not proof |
| Failure isolation | Regional lookup warnings do not discard GeoCLIP candidates | Active |
| API key-free default | Public endpoints and public weights without a user API key | Active where provider permits; not unlimited or SLA-backed |

| Real-model validation | Chromium workflow runs actual CLIP Q4 inference on the unlabeled Tokyo Tower SVG fixture | Active test; passed one fixture (Tokyo Tower ranked first, illustration score 0.6630); not a general accuracy claim |

## Candidate technologies not yet wired into this release

The following were discussed as future options. They are intentionally not marked complete.

| Candidate | Why not active yet |
|---|---|
| YOLO / RT-DETR | Need a chosen and licensed weight set, browser-export validation and Japan-scene benchmarks |
| SAM 2 / EfficientSAM | Need browser-compatible deployment and acceptable memory/performance |
| Mask2Former / SegFormer | Need export, label-space validation and licensing review |
| Grounding DINO | Need a browser-capable compatible runtime/weights and memory assessment |
| PaddleOCR | Current OCR is Tesseract.js; alternate model needs benchmark and package review |
| SIFT / AKAZE | Current matcher path is ORB or FAST+BRIEF; additional detectors need tests |
| SuperPoint / SuperGlue / LightGlue | Requires matched detector/descriptor/model interfaces and compatible exported weights |
| LoFTR | Requires a validated browser runtime and benchmark |
| RANSAC / Homography | Current geometric check is deliberately simpler; full robust model fitting is backlog |
| MegaLoc / SALAD / MixVPR / NetVLAD / CosPlace / EigenPlaces / AnyLoc | Need compatible pretrained descriptors, reference database and independent ground-truth evaluation |
| DELG / DISK / ALIKED | Need working browser builds, model weights and local feature evaluation |
| DUSt3R / MASt3R / COLMAP / PnP | Not part of the current browser app; multi-view/3D pipeline has significant runtime and capture requirements |
| SSIM | Not currently a ranking input; pixel-level similarity alone is brittle under viewpoint/lighting changes |
| Shadow / sun direction | Requires reliable capture-time/heading assumptions; EXIF data is often missing |
| Full Japan image corpus | No complete, rights-cleared nationwide street-photo corpus is bundled; public imagery coverage varies |

## Accuracy acceptance gates

1. Maintain a permissioned, held-out Japanese benchmark with ground-truth GPS, date, viewpoint and image-type labels.
2. Report Top-1/Top-5, median/90th-percentile geodesic error, within-10m/30m/100m rates, municipality accuracy, and per-prefecture/photo-type breakdown.
3. Compare each model and fusion change against the same benchmark; never infer improved accuracy from the number of algorithms.
4. Keep a candidate when independent methods disagree; trigger nationwide re-evaluation rather than locking onto the initial highest-ranked prefecture.
5. Abstain or show a broad area when supporting evidence is weak or sources disagree.
6. Do not promote the product as commercially ready or advertise a meter-level accuracy claim until data licenses, provider terms, privacy, accessibility, performance, security and benchmark gates are independently reviewed.

## Privacy boundary

This public-scene research tool can display public road intersections, public facilities and landmarks. It does not expose individual private-home addresses, owners or house-level target candidates. Do not use it to infer a private person's home, routine or sensitive whereabouts.
