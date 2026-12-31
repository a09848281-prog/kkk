# Third-party notices and commercial-use review

This file is an engineering inventory, not legal advice or a representation that all third-party materials are cleared for commercial distribution. Review the exact files, model cards, dataset provenance, dependency versions, attribution requirements and current provider terms before release.

| Component / data | Used by this build | Source / stated license or terms | Release notes |
|---|---|---|---|
| GeoCLIP ONNX distribution | Japan-only image/location candidate generation | https://huggingface.co/Xenova/geoclip-large-patch14 — repository/model card displays MIT | Verify exact weight files, upstream GeoCLIP terms and training/gallery data provenance separately |
| CLIP ViT-B/32 ONNX (`Xenova/clip-vit-base-patch32`) | Independent zero-shot visual landmark recognition using photograph/illustration prompts | https://huggingface.co/Xenova/clip-vit-base-patch32 — repository/model card displays MIT; integrated Q4 `model_q4.onnx` weights 189.4 MB | Review exact model files, upstream training data provenance, and transitive dependencies before commercial distribution |
| SigLIP base patch16-224 ONNX (`Xenova/siglip-base-patch16-224`) | Second independent zero-shot landmark classifier; evaluated on three image views and both photograph/illustration prompts | https://huggingface.co/Xenova/siglip-base-patch16-224 — Transformers.js ONNX conversion; upstream `google/siglip-base-patch16-224` model card states Apache-2.0; integrated Q4 `model_q4.onnx` estimate 218 MB | Confirm the exact converted Q4 files, tokenizer, upstream training-data terms and all transitive dependencies; do not infer the whole conversion repository's license solely from the upstream model |
| DINOv2-small ONNX | Global and patch visual descriptors | https://huggingface.co/onnx-community/dinov2-small-ONNX — model card states Apache-2.0 | Check the exact downloaded artifacts and upstream terms |
| Transformers.js | Browser inference runtime | https://github.com/huggingface/transformers.js — Apache-2.0 | Pin release and audit transitive dependencies |
| StreetCLIP ONNX | Not used in the commercial-safe path | https://huggingface.co/onnx-community/StreetCLIP-ONNX — CC BY-NC 4.0 | Non-commercial restriction; excluded from the active UI/workflow |
| OpenStreetMap | Road/building/POI/administrative geometry | https://www.openstreetmap.org/copyright — ODbL | Include attribution; review share-alike/database obligations; public Overpass endpoints are not an unlimited hosted product |
| Nominatim | Reverse geocoding of candidate coordinates | https://operations.osmfoundation.org/policies/nominatim/ | Public endpoint requires an identifying Referer or User-Agent and caps heavy use at one request per second. The app serializes/caches a small user-triggered set and sends only its origin as Referer. Do not use the public endpoint for bulk or commercial-scale geocoding; use a compliant contracted or self-hosted service. |
| KartaView | Public road imagery metadata/reference photos | https://kartaview.org/ and https://kartaview.org/terms | Review current photo/contributor license and attribution, often CC BY-SA; obey rate limits and coverage constraints |
| Wikimedia Commons | Public reference-image search | https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia | Licenses vary per file; preserve author/source/license attribution for each displayed image |
| GSI map/elevation data | Map layer and terrain context | https://maps.gsi.go.jp/development/ichiran.html | Follow the exact layer's attribution, terms and experimental API availability |
| Tesseract.js | OCR | https://github.com/naptha/tesseract.js | Check library license and trained-language-data terms |
| OpenCV.js | ORB feature detection when available | https://opencv.org/license/ | Audit the selected build and distribution terms |
| Leaflet | Map UI | https://leafletjs.com/ | BSD-2-Clause; include required notice if redistributing |

## Operational restrictions

- API-key-free means only that this client does not ask the user for an API key. It does not mean unlimited, guaranteed availability, free for every commercial use, or permission to bulk download data.
- Public geocoding and Overpass endpoints can throttle or reject automated workloads. For production scale, use an appropriately licensed and operated backend or a self-hosted/contracted provider that respects data licenses and user privacy.
- Public imagery is incomplete, may not be CORS-readable, and may carry contributor-specific obligations.
- No raw user image pixels are uploaded by the current app pipeline, but OCR phrases, candidate coordinates, and data-source queries are sent to public external services. Explain this before a commercial release.
- No claim of 10–30 m, 100 m or municipality-level accuracy is made. Validate on ground-truth data before making any accuracy claims.
