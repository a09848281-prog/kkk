import assert from "node:assert/strict";
import { fetchWithRetry, fetchJsonWithRetry, retryOperation } from "../src/network.js";
import { readFileSync } from "node:fs";
import {
  makeFastBriefFallback
} from "../src/wasm-engine.js";
import { identifyImageFile } from "../src/image-normalizer.js";
import {
  normalizeEmbedding,
  embeddingFromTensor,
  cosineSimilarity,
  extractImageVector,
  haversineDistanceKm,
  rawImageFromCanvas,
  assessPhotoInformation,
  poolDinoVprFeatures,
  dinoPatchFeaturesFromTensor,
  matchDinoPatchFeatures,
  estimatePatchGeometricConsistency,
  normalizeStreetClipPredictions,
  findJapanPrefecture,
  createPrefectureCoverageGrid,
  isJapanCoordinate,
  isJapanLandCoordinate,
  createJapanRefinementGrid
} from "../src/landmark-engine.js";
import { parseGsiElevation, makeTerrainSampleCoordinates } from "../src/terrain-engine.js";
import {
  extractOcrSearchPhrases,
  filterOcrWords,
  consensusOcrWords,
  measureImageTextSignal,
  matchBinaryDescriptors,
  summarizeOsmFeatures,
  fuseLocationEvidence,
  parseOptionalCoordinate,
  parseKartaViewPhotos
} from "../src/osint-engine.js";

const unitChecks = [];
function check(name, fn) {
  try {
    fn();
    unitChecks.push({ name, ok: true });
  } catch (error) {
    unitChecks.push({ name, ok: false, error: error.message });
    throw error;
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    unitChecks.push({ name, ok: true });
  } catch (error) {
    unitChecks.push({ name, ok: false, error: error.message });
    throw error;
  }
}

check("Commons EXIF GPS decimal coordinates are parsed", () => {
  assert.equal(parseOptionalCoordinate("35.681236", -90, 90), 35.681236);
  assert.equal(parseOptionalCoordinate("139.767125", -180, 180), 139.767125);
});
check("Commons EXIF GPS degrees-minutes-seconds coordinates are parsed", () => {
  const latitude = parseOptionalCoordinate("35°40′52.45″N", -90, 90);
  const longitude = parseOptionalCoordinate("139°41′01.65″E", -180, 180);
  assert.ok(Math.abs(latitude - 35.681236) < 0.00001);
  assert.ok(Math.abs(longitude - 139.683792) < 0.00001);
});
check("Commons EXIF GPS hemisphere references preserve west and south signs", () => {
  assert.ok(parseOptionalCoordinate("35°30'0", -90, 90, "S") < 0);
  assert.ok(parseOptionalCoordinate("139°30'0", -180, 180, "W") < 0);
});
check("Commons EXIF rational GPS coordinates accept arrays", () => {
  assert.ok(Math.abs(parseOptionalCoordinate([35, 40, 52.45], -90, 90) - 35.681236) < 0.00001);
});


await checkAsync("Image format detection trusts binary signature over a misleading extension and MIME", async () => {
  const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16])], { type: "image/png" });
  Object.defineProperty(file, "name", { value: "photo.png" });
  const result = await identifyImageFile(file);
  assert.equal(result.format, "jpeg");
  assert.equal(result.detectedBy, "ファイル内容");
  assert.equal(result.mismatch, true);
});
await checkAsync("Image format detection accepts an empty browser MIME type from the extension", async () => {
  const file = new Blob([new Uint8Array([0, 0, 0, 0])], { type: "" });
  Object.defineProperty(file, "name", { value: "scanned-photo.TIFF" });
  const result = await identifyImageFile(file);
  assert.equal(result.format, "tiff");
  assert.equal(result.detectedBy, "拡張子");
});
await checkAsync("HEIC and AVIF brand signatures are detected independently of the file extension", async () => {
  const heic = new Blob([new Uint8Array([
    0,0,0,24, 0x66,0x74,0x79,0x70, 0x68,0x65,0x69,0x63, 0,0,0,0, 0x68,0x65,0x69,0x63
  ])], { type: "" });
  Object.defineProperty(heic, "name", { value: "unknown.bin" });
  assert.equal((await identifyImageFile(heic)).format, "heic");

  const avif = new Blob([new Uint8Array([
    0,0,0,24, 0x66,0x74,0x79,0x70, 0x61,0x76,0x69,0x66, 0,0,0,0, 0x61,0x76,0x69,0x66
  ])], { type: "" });
  Object.defineProperty(avif, "name", { value: "unknown.bin" });
  assert.equal((await identifyImageFile(avif)).format, "avif");
});
await checkAsync("TIFF byte order signature is detected when browser MIME is empty", async () => {
  const file = new Blob([new Uint8Array([0x49,0x49,0x2a,0,8,0,0,0])], { type: "" });
  Object.defineProperty(file, "name", { value: "scan.unknown" });
  const result = await identifyImageFile(file);
  assert.equal(result.format, "tiff");
  assert.equal(result.detectedBy, "ファイル内容");
});
await checkAsync("Image format detection rejects a non-image file without a known image extension", async () => {
  const file = new Blob(["not an image"], { type: "text/plain" });
  Object.defineProperty(file, "name", { value: "notes.txt" });
  await assert.rejects(() => identifyImageFile(file), /画像形式を判定できません/);
});

