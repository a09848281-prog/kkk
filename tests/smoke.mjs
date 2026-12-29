import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const app = readFileSync("src/app.js", "utf8");
const wasm = readFileSync("src/wasm-engine.js", "utf8");
const ai = readFileSync("src/landmark-engine.js", "utf8");
const landmarks = JSON.parse(readFileSync("data/landmarks.json", "utf8"));
const metadata = readFileSync("src/metadata.js", "utf8");
const japanLand = JSON.parse(readFileSync("data/japan-land.json", "utf8"));
const osint = readFileSync("src/osint-engine.js", "utf8");

assert.match(html, /src\/app\.js/);
assert.match(html, /styles\.css/);
assert.ok(existsSync("assets/favicon.svg"));
assert.ok(existsSync("data/japan-land.json"));
assert.equal(japanLand.type, "FeatureCollection");
assert.ok(japanLand.features.length >= 40);
assert.ok(existsSync(".github/workflows/pages.yml"));
assert.ok(landmarks.length >= 5);
assert.equal(new Set(landmarks.map((item) => item.id)).size, landmarks.length);

for (const item of landmarks) {
  assert.ok(typeof item.name === "string" && item.name.length > 0);
  assert.ok(Number.isFinite(item.lat) && item.lat >= -90 && item.lat <= 90);
  assert.ok(Number.isFinite(item.lon) && item.lon >= -180 && item.lon <= 180);
  assert.ok(typeof item.query === "string" && item.query.length > 0);
}

assert.match(ai, /device:\s*"wasm"/);
assert.match(ai, /Xenova\/geoclip-large-patch14/);
assert.match(ai, /AutoModel\.from_pretrained/);
assert.match(ai, /AutoProcessor\.from_pretrained/);
assert.match(ai, /model_file_name: "vision_model"/);
assert.match(ai, /model_file_name: "location_model"/);
assert.match(ai, /gps_gallery\/coordinates_100K\.json/);
assert.match(ai, /image_embeds/);
assert.match(ai, /location_embeds/);
assert.match(ai, /dtype: "q4"/);
assert.match(ai, /RawImage\.fromBlob/);
assert.match(ai, /RawImage\.fromCanvas/);
assert.match(ai, /createMultiCropCanvases/);
assert.match(ai, /const limit = Number\\.isInteger\\(options\\.maxGalleryEntries\\)/);\nassert.match(ai, /isJapanLandCoordinate/);\nassert.match(ai, /locateImageJapan/);
assert.match(wasm, /ORB_create/);
assert.match(wasm, /onRuntimeInitialized/);
assert.match(wasm, /BRIEF_PATTERN/);
assert.match(wasm, /loadOpenCvModuleSource/);
assert.match(wasm, /@techstark\/opencv-js/);
assert.match(metadata, /exifr\.gps/);
assert.match(metadata, /full\.esm\.mjs/);
assert.match(osint, /recognizeSceneText/);
assert.match(osint, /searchCommonsImages/);
assert.match(osint, /rankCommonsVisualMatches/);
assert.match(osint, /inspectCandidateMaps/);
assert.match(osint, /matchBinaryDescriptors/);
assert.ok(existsSync("src/metadata.js"));
assert.match(html, /id="metadataRows"/);
assert.match(html, /id="showExifGpsButton"/);
assert.ok(html.includes("image/heic"));
assert.match(html, /id="sceneEvidenceStatus"/);
assert.match(html, /id="ocrResult"/);
assert.match(html, /id="commonsMatches"/);
assert.match(html, /id="mapEvidence"/);
assert.match(app, /analyzeSceneEvidence/);
assert.match(app, /locateImageJapan/);
assert.match(app, /日本国内で位置を推定/);
assert.match(ai, /rawImageFromCanvas/);
assert.match(ai, /isJapanLandCoordinate/);
assert.match(ai, /createJapanRefinementGrid/);
assert.match(app, /ensureMetadataParsed/);
assert.match(app, /haversineDistanceKm/);
assert.match(app, /fuseLocationEvidence/);
assert.match(app, /progress_total/);
assert.match(app, /maxZoom:\s*19/);
assert.match(app, /image\/jpeg/);

console.log("NOVA GEO smoke tests passed:", landmarks.length, "public landmark records.");
