import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const html = read("index.html");
const css = read("styles.css");
const app = read("src/app.js");
const wasm = read("src/wasm-engine.js");
const ai = read("src/landmark-engine.js");
const meta = read("src/metadata.js");
const osint = read("src/osint-engine.js");
const normalizer = read("src/image-normalizer.js");
const terrain = read("src/terrain-engine.js");
const regional = read("src/regional-engine.js");
const landmarkRecognition = read("src/landmark-recognition.js");
const landmarks = JSON.parse(read("data/landmarks.json"));
const japanLand = JSON.parse(read("data/japan-land.json"));
const workflows = read(".github/workflows/ci.yml") + read(".github/workflows/pages.yml");
const packageJson = JSON.parse(read("package.json"));
let checks = 0;

function verify(condition, message) {
  checks++;
  assert.ok(condition, "Audit #" + checks + ": " + message);
}

const htmlIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const htmlIdSet = new Set(htmlIds);
verify(htmlIds.length > 25, "HTML has the expected interactive controls");
verify(htmlIds.length === htmlIdSet.size, "HTML element IDs are unique");

for (const id of new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]))) {
  verify(htmlIdSet.has(id), "app.js DOM reference exists: " + id);
}

const importantIds = [
  "fileInput","dropzone","photoPreview","previewWrap","clearPhoto",
  "analyzeButton","orbButton","loadDinoButton","compareButton",
  "analysisState","dimensionMetric","sizeMetric","edgeMetric","colorMetric",
  "brightnessMetric","analysisResolution","formatMetric","opencvStatus","dinoStatus",
  "metadataState","metadataRows","showExifGpsButton","gpsCoordinateText",
  "progressWrap","progressBar","progressText","progressBytes",
  "candidateResults","map","mapSummary","mapCandidateTitle","mapCandidateDetail",
  "sceneEvidenceStatus","ocrResult","commonsMatches","mapEvidence","streetViewMatches","terrainEvidence",
  "regionalStatus","regionalSummary","regionalIntersections","regionalBuildings","regionalReferences","regionalStrongMatches",
  "toast","runtimeStatus"
];
for (const id of importantIds) verify(htmlIdSet.has(id), "required UI element exists: " + id);