check("Coarse Japan bounds include Japanese islands before exact polygon filtering", () => {
  assert.equal(isJapanCoordinate(35.68, 139.69), true);
  assert.equal(isJapanCoordinate(24.45, 123.0), true);
  assert.equal(isJapanCoordinate(37.56, 126.98), true);
  assert.equal(isJapanCoordinate(35.18, 129.07), true);
  assert.equal(isJapanCoordinate(25.03, 121.56), false);
  assert.equal(isJapanCoordinate(31.23, 121.47), false);
  assert.equal(isJapanCoordinate(35.68, -120.0), false);
});
check("Japanese land polygon filter distinguishes land from nearby sea", () => {
  const polygons = [{
    bounds: { minLon: 138, maxLon: 139, minLat: 35, maxLat: 36 },
    rings: [[[138,35],[139,35],[139,36],[138,36],[138,35]]]
  }];
  assert.equal(isJapanLandCoordinate(35.5, 138.5, polygons), true);
  assert.equal(isJapanLandCoordinate(36.2, 138.5, polygons), false);
  assert.equal(isJapanLandCoordinate(35.5, 139.5, polygons), false);
});
check("Actual prefecture polygons accept Japan and reject nearby countries", () => {
  const geo = JSON.parse(readFileSync(new URL("../data/japan-land.json", import.meta.url), "utf8"));
  const polygons = [];
  for (const feature of geo.features) {
    const geometry = feature.geometry;
    const parts = geometry.type === "Polygon" ? [geometry.coordinates]
      : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    for (const rings of parts) {
      const outer = rings[0] || [];
      const xs = outer.map((p) => Number(p[0]));
      const ys = outer.map((p) => Number(p[1]));
      polygons.push({
        rings,
        bounds: {
          minLon: Math.min(...xs), maxLon: Math.max(...xs),
          minLat: Math.min(...ys), maxLat: Math.max(...ys)
        }
      });
    }
  }
  assert.ok(isJapanLandCoordinate(35.681236, 139.767125, polygons), "Tokyo should be included");
  assert.ok(isJapanLandCoordinate(34.702485, 135.495951, polygons), "Osaka should be included");
  assert.ok(isJapanLandCoordinate(26.212401, 127.680932, polygons), "Naha should be included");
  assert.equal(isJapanLandCoordinate(37.5665, 126.9780, polygons), false, "Seoul must be excluded");
  assert.equal(isJapanLandCoordinate(35.1796, 129.0756, polygons), false, "Busan must be excluded");
  assert.equal(isJapanLandCoordinate(25.0330, 121.5654, polygons), false, "Taipei must be excluded");
  assert.equal(isJapanLandCoordinate(31.2304, 121.4737, polygons), false, "Shanghai must be excluded");
});

