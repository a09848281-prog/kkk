# v0.16.0 bug review — NOVA GEO INTELLIGENCE

Review scope: current browser app, v0.14.0 baseline plus the v0.15.0 regional investigation branch. This is a code-level review and regression list, not a claim that every device/network configuration has been tested. Items marked fixed have a code change; items marked test-backed have a corresponding unit/regression assertion where noted.

| # | Finding | Impact | Status / evidence |
|---:|---|---|---|
| 1 | KartaView returns coordinate fields as latitude/longitude while the regional linker originally expected lat/lon | Public photos were never attached to intersection candidates | Fixed; latitude/longitude normalization and regression test |
| 2 | Municipality fallback searched only the first seed when several candidates belonged to one municipality | Other candidate neighborhoods were ignored | Fixed; fallback loops all retained seeds |
| 3 | Successful OSM query could be labeled complete even though OSM mapping is inherently incomplete | UI could overstate coverage | Fixed; real-world region coverage is never claimed complete |
| 4 | Generic boundary/coverage caveat text could force every report into a partial status | Misleading status even when service calls succeeded | Fixed; status now reflects query and truncation state |
| 5 | Number("") converted missing building heights/levels into zero | False building metadata | Fixed; blank/missing values become null; regression test |
| 6 | Building query used ways only | Multipolygon relation buildings could be omitted | Fixed; query uses nodes/ways/relations; query regression test |
| 7 | Junction detection counted unique ways, not incident road arms | A four-way intersection represented by two through-ways could be missed | Fixed; road-arm topology and regression test |
| 8 | OSM node ID pattern was accidentally escaped as a literal backslash sequence | Numeric OSM node IDs were rejected and intersection extraction returned no results | Fixed; CI exposed it; shared-node regression tests |
| 9 | Local scene clue sampling stretched landscape/portrait images into a square | Edge direction and region geometry could be distorted | Fixed; aspect ratio retained; regression test |
| 10 | Async image analysis could complete after the user selected another image | Old image results could overwrite the new selection | Fixed with selection-generation guard |
| 11 | ORB analysis/progress callbacks could complete after a new image selection | Stale progress/results could be shown for the wrong image | Fixed with selection-generation guard |
| 12 | EXIF parsing could complete after a new photo was selected | Old metadata could be displayed for the new photo | Fixed with selection-generation guard |
| 13 | Hiding the StreetCLIP toggle alone did not block a programmatic load | A CC BY-NC model could still enter a commercial-targeted path | Fixed with an engine-level hard guard; license notice added |
| 14 | Image normalizer's pixel-limit message said 50 million while actual cap was 30 million | Incorrect error information | Fixed; message now matches the cap |
| 15 | Timed-out dynamic classic-script loading could leave script elements/handlers behind | Repeated CDN retries could accumulate stale resources | Fixed; explicit timeout cleanup |
| 16 | createImageBitmap could resolve after its timeout and retain a decoded bitmap | Unnecessary memory retention on large photos | Fixed; late bitmap is explicitly closed |
| 17 | Street-evidence attachment assumed report.summary always existed | Minimal/error-shaped reports could throw during cleanup or rendering | Fixed; summary initialized defensively; regression test |
| 18 | Duplicate public street-photo IDs could be linked more than once | Inflated reference-image evidence counts | Fixed; deduplication and regression test |
| 19 | Building summaries could be calculated only from the capped detail list | Regional building-type/color counts could be understated | Fixed; aggregate counts calculated before detail truncation; regression test |
| 20 | Intersection totals could be silently clipped to the UI limit | User could mistake a displayed subset for the complete query result | Fixed; total and visible counts are separated, and truncation is marked; regression test |
| 21 | Overpass partial-response remark could be treated as a clean success | Incomplete area data could appear more reliable than it was | Fixed; remark is surfaced as partial/error and triggers bounded fallback |
| 22 | EXIF module import and metadata parsing had no explicit operation timeout | A stalled CDN or parser could leave metadata work pending | Fixed; import/parse timeouts added |
| 23 | Municipality display precedence could prefer a neighborhood suburb over a city/ward when both were present | Region label could become too narrow or incorrect | Fixed; city/ward fields take precedence; regression test |
| 24 | Only the first three GeoCLIP results entered regional corroboration | A high first-ranked prefecture could crowd out distant alternatives | Fixed; top ten candidates enter diversity selection, up to five separated seeds retained |
| 25 | Intersection reference imagery was initially only linked from the already-fetched top-candidate set | Many enumerated intersections had no direct nearby-image lookup | Improved; separate rate-limited search for up to 20 selected intersections, then visual reranking |
| 26 | Updated modules retained old versioned import URLs in the app shell | A browser could reuse stale cached module or CSS content after the update | Fixed; v0.16.0 cache keys applied consistently to app shell and nested modules |
| 27 | Regional seed normalizer retained a hard cap of three while the UI requested five | The regional investigator silently discarded two geographically separated candidates | Fixed; engine cap and regression test now use five |
| 28 | Landmark recognition initially selected Q4F16 weights while the application used WASM CPU | FP16-oriented quantization can be slower or unsupported on CPU | Fixed; use the model's Q4 image/text ONNX files for WASM CPU |
| 29 | Initial CLIP model-size estimate counted only the smaller Q4F16 pair | Total download and peak memory budget was understated after switching to CPU Q4 | Fixed; Q4 image + text pair is documented as approximately 312 MB and total weights around 520 MB |
| 27 | Landmark names were assigned using the nearest predicted coordinate only; image pixels were never classified against named structures | A stylized Tokyo Tower illustration could not trigger an independent Tokyo Tower identity result | Fixed in v0.16.0; separate CLIP zero-shot classification compares photo and illustration prompts. Actual model accuracy still requires a ground-truth benchmark |