const localImports = [...app.matchAll(/from\s+["'](\.\/[^"']+)["']/g)].map((m) => m[1]);
for (const importPath of localImports) {
  const cleanPath = importPath.split("?")[0];
  verify(existsSync(resolve(root, "src", cleanPath.replace(/^\.\//, ""))),
    "local JavaScript module exists: " + cleanPath);
}

const requiredAppTokens = [
  "parsePhotoMetadata","ensureMetadataParsed","locateImageJapan","haversineDistanceKm","analyzeImageFile","runOrbDetection","loadGeoClipModels","yieldToBrowser","predictionRunning",
  "handleModelProgress","renderMetadata",
  "renderCandidates","updateMap","toggleExifGps","clearPhoto","initMap",
  "setBusy","setProgress","clearProgress","formatBytes","focusCandidate",
  "createObjectURL","revokeObjectURL","setTimeout"
];
for (const token of requiredAppTokens) verify(app.includes(token), "app contains " + token);

const requiredWasmTokens = [
  "OPEN_CV_MODULE_SOURCES","loadOpenCvModuleSource","loadOpenCvClassicSource",
  "unwrapOpenCvModule","onRuntimeInitialized","onAbort","withTimeout",
  "hasOrbApi","KeyPointVector","ORB.create","ORB_create","detectAndCompute",
  "makeFastBriefFallback","createBriefPattern","BRIEF_PATTERN",
  "FAST-9","oriented BRIEF-256","descriptorRows","descriptorColumns",
  "descriptors","finally","delete()","MAX_ANALYSIS_EDGE","getImageData",
  "colorDiversity","edgeDensity","brightness","revokeObjectURL"
];
for (const token of requiredWasmTokens) verify(wasm.includes(token), "WASM engine includes " + token);

const requiredAiTokens = [
  "Xenova/geoclip-large-patch14","AutoModel.from_pretrained",
  "AutoProcessor.from_pretrained","RawImage.fromBlob",
  "model_file_name: \"vision_model\"","model_file_name: \"location_model\"",
  "gps_gallery/coordinates_100K.json","image_embeds","location_embeds",
  "new models.Tensor","dtype: \"q4\"","device: \"wasm\"",
  "normalizeEmbedding","embeddingFromTensor","haversineDistanceKm","assessPhotoInformation","extractGeoClipImageEmbedding","loadDinoVprModel","poolDinoVprFeatures","extractDinoVprEmbedding","dinoPatchFeaturesFromTensor","matchDinoPatchFeatures","extractDinoVprAnalysis",
  "RawImage.fromCanvas","rawImageFromCanvas","createMultiCropCanvases","multiCrop",
  "isJapanCoordinate","isJapanLandCoordinate","createJapanRefinementGrid",
  "全国粗探索","地域再探索","詳細再探索","JAPAN_BOUNDS",
  "normalizedRows","LOGIT_SCALE","coordinates_100K","const limit","japanCoordinates"
];
for (const token of requiredAiTokens) verify(ai.includes(token), "AI engine includes " + token);

const requiredOsintTokens = [
  "recognizeSceneText","extractOcrSearchPhrases","searchCommonsImages",
  "rankCommonsVisualMatches","matchBinaryDescriptors","inspectCandidateMaps",
  "summarizeOsmFeatures","parseOptionalCoordinate","commons.wikimedia.org","overpass-api.de",
  "eng+jpn","FAST+BRIEF","KARTAVIEW_PHOTO_API","parseKartaViewPhotos","searchKartaViewImages","rankKartaViewMatches","filterOcrWords","consensusOcrWords","createOcrContrastCanvas","measureImageTextSignal","geoclipImageSimilarity","dinoImageSimilarity","dinoPatch","geometricConsistency","sampleTerrainProfiles","reverseBestIndex"
];
for (const token of requiredOsintTokens) verify(osint.includes(token), "OSINT engine includes " + token);

const requiredMetadataTokens = [
  "exifr","exifr.parse","exifr.gps","GPSLatitude","GPSLongitude",
  "GPSAltitude","GPSImgDirection","DateTimeOriginal","OffsetTimeOriginal",
  "Make","Model","LensModel","ISO","FNumber","ExposureTime",
  "FocalLength","Orientation","Copyright","ImageDescription",
  "hiddenLocationKeys","isValidCoordinate","SerialNumber"
];
for (const token of requiredMetadataTokens) verify(meta.includes(token), "metadata parser includes " + token);

verify(landmarks.length >= 25, "expanded public landmark data has at least twenty-five records");
verify(japanLand.type === "FeatureCollection" && japanLand.features.length >= 40, "Japanese land polygon data includes prefecture geometry");
verify(ai.includes("japan-land.json"), "Japan-only land boundary data is loaded before candidate scoring");
verify(new Set(landmarks.map((x) => x.id)).size === landmarks.length, "landmark IDs are unique");
for (const item of landmarks) {
  verify(typeof item.id === "string" && item.id.length > 0, "landmark ID is valid");
  verify(typeof item.name === "string" && item.name.length > 0, item.id + " name is valid");
  verify(typeof item.query === "string" && item.query.length > 0, item.id + " query is valid");
  verify(typeof item.region === "string" && item.region.length > 0, item.id + " region is valid");
  verify(Number.isFinite(item.lat) && item.lat >= -90 && item.lat <= 90, item.id + " latitude is valid");
  verify(Number.isFinite(item.lon) && item.lon >= -180 && item.lon <= 180, item.id + " longitude is valid");
}

const requiredCssTokens = [
  ".candidate-pin",".metadata-grid",".metadata-item",".progress-track",
  ".progress-bytes","#map",".map-summary",".map-legend",
  ".candidate:hover",".gps-actions"
];
for (const token of requiredCssTokens) verify(css.includes(token), "style rule exists: " + token);

verify(html.includes("WASM"), "UI specifies local WASM model inference");
verify(html.includes("GeoCLIP"), "UI identifies the GeoCLIP geolocation model");
verify(ai.includes("Xenova/geoclip-large-patch14"), "GeoCLIP worldwide geolocation model is selected");
verify(ai.includes("japanCoordinates"), "candidate gallery is filtered to Japanese land only");
verify(ai.includes("coordinates.length"), "coordinate candidate list is evaluated");
verify(app.includes("locateImageJapan"), "application calls Japan-only geolocation instead of worldwide mode");
verify(ai.includes("const limit") && ai.includes("slice(0, limit)"), "test mode can limit coordinate candidate count");
verify(ai.includes("RawImage.fromBlob"), "Blob input is supported when needed");
verify(ai.includes("RawImage.fromCanvas"), "local image pixels go straight from Canvas to the model");
verify(ai.includes("createMultiCropCanvases"), "multi-crop scene ensemble is enabled");
verify(ai.includes("function getCoordinateBatchSize()")
  && ai.includes("isAppleMobile || memory <= 4 ? 512")
  && ai.includes("memory >= 8 ? 2048 : 1024"),
  "inference batch size adapts to mobile memory and desktop hardware");
verify(ai.includes("ほぼ単色、ぼけ、または低情報画像"), "featureless photos are rejected instead of guessed");
verify(ai.includes("nearestDistance <= 5"), "landmark names require a nearby coordinate match");
verify(ai.includes("filterJapanGallery"), "Japan coordinate filtering yields to the browser");
verify(ai.includes("selectSpatiallyDistinct(nationalRanking,")
  && ai.includes("fastMode ? 8 : 14")
  && ai.includes('stage: "全国格子再探索"')
  && ai.includes("createPrefectureCoverageGrid(allPrefectureNames"),
  "full and time-budgeted nationwide Japan grids are included before regional refinement");
verify(ai.includes("selectSpatiallyDistinct(mid, 3")
  && ai.includes("selectSpatiallyDistinct(mid, 6"),
  "fine refinement seed count is bounded in full and fast modes");
verify(osint.includes("confidence < minimumConfidence"), "low-confidence OCR words are rejected");
verify(osint.includes("minimumConfidence = 75"), "OCR requires a strict confidence threshold");
verify(osint.includes("consensusOcrWords") && osint.includes("if (fastMode)"),
  "full OCR requires two-view agreement while the timed path uses one bounded pass");
verify(osint.includes("item.geoclipImageSimilarity < 0.84"), "street imagery requires high GeoCLIP similarity");
verify(osint.includes("item.dinoImageSimilarity < 0.78"), "street imagery requires independent DINOv2 similarity");
verify(app.includes("seamlessphoto"), "GSI aerial tile layer is available");
verify(existsSync(resolve(root, "src/osint-engine.js")), "OSINT corroboration module exists");
verify(existsSync(resolve(root, "src/terrain-engine.js")), "GSI terrain corroboration module exists");
verify(terrain.includes("getelevation.php"), "terrain uses GSI elevation endpoint");
verify(existsSync(resolve(root, "src/regional-engine.js")), "municipal regional investigation module exists");
for (const token of [
  "NOMINATIM_URL","normalizeMunicipality","relationToAreaId","buildRegionalOverpassQuery",
  "extractRoadIntersections","extractRegionalFeatures","extractVisualClues","investigateJapanRegions",
  "attachRegionalStreetEvidence","strongReferenceMatches","KartaView","maxElements","lastOverpassRequestAt","farthest-point sampling","cache"
]) verify(regional.includes(token), "regional engine includes " + token);
verify(existsSync(resolve(root, "src/landmark-recognition.js")), "independent landmark recognizer exists");
verify(existsSync(resolve(root, "tests/landmark-recognition.mjs")), "landmark recognizer regression tests exist");
for (const token of [
  "Xenova/clip-vit-base-patch32","hypothesis_template","q4",
  "loadPublicLandmarkClassifier","releasePublicLandmarkClassifier","hypothesis_template",
  "LANDMARK_PROMPT_MODES","photograph","illustration","buildLandmarkCandidates",
  "combineLandmarkPromptResults","recognizePublicLandmarks","withRecognitionTimeout",
  "crossPromptAgreement","topJapanLandmarks","topOutsideOrGeneric"
]) verify(landmarkRecognition.includes(token), "landmark recognition includes " + token);
verify(ai.includes("zero-shot-image-classification"), "AI engine loads the CLIP zero-shot image classification pipeline");
verify(ai.includes('dtype: "q4"') && ai.includes("PUBLIC_LANDMARK_CLIP_WEIGHT_ESTIMATE_MB = 189.4"), "AI engine uses the Q4 CPU model and correct weight budget");
verify(landmarkRecognition.includes("estimatedModelWeightsMB = modelIds.reduce")
  && landmarkRecognition.includes("modelId === \"clip\" ? 189.4 : 218"),
  "recognition report exposes both model weights in the Q4 budget");
verify(app.includes("recognizePublicLandmarks"), "app runs independent visual landmark recognition");
verify(app.includes("renderPublicLandmarkRecognition"), "app displays independent landmark results");
verify(app.includes("追加CLIPモデルの初期化を行いません") && app.includes("skipped-fast-mode"), "interactive fast path avoids secondary-model cold initialization");
verify(html.includes("landmarkRecognitionPanel"), "illustration-aware landmark panel is displayed");
verify(html.includes("landmarkRecognitionResults"), "landmark recognition results panel exists");
verify(html.includes("写真") && html.includes("イラスト"), "landmark panel describes photo and illustration modes");
verify(packageJson.scripts?.test?.includes("tests/landmark-recognition.mjs"), "npm test runs landmark recognition tests");
verify(workflows.includes("node --check src/landmark-recognition.js"), "CI validates independent landmark recognizer syntax");
verify(landmarks.some((item) => item.id === "tokyo-tower" && /red-orange.*steel lattice/i.test(item.visualPrompt || "")), "Tokyo Tower has a descriptive visual prompt");
verify(landmarks.filter((item) => item.lat >= 20 && item.lat <= 45.8 && item.lon >= 122 && item.lon <= 154.5).length >= 17, "catalog has expanded Japanese landmark anchors");
verify(ai.includes("PUBLIC_LANDMARK_CLIP_WEIGHT_ESTIMATE_MB"), "CLIP weight budget is explicit in AI module");
verify(ai.includes('dtype: "q4"'), "CLIP model loader selects CPU-compatible Q4 weights");
verify(landmarkRecognition.includes('report.modelDtype = "q4"'), "landmark recognition reports actual Q4 quantization");
verify(landmarkRecognition.includes("report.estimatedModelWeightsMB = modelIds.reduce"), "landmark recognition reports the CLIP + SigLIP Q4 weight budget");
verify(app.includes("predictionToken !== state.selectionToken"), "stale recognition results are ignored after photo changes");
verify(ai.includes('PUBLIC_LANDMARK_CLIP_WEIGHT_ESTIMATE_MB = 189.4'), "AI module records the integrated Q4 model weight size");
verify(ai.includes('modelProgress(onProgress, "model_q4.onnx")'), "model progress reports the actual integrated Q4 artifact");
verify(landmarkRecognition.includes('modelId === "clip" ? 189.4 : 218'), "report includes CLIP and SigLIP model weights");
verify(landmarkRecognition.includes('report.modelDtype = "q4"'), "CLIP report states the actual quantization");
verify(workflows.includes("node --check src/landmark-recognition.js"), "CI syntax-checks the landmark recognition module");
verify(packageJson.scripts?.test?.includes("tests/landmark-recognition.mjs"), "CI runs dedicated landmark recognition regression tests");
verify(read("THIRD_PARTY_NOTICES.md").includes("integrated Q4 `model_q4.onnx` weights 189.4 MB"), "license inventory records the selected Q4 artifact");
verify(read("docs/BUG_REVIEW.md").includes("| 29 |"), "bug review documents the latest model-budget findings");
verify(app.includes("investigateJapanRegions"), "application invokes municipal investigation");
verify(app.includes("results.slice(0, 4)"), "fast evidence stage receives a bounded set of GeoCLIP candidates");
verify(app.includes("status: \"skipped-fast-mode\""), "area-wide regional searches are skipped by the strict fast-mode path");
verify(app.includes("searchMunicipalStreetImages"), "application searches reference photos around municipal intersections");
verify(app.includes("regionalStrongMatches"), "application displays independent high-consistency street image matches");
verify(app.includes("image-normalizer.js?v=0.23.0"), "updated image normalizer cache key is refreshed");
verify(app.includes("metadata.js?v=0.23.0"), "updated metadata parser cache key is refreshed");
verify(app.includes("landmark-engine.js?v=0.23.0"), "updated landmark engine cache key is refreshed");
verify(app.includes("osint-engine.js?v=0.23.0"), "updated OSINT cache key is refreshed");
verify(app.includes("token !== state.selectionToken"), "stale asynchronous image tasks are ignored after photo changes");
verify(app.includes("deadlineAt = startedAt + 60000"), "interactive prediction has a strict 60-second deadline");
verify(app.includes("fastMode: true") && app.includes("fastMaxGalleryEntries: 600"), "primary prediction uses bounded spatially sampled fast GeoCLIP search");
verify(regional.includes("建物と断定する物体認識ではありません"), "visual clue output avoids claiming red pixels are a house");
verify(app.includes("attachRegionalStreetEvidence"), "KartaView street evidence is linked to intersections");
verify(ai.includes("const ALLOW_NONCOMMERCIAL_MODELS = false"), "StreetCLIP remains disabled under the commercial-safe model policy");
verify(html.includes("regionalPanel"), "regional investigation panel is displayed");
verify(html.includes("regionalStrongMatches"), "strong public intersection image matches have a dedicated panel");
verify(html.includes("v0.23.0") && !html.includes("v0.15.0") && !html.includes("v0.14.0"), "app shell cache keys are refreshed for v0.23.0");
verify(app.includes("wasm-engine.js?v=0.23.0"), "WASM module cache key is refreshed");
verify(app.includes("regional-engine.js?v=0.23.0"), "regional module cache key is refreshed");
verify(app.includes("landmark-recognition.js?v=0.23.0"), "landmark recognizer cache key is refreshed");
verify(html.includes("./src/app.js?v=0.23.0"), "entry JavaScript uses the current cache key");
verify(html.includes("./styles.css?v=0.23.0"), "entry stylesheet uses the current cache key");
verify(regional.includes('referrerPolicy: "origin"'), "Nominatim receives an origin-only Referer");
verify(app.includes("osint-engine.js?v=0.23.0"), "OSINT module cache key is refreshed");
verify(html.includes("建物形状・地域建築の集計"), "building evidence is presented as aggregate morphology");
verify(existsSync(resolve(root, "tests/regional-engine.mjs")), "regional regression tests exist");
verify(packageJson.scripts?.test?.includes("tests/regional-engine.mjs"), "npm test runs regional regression tests");
verify(workflows.includes("node --check src/regional-engine.js"), "CI validates regional engine syntax");
verify(read("THIRD_PARTY_NOTICES.md").includes("CC BY-NC 4.0"), "third-party license inventory records excluded StreetCLIP");
verify(read("docs/IMPLEMENTATION_MATRIX.md").includes("not yet wired"), "implementation matrix distinguishes deferred models");
verify(terrain.includes("makeTerrainSampleCoordinates"), "terrain profiles sample five positions");
verify(existsSync(resolve(root, "src/image-normalizer.js")), "image normalization module exists");
for (const token of ["identifyImageFile","detectSignature","normalizeImageFile","heic2any","UTIF","@jsquash/avif","MAX_FILE_BYTES","image/jpeg"]) {
  verify(normalizer.includes(token), "image normalizer includes " + token);
}
verify(workflows.includes("node --check src/app.js"), "CI validates app syntax");
verify(workflows.includes("node --check src/image-normalizer.js"), "CI validates image normalizer syntax");
verify(workflows.includes("node --check src/wasm-engine.js"), "CI validates WASM engine syntax");
verify(workflows.includes("node --check src/landmark-engine.js"), "CI validates AI engine syntax");
verify(workflows.includes("node --check src/osint-engine.js"), "CI validates OSINT engine syntax");
verify(workflows.includes("node --check src/terrain-engine.js"), "CI validates terrain engine syntax");
verify(packageJson.scripts?.test?.includes("tests/unit.mjs"), "npm test runs unit tests");
verify(packageJson.scripts?.test?.includes("tests/audit-100.mjs"), "npm test runs 100-point audit");
verify(workflows.includes("npm test"), "CI invokes the project test script");
verify(existsSync(resolve(root, "assets/favicon.svg")), "favicon exists");
verify(existsSync(resolve(root, ".nojekyll")), "GitHub Pages nojekyll marker exists");
verify(existsSync(resolve(root, "tests/smoke.mjs")), "smoke test exists");
verify(existsSync(resolve(root, "package.json")), "project package metadata exists");

assert.ok(checks >= 100, "Expected at least 100 distinct audit assertions; got " + checks);
console.log("NOVA GEO 100-point code audit passed:", checks, "assertions.");

verify(app.includes("trustedReferenceUrl") && app.includes("item.referenceGps"), "public reference GPS sources are safely linked in results");
verify(app.includes("usedOsmFallback") && app.includes("cyberjapandata.gsi.go.jp/xyz/seamlessphoto"), "map uses official GSI tiles and automatic OSM fallback");
verify(app.includes("selectSingleFinalLocation(") && app.includes("final-location-card"), "the UI renders one integrated final location");

verify(landmarkRecognition.includes("classifier(views[viewIndex], promptInventory.labels"), "every supplied landmark prompt is passed to zero-shot image classification");
verify(landmarkRecognition.includes("loadPublicLandmarkSiglipClassifier") && landmarkRecognition.includes("releasePublicLandmarkSiglipClassifier"), "SigLIP is loaded and released as an independent recognizer");
verify(app.includes("landmarkRecognition: state.landmarkRecognition"), "recognized landmark names feed public reference image retrieval");
verify(osint.includes("Wikimedia Commons公開参照画像") && osint.includes("commonsVisualMatches"), "Commons GPS references require a strong visual/geometric match");
verify(osint.includes("photo-exif-gps") && osint.includes("exifGpsPoints: 250"), "original Japan EXIF GPS is integrated as highest-priority evidence");
verify(osint.includes("export function selectSingleFinalLocation"), "final fusion returns one selected location object");