check("Japan refinement grid remains within supplied land geometry", () => {
  const polygons = [{
    bounds: { minLon: 138, maxLon: 139, minLat: 35, maxLat: 36 },
    rings: [[[138,35],[139,35],[139,36],[138,36],[138,35]]]
  }];
  const grid = createJapanRefinementGrid([{ lat: 35.5, lon: 138.5 }], polygons, {
    radiusKm: 4.5, stepKm: 1.5, stage: "unit-test"
  });
  assert.ok(grid.length > 1);
  assert.ok(grid.every((point) => isJapanLandCoordinate(point.lat, point.lon, polygons)));
  assert.ok(grid.every((point) => point.stage === "unit-test"));
});
check("GeoCLIP RawImage is created from direct RGBA pixel data", () => {
  let captured;
  class FakeRawImage {
    constructor(data, width, height, channels) {
      captured = { data, width, height, channels };
    }
  }
  const pixels = new Uint8ClampedArray([10,20,30,255,40,50,60,255]);
  const canvas = {
    width: 2, height: 1,
    getContext() {
      return { getImageData: () => ({ data: pixels }) };
    }
  };
  const image = rawImageFromCanvas(FakeRawImage, canvas);
  assert.ok(image instanceof FakeRawImage);
  assert.equal(captured.data, pixels);
  assert.equal(captured.width, 2);
  assert.equal(captured.height, 1);
  assert.equal(captured.channels, 4);
});

check("KartaView public photos parse coordinates, image URLs and metadata", () => {
  const candidate = { id: "candidate-1", lat: 35.6812, lon: 139.7671, geoRank: 1 };
  const parsed = parseKartaViewPhotos({
    result: { data: [
      {
        id: 123, lat: 35.6813, lng: 139.7672, heading: 92.5,
        shotDate: "2025-06-01T12:00:00Z", visibility: "public",
        fileurlProc: "http://images.example.org/123.jpg",
        fileurlLTh: "https://images.example.org/123-thumb.jpg"
      },
      {
        id: 124, lat: 37.5665, lng: 126.978, visibility: "public",
        fileurl: "https://images.example.org/outside.jpg"
      },
      {
        id: 125, lat: 35.6814, lng: 139.7673, visibility: "private",
        fileurl: "https://images.example.org/private.jpg"
      }
    ] }
  }, candidate);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "123");
  assert.equal(parsed[0].candidateId, "candidate-1");
  assert.ok(parsed[0].distanceMeters < 100);
  assert.equal(parsed[0].heading, 92.5);
  assert.match(parsed[0].imageUrl, /^https:/);
  assert.equal(parsed[0].thumbUrl, "https://images.example.org/123-thumb.jpg");
});
check("KartaView parser supports alternate payload shapes and excludes non-Japan coordinates", () => {
  const parsed = parseKartaViewPhotos({
    data: [{
      id: 9, latitude: 35.0, longitude: 140.0,
      fileurlTh: "https://images.example.org/a.jpg"
    }]
  }, { id: "candidate-2", lat: 35.001, lon: 140.001 }, 4);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].sequenceId, "");
  assert.deepEqual(parseKartaViewPhotos({
    result: { data: [{ id: 10, lat: 48.8, lng: 2.3, fileurl: "https://images.example.org/x.jpg" }] }
  }, { id: "x", lat: 48.8, lon: 2.3 }), []);
});