| 26 | Updated modules retained old versioned import URLs in the app shell | A browser could reuse stale cached module or CSS content after the update | Fixed; v0.15.0 cache keys applied to app shell and changed modules |

| 30 | Public Nominatim requests were sent with the document's no-referrer policy and no explicit identifying Referer | The public reverse-geocoding service could reject or throttle regional enrichment | Fixed; fetch uses referrerPolicy: origin and sends only the site origin |
| 31 | Landmark recognition could finish after the selected image changed | A stale landmark label could be rendered alongside another image's location results | Fixed; selection-generation guard now covers both success and failure results |
| 32 | Model progress named a non-existent ONNX artifact | Download progress could show an inaccurate filename | Fixed; progress now reports the actual integrated model_q4.onnx artifact |

## Validation map

- Existing unit suite: 69 checks.
- Existing smoke suite: 30 public landmark records.
- New regional suite: run npm test; includes input validation, Haversine, seed selection, municipality parsing, Overpass query safety, intersection topology, feature aggregation, visual clue extraction, photo coordinate linking and bounded query selection.
- Existing static audit: expanded to check regional integration, cache keys, user-visible coverage disclaimers, license guard and asynchronous stale-result guards.
- GitHub Actions additionally runs JavaScript syntax checks and Chromium integration/browser QA.
- Passing synthetic tests verifies code behavior for the covered fixtures only. It does not prove actual location accuracy, full API availability, iPad Safari behavior or commercial readiness.

## Remaining release blockers

1. Obtain a permissioned ground-truth benchmark covering Japan's prefectures, municipalities, rural/urban scenes, indoor/outdoor scenes, seasons, night photos and illustrations. Report Top-1/Top-5 and geodesic error percentiles.
2. Validate the production data strategy, attribution and license obligations for every model, weight, training dataset, reference photo and derived database.
3. Replace public community API endpoints with contract-compliant production services or a properly operated cache/backend before high-volume commercial use. API-key-free is not unlimited or SLA-backed.
4. Run real iPad Safari, Android Chrome and Windows Chromium tests under weak/interrupted networks and memory pressure.
5. Review privacy and outbound-query disclosures; original image pixels stay local, but OCR phrases, candidate coordinates and public-image searches go to external services.
6. Do not advertise 10–30 m or any fixed accuracy until a held-out ground-truth benchmark demonstrates it.

## Scope and privacy boundary

The regional panel reports public roads/intersections, public facilities and aggregate building morphology. It does not expose individual residential addresses, owners or private-home target candidates.
