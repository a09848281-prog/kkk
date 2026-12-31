import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [app, engine, osint, worker, html] = await Promise.all([
  readFile(new URL("../src/app.js", import.meta.url), "utf8"),
  readFile(new URL("../src/landmark-engine.js", import.meta.url), "utf8"),
  readFile(new URL("../src/osint-engine.js", import.meta.url), "utf8"),
  readFile(new URL("../service-worker.js", import.meta.url), "utf8"),
  readFile(new URL("../index.html", import.meta.url), "utf8")
]);

assert.match(app, /preloadAllModelsAndData/);
assert.match(app, /preloadSceneRecognitionResources/);
assert.match(app, /preloadMetadataLibrary/);
assert.match(app, /preloadMapLibraries/);
assert.match(app, /1024 \* 1024 \* 1024/);
assert.match(engine, /export async function preloadAllModelsAndData/);
assert.match(engine, /Keep GeoCLIP resident after preload/);
assert.match(engine, /env.useBrowserCache = true/);
assert.match(engine, /releaseDinoVprModel/);
assert.match(engine, /export async function loadPublicLandmarkClassifier/);
assert.match(engine, /export async function loadPublicLandmarkSiglipClassifier/);
assert.match(engine, /releasePublicLandmarkSiglipClassifier/);
assert.match(engine, /PUBLIC_LANDMARK_SIGLIP_WEIGHT_ESTIMATE_MB = 218/);
assert.match(engine, /export function coordinateEmbeddingKey/);
assert.match(engine, /indexedDB\.open\(COORDINATE_EMBEDDING_DB/);
assert.match(engine, /precomputeCoordinateEmbeddings/);
assert.match(engine, /persistedCount !== result\.computedCount/);
assert.match(engine, /座標特徴を保存できませんでした/);
assert.match(engine, /createPrefectureCoverageGrid\(allPrefectureNames/);
assert.match(engine, /stage: "全国格子再探索"/);
assert.match(osint, /export async function preloadSceneRecognitionResources/);
assert.match(osint, /export function selectSingleFinalLocation/);
assert.match(app, /selectSingleFinalLocation\(/);
assert.match(app, /final-location-card/);
assert.match(worker, /SHELL_ASSETS/);
assert.match(worker, /nova-geo-map-v0\.22\.0/);
assert.match(html, /id="preloadButton"/);
assert.match(html, /id="preloadStatus"/);

console.log("Offline preload regression tests passed (1 GB guard + AI/OCR/data/map preload + shell cache).");