check("DINOv2 patch descriptors are mean-pooled and L2-normalized", () => {
  const pooled = poolDinoVprFeatures({
    dims: [1, 3, 2],
    data: new Float32Array([99, 99, 1, 0, 0, 1])
  });
  assert.equal(pooled.length, 2);
  assert.ok(Math.abs(pooled[0] - Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs(pooled[1] - Math.SQRT1_2) < 1e-6);
});
check("DINOv2 local patch tensor removes CLS and normalizes each patch", () => {
  const values = new Array(16).fill(99);
  for (let i = 0; i < 16; i++) {
    const row = new Array(16).fill(0);
    row[i] = 1;
    values.push(...row);
  }
  const patches = dinoPatchFeaturesFromTensor({ dims: [1, 17, 16], data: new Float32Array(values) });
  assert.equal(patches.rows, 16);
  assert.equal(patches.gridSize, 4);
  assert.equal(patches.columns, 16);
  assert.equal(patches.features.length, 256);
});
check("DINOv2 16x16 patches are reduced to an 8x8 mobile matching grid", () => {
  const data = new Float32Array(257 * 8);
  data.fill(77, 0, 8);
  for (let row = 0; row < 256; row++) data[(row + 1) * 8 + (row % 8)] = 1;
  const patches = dinoPatchFeaturesFromTensor({ dims: [1, 257, 8], data });
  assert.equal(patches.rows, 64);
  assert.equal(patches.gridSize, 8);
  assert.equal(patches.columns, 8);
});
check("DINOv2 mutual patch matcher keeps spatially consistent correspondence", () => {
  const features = new Float32Array(16 * 16);
  for (let i = 0; i < 16; i++) features[i * 16 + i] = 1;
  const input = { features, rows: 16, columns: 16, gridSize: 4 };
  const result = matchDinoPatchFeatures(input, input);
  assert.equal(result.matches, 16);
  assert.equal(result.inliers, 16);
  assert.equal(result.coverage, 1);
  assert.equal(result.geometricConsistency, 1);
});
check("DINOv2 affine RANSAC tolerates scale, rotation and mild viewpoint changes", () => {
  const referencePoints = [
    [0.10, 0.10], [0.30, 0.12], [0.55, 0.13], [0.78, 0.18],
    [0.18, 0.42], [0.42, 0.48], [0.68, 0.43], [0.86, 0.63],
    [0.16, 0.78], [0.47, 0.82], [0.72, 0.84]
  ];
  const matches = referencePoints.map(([rx, ry]) => ({
    rx, ry,
    qx: 0.82 * rx - 0.08 * ry + 0.12,
    qy: 0.06 * rx + 0.88 * ry + 0.05
  }));
  matches.push(
    { rx: 0.22, ry: 0.24, qx: 0.86, qy: 0.09 },
    { rx: 0.61, ry: 0.26, qx: 0.07, qy: 0.91 },
    { rx: 0.33, ry: 0.68, qx: 0.91, qy: 0.88 }
  );
  const result = estimatePatchGeometricConsistency(matches);
  assert.equal(result.model, "affine-ransac");
  assert.ok(result.inliers.length >= referencePoints.length);
  assert.ok(result.coverage >= 0.35);
  assert.ok(result.transform && Number.isFinite(result.transform.scale));
});
check("DINOv2 patch geometry falls back safely for too few correspondences", () => {
  const result = estimatePatchGeometricConsistency([
    { rx: 0.2, ry: 0.2, qx: 0.3, qy: 0.3 },
    { rx: 0.6, ry: 0.2, qx: 0.7, qy: 0.3 },
    { rx: 0.3, ry: 0.7, qx: 0.4, qy: 0.8 }
  ]);
  assert.equal(result.model, "translation");
  assert.equal(result.inliers.length, 3);
});

check("GSI elevation parser accepts valid DEM data and rejects no-data values", () => {
  assert.deepEqual(parseGsiElevation({ elevation: "42.7", hsrc: "5m（レーザ）" }),
    { elevation: 42.7, source: "5m（レーザ）" });
  assert.equal(parseGsiElevation({ elevation: "-----", hsrc: "-----" }), null);
});
check("GSI terrain sampler creates center and four cardinal samples", () => {
  const points = makeTerrainSampleCoordinates(35, 139, 220);
  assert.equal(points.length, 5);
  assert.equal(points[0].label, "中心");
  assert.ok(points[1].lat > 35);
  assert.ok(points[2].lon > 139);
  assert.ok(points[3].lat < 35);
  assert.ok(points[4].lon < 139);
});
check("OCR consensus retains only words repeated in both independent image views", () => {
  const result = consensusOcrWords(
    [
      { text: "東京駅", confidence: 96 },
      { text: "架空の文字", confidence: 99 },
      { text: "SHIBUYA", confidence: 90 }
    ],
    [
      { text: "東京駅", confidence: 91 },
      { text: "別の誤読", confidence: 98 },
      { text: "SHIBUYA", confidence: 87 }
    ]
  );
  assert.deepEqual(result.map((word) => word.text), ["東京駅", "SHIBUYA"]);
});
check("OCR consensus returns no words when views disagree", () => {
  const result = consensusOcrWords(
    [{ text: "東京駅", confidence: 98 }],
    [{ text: "架空看板", confidence: 98 }]
  );
  assert.deepEqual(result, []);
});
check("OCR word filter rejects low-confidence hallucinations and symbol noise", () => {
  const words = filterOcrWords([
    { text: "東京駅", confidence: 96 },
    { text: "SHIBUYA", confidence: 88 },
    { text: "xqv", confidence: 24 },
    { text: "@@@@", confidence: 99 },
    { text: "111111", confidence: 99 },
    { text: "aaaaa", confidence: 91 },
    { text: "京都", confidence: 64 }
  ]);
  assert.deepEqual(words.map((word) => word.text), ["東京駅", "SHIBUYA"]);
});
check("OCR word filter accepts Japanese and English only above the strict confidence threshold", () => {
  const words = filterOcrWords([
    { text: "金閣寺", confidence: 65 },
    { text: "KYOTO", confidence: 65 },
    { text: "大阪", confidence: 64 }
  ]);
  assert.deepEqual(words.map((word) => word.text), ["金閣寺", "KYOTO"]);
});
check("OCR text is converted to safe short search phrases", () => {
  const phrases = extractOcrSearchPhrases("京都駅\nKYOTO STATION\nTEL 09012345678");
  assert.ok(phrases.includes("京都駅"));
  assert.ok(phrases.includes("KYOTO STATION"));
  assert.ok(!phrases.some((phrase) => /09012345678/.test(phrase)));
  assert.ok(!phrases.includes("09012345678"));
});
check("FAST-BRIEF descriptor matcher recognizes identical binary features", () => {
  const descriptors = new Uint8Array(64);
  descriptors.fill(255, 32, 64);
  const data = { descriptors, descriptorRows: 2, descriptorColumns: 32 };
  const score = matchBinaryDescriptors(data, data);
  assert.equal(score.matches, 2);
  assert.equal(score.similarity, 100);
});
check("FAST-BRIEF removes mutual matches with inconsistent image displacement", () => {
  const descriptors = new Uint8Array(128);
  descriptors.fill(255, 32, 64);
  descriptors.fill(85, 64, 96);
  descriptors.fill(170, 96, 128);
  const points = [
    { x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 },
    { x: 0.1, y: 0.4 }, { x: 0.4, y: 0.4 }
  ];
  const query = { descriptors, descriptorRows: 4, descriptorColumns: 32, keypointPositions: points };
  const reference = {
    descriptors, descriptorRows: 4, descriptorColumns: 32,
    keypointPositions: [...points.slice(0, 3), { x: 0.95, y: 0.95 }]
  };
  const result = matchBinaryDescriptors(query, reference);
  assert.equal(result.rawMatches, 4);
  assert.ok(result.geometricInliers < result.rawMatches);
});
check("Evidence fusion promotes a candidate with a geotagged visual match", () => {
  const candidates = [
    { id: "a", lat: 36, lon: 140, geoRank: 1 },
    { id: "b", lat: 35.001, lon: 139.001, geoRank: 2 }
  ];
  const ranked = fuseLocationEvidence(candidates, {
    commons: [{ latitude: 35.0011, longitude: 139.0011, visualMatches: 5 }],
    osm: []
  });
  assert.equal(ranked[0].id, "b");
  assert.equal(ranked[0].geoClipOriginalRank, 2);
  assert.equal(ranked[0].evidence.geotaggedVisualMatches, 1);
});
check("KartaView evidence requires ORB, GeoCLIP and DINOv2 image agreement", () => {
  const candidates = [
    { id: "street-a", lat: 35.0, lon: 139.0, geoRank: 1 },
    { id: "street-b", lat: 35.1, lon: 139.1, geoRank: 2 }
  ];
  const noGeoAgreement = fuseLocationEvidence(candidates, {
    streetView: [{ candidateId: "street-b", visualMatches: 20, geoclipImageSimilarity: 0.72, dinoImageSimilarity: 0.92 }]
  });
  assert.equal(noGeoAgreement[0].id, "street-a");
  const noDinoAgreement = fuseLocationEvidence(candidates, {
    streetView: [{ candidateId: "street-b", visualMatches: 20, geoclipImageSimilarity: 0.91, dinoImageSimilarity: 0.70 }]
  });
  assert.equal(noDinoAgreement[0].id, "street-a");
  const noSemanticAgreement = noDinoAgreement;
  assert.equal(noSemanticAgreement[0].id, "street-a");
  const ranked = fuseLocationEvidence(candidates, {
    streetView: [{ candidateId: "street-b", visualMatches: 8, geoclipImageSimilarity: 0.91, dinoImageSimilarity: 0.88 }]
  });
  assert.equal(ranked[0].id, "street-b");
  assert.equal(ranked[0].evidence.streetVisualMatches, 1);
  assert.equal(ranked[0].evidence.streetViewPoints, 8);
  assert.equal(ranked[0].evidenceStrength, "候補周辺の公開写真と視覚一致");
});

check("Evidence fusion preserves GeoCLIP order without corroborating evidence", () => {
  const ranked = fuseLocationEvidence([
    { id: "a", lat: 0, lon: 0, geoRank: 1 },
    { id: "b", lat: 1, lon: 1, geoRank: 2 }
  ]);
  assert.deepEqual(ranked.map((item) => item.id), ["a", "b"]);
  assert.equal(ranked[0].evidenceStrength, "未検証 — AI類似度の順位のみ");
});

check("OSM feature summary counts buildings and matches OCR names", () => {
  const summary = summarizeOsmFeatures([
    { type: "node", id: 1, lat: 35, lon: 135, tags: { name: "京都駅", highway: "bus_stop" } },
    { type: "way", id: 2, center: { lat: 35.001, lon: 135.001 }, tags: { building: "yes" } }
  ], { lat: 35, lon: 135 }, "京都駅");
  assert.equal(summary.roads, 1);
  assert.equal(summary.buildings, 1);
  assert.equal(summary.textMatches.length, 1);
  assert.equal(summary.textMatches[0].name, "京都駅");
});

check("Haversine distance gives zero for identical coordinates", () => {
  assert.equal(haversineDistanceKm(35.0, 139.0, 35.0, 139.0), 0);
});
check("Haversine distance is symmetric and positive", () => {
  const forward = haversineDistanceKm(35.0, 139.0, 48.8, 2.3);
  const backward = haversineDistanceKm(48.8, 2.3, 35.0, 139.0);
  assert.ok(forward > 9000);
  assert.ok(Math.abs(forward - backward) < 1e-8);
});
check("L2 normalization returns Float32Array", () => {
  const result = normalizeEmbedding([3, 4]);
  assert.ok(result instanceof Float32Array);
  assert.ok(Math.abs(Math.hypot(...result) - 1) < 1e-6);
});
check("L2 normalization handles negative values", () => {
  const result = normalizeEmbedding([-2, 2]);
  assert.ok(Math.abs(result[0] + Math.SQRT1_2) < 1e-6);
});
check("embedding extraction supports pooled [1, hidden] tensor", () => {
  const result = embeddingFromTensor({ data: new Float32Array([3, 4]), dims: [1, 2] });
  assert.equal(result.length, 2);
  assert.ok(Math.abs(result[1] - 0.8) < 1e-6);
});
check("embedding extraction uses CLS token for raw [1, tokens, hidden]", () => {
  const result = embeddingFromTensor({
    data: new Float32Array([1, 0, 0, 0, 9, 9, 9, 9, 8, 8, 8, 8]),
    dims: [1, 3, 4]
  });
  assert.equal(result.length, 4);
  assert.deepEqual(Array.from(result), [1, 0, 0, 0]);
});
check("cosine similarity of identical normalized vectors is one", () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-8);
});
check("cosine similarity of orthogonal vectors is zero", () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-8);
});
check("cosine similarity rejects mismatched dimensions", () => {
  assert.equal(cosineSimilarity([1, 0], [1]), -1);
});
check("zero vector is rejected", () => {
  assert.throws(() => normalizeEmbedding([0, 0]), /大きさが0/);
});
check("non-finite values are rejected", () => {
  assert.throws(() => normalizeEmbedding([1, Number.NaN]), /不正な数値/);
});
check("empty tensor is rejected", () => {
  assert.throws(() => embeddingFromTensor({ data: new Float32Array(0), dims: [1, 0] }), /返されません/);
});
await checkAsync("image feature extractor receives a Blob directly", async () => {
  const file = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  let received;
  await extractImageVector(async (input, options) => {
    received = input;
    assert.equal(options.pool, true);
    return { data: new Float32Array([1, 0]), dims: [1, 2] };
  }, file);
  assert.equal(received, file);
  assert.ok(received instanceof Blob);
});
await checkAsync("image feature extractor uses the supported pool option", async () => {
  let receivedOptions;
  const vector = await extractImageVector(async (_input, options) => {
    receivedOptions = options;
    return { data: new Float32Array([3, 4]), dims: [1, 2] };
  }, "synthetic-image");
  assert.equal(receivedOptions.pool, true);
  assert.equal(vector.length, 2);
  assert.ok(Math.abs(vector[0] - 0.6) < 1e-6);
});
await checkAsync("image feature extractor falls back to raw CLS tensor", async () => {
  let calls = 0;
  const vector = await extractImageVector(async () => {
    calls++;
    if (calls === 1) throw new Error("pool unsupported");
    return { data: new Float32Array([1, 0, 0, 0, 9, 9, 9, 9]), dims: [1, 2, 4] };
  }, "synthetic-image");
  assert.equal(calls, 2);
  assert.deepEqual(Array.from(vector), [1, 0, 0, 0]);
});

// Exercise the pure-JavaScript detector without a browser or a native OpenCV install.
const previousDocument = globalThis.document;
globalThis.document = {
  createElement(tag) {
    assert.equal(tag, "canvas");
    const canvas = { width: 0, height: 0 };
    canvas.getContext = () => ({
      drawImage() {},
      getImageData() {
        const width = canvas.width;
        const height = canvas.height;
        const data = new Uint8ClampedArray(width * height * 4);
        let seed = 123456789;
        for (let p = 0; p < width * height; p++) {
          seed = (1664525 * seed + 1013904223) >>> 0;
          const value = (seed >>> 24) & 255;
          const offset = p * 4;
          data[offset] = value;
          data[offset + 1] = value;
          data[offset + 2] = value;
          data[offset + 3] = 255;
        }
        return { data, width, height };
      }
    });
    return canvas;
  }
};

try {
  const previousSignalDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const canvas = { width: 0, height: 0 };
      canvas.getContext = () => ({
        drawImage() {},
        getImageData() {
          const data = new Uint8ClampedArray(96 * 96 * 4);
          for (let i = 0; i < 96 * 96; i++) {
            data[i * 4] = 255;
            data[i * 4 + 1] = 255;
            data[i * 4 + 2] = 255;
            data[i * 4 + 3] = 255;
          }
          return { data };
        }
      });
      return canvas;
    }
  };
  check("OCR image signal classifier skips a blank white image", () => {
    const signal = measureImageTextSignal({ width: 640, height: 480 });
    assert.equal(signal.usable, false);
    assert.equal(signal.reason, "ほぼ単色・低情報画像");
  });
  check("GeoCLIP location model refuses to guess on a blank white photo", () => {
    const signal = assessPhotoInformation({ width: 640, height: 480 });
    assert.equal(signal.usable, false);
    assert.equal(signal.reason, "ほぼ単色、ぼけ、または低情報画像");
  });
  globalThis.document = previousSignalDocument;

  const fakeCanvas = { width: 192, height: 192 };
  const result = makeFastBriefFallback(fakeCanvas, 200);
  check("FAST fallback reports an engine name", () => {
    assert.match(result.engine, /FAST-9 \+ oriented BRIEF-256/);
  });
  check("FAST fallback returns a bounded number of points", () => {
    assert.ok(result.keypoints >= 0 && result.keypoints <= 200);
  });
  check("BRIEF descriptor rows equal keypoint count", () => {
    assert.equal(result.descriptorRows, result.keypoints);
  });
  check("BRIEF descriptor width is 32 bytes", () => {
    assert.equal(result.descriptorColumns, 32);
  });
  check("BRIEF descriptor payload has exact byte count", () => {
    assert.equal(result.descriptors.length, result.keypoints * 32);
  });
  check("fallback is clearly labelled as fallback", () => {
    assert.equal(result.fallback, true);
  });
  check("small canvases safely return zero features", () => {
    const small = makeFastBriefFallback({ width: 8, height: 8 }, 10);
    assert.equal(small.keypoints, 0);
    assert.equal(small.descriptors.length, 0);
  });
  check("fallback dimensions are preserved for small input", () => {
    assert.equal(result.imageWidth, 192);
    assert.equal(result.imageHeight, 192);
  });
  check("descriptor output is compact typed byte storage", () => {
    assert.ok(result.descriptors instanceof Uint8Array);
  });
} finally {
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
}

check("StreetCLIP only accepts known Japanese prefecture labels and sorts scores", () => {
  const rows = normalizeStreetClipPredictions([
    { label: "Tokyo, Tokyo, Japan", score: 0.42 },
    { label: "unknown city", score: 0.99 },
    { label: "Nagano, Nagano, Japan", score: 0.61 },
    { label: "Tokyo, Tokyo, Japan", score: 0.31 }
  ], 3);
  assert.deepEqual(rows.map((row) => row.name), ["長野県", "東京都"]);
});
check("StreetCLIP rejects scores outside the valid range", () => {
  assert.deepEqual(normalizeStreetClipPredictions([
    { label: "Osaka, Osaka, Japan", score: 1.5 },
    { label: "Kyoto, Kyoto, Japan", score: Number.NaN }
  ]), []);
});
check("Japan prefecture lookup checks polygon bounds and ring", () => {
  const polygons = [{
    prefectureName: "長野県", prefectureId: 20,
    bounds: { minLon: 138, maxLon: 139, minLat: 35, maxLat: 36 },
    rings: [[[138,35],[139,35],[139,36],[138,36],[138,35]]]
  }];
  assert.deepEqual(findJapanPrefecture(35.5, 138.5, polygons), { name: "長野県", id: 20 });
  assert.equal(findJapanPrefecture(36.5, 138.5, polygons), null);
});
check("StreetCLIP prefecture coverage grid stays inside the selected polygon", () => {
  const polygons = [{
    prefectureName: "長野県", prefectureId: 20,
    bounds: { minLon: 138, maxLon: 139, minLat: 35, maxLat: 36 },
    rings: [[[138,35],[139,35],[139,36],[138,36],[138,35]]]
  }, {
    prefectureName: "山梨県", prefectureId: 19,
    bounds: { minLon: 138, maxLon: 139, minLat: 35, maxLat: 36 },
    rings: [[[138,35],[139,35],[139,36],[138,36],[138,35]]]
  }];
  const grid = createPrefectureCoverageGrid(["長野県"], polygons, { stepKm: 20, maxPointsPerPolygon: 100 });
  assert.ok(grid.length > 0);
  assert.ok(grid.every((point) => point.stage === "StreetCLIP地域再探索"));
  assert.ok(grid.every((point) => point.lat >= 35 && point.lat <= 36 && point.lon >= 138 && point.lon <= 139));
  assert.equal(createPrefectureCoverageGrid(["北海道"], polygons).length, 0);
});
await checkAsync("network helper retries HTTP 503 then succeeds", async () => {
  let calls = 0;
  const response = await fetchWithRetry("https://example.invalid/data", {}, {
    attempts: 3, timeoutMs: 5000, baseDelayMs: 0, maxDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      return calls === 1 ? new Response("busy", { status: 503 })
        : new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});
await checkAsync("network helper retries a dropped connection", async () => {
  let calls = 0;
  const response = await fetchWithRetry("https://example.invalid/data", {}, {
    attempts: 3, timeoutMs: 5000, baseDelayMs: 0, maxDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return new Response("ok", { status: 200 });
    }
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

await checkAsync("network helper retries an interrupted JSON response body", async () => {
  let calls = 0;
  const encoder = new TextEncoder();
  const value = await fetchJsonWithRetry("https://example.invalid/json", {}, {
    attempts: 3, timeoutMs: 5000, baseDelayMs: 0, maxDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('{"ok":'));
            controller.error(new TypeError("network connection interrupted"));
          }
        });
        return new Response(body, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });
  assert.deepEqual(value, { ok: true });
  assert.equal(calls, 2);
});
await checkAsync("network helper times out a stalled response body", async () => {
  const response = await fetchWithRetry("https://example.invalid/stalled", { method: "POST" }, {
    attempts: 1, timeoutMs: 1000, baseDelayMs: 0,
    fetchImpl: async () => new Response(new ReadableStream({
      pull() { return new Promise(() => {}); }
    }), { status: 200 })
  });
  await assert.rejects(() => response.text(), /Response body timed out/i);
});
await checkAsync("model operation retry restarts after a transient fetch failure", async () => {
  let calls = 0;
  const value = await retryOperation(async () => {
    calls++;
    if (calls === 1) throw new TypeError("Failed to fetch");
    return "model-ready";
  }, { attempts: 3, baseDelayMs: 0, maxDelayMs: 0 });
  assert.equal(value, "model-ready");
  assert.equal(calls, 2);
});

await checkAsync("network helper does not retry permanent HTTP 404", async () => {
  let calls = 0;
  const response = await fetchWithRetry("https://example.invalid/missing", {}, {
    attempts: 4, timeoutMs: 5000, baseDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      return new Response("missing", { status: 404 });
    }
  });
  assert.equal(response.status, 404);
  assert.equal(calls, 1);
});
console.log("NOVA GEO unit tests passed:", unitChecks.length, "checks.");
