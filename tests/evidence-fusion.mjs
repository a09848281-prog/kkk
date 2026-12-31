import assert from "node:assert/strict";
import { attachRegionalStreetEvidence } from "../src/regional-engine.js?v=0.21.0";
import { fuseLocationEvidence, selectSingleFinalLocation } from "../src/osint-engine.js?v=0.21.0";

const report = {
  regions: [{
    displayName: "東京都 千代田区",
    seedCoordinates: [{ id: "geo-a", lat: 35.6814, lon: 139.7671 }],
    features: {
      intersections: [{ id: "node-1", lat: 35.6815, lon: 139.7672 }]
    }
  }]
};

const linked = attachRegionalStreetEvidence(report, [{
  id: "karta-1",
  pageUrl: "https://kartaview.org/details/123",
  imageUrl: "https://images.example.org/karta-1.jpg",
  thumbUrl: "https://images.example.org/karta-1-thumb.jpg",
  latitude: 35.6816,
  longitude: 139.7673,
  geoclipImageSimilarity: 0.91,
  visualSimilarity: 0.86,
  visualMatches: 12,
  visualGeometricConsistency: 0.8
}]);

assert.equal(linked.strongReferenceMatches.length, 1);
assert.equal(linked.strongReferenceMatches[0].candidateId, "geo-a");
assert.equal(linked.strongReferenceMatches[0].strongVisualMatch, true);

const candidates = [
  { id: "geo-a", name: "Candidate A", lat: 35.6814, lon: 139.7671, geoRank: 8 },
  { id: "geo-b", name: "Candidate B", lat: 35.6895, lon: 139.6917, geoRank: 1 }
];
const withoutReferences = fuseLocationEvidence(candidates, {});
assert.equal(withoutReferences[0].id, "geo-b");
assert.match(withoutReferences[0].evidenceStrength, /未検証/);

const withReferences = fuseLocationEvidence(candidates, {}, linked);
assert.equal(withReferences[0].id, "karta-reference-karta-1");
assert.equal(withReferences[0].referenceGps, true);
assert.equal(withReferences[0].lat, 35.6816);
assert.equal(withReferences[0].lon, 139.7673);
assert.equal(withReferences[0].referencePageUrl, "https://kartaview.org/details/123");
assert.match(withReferences[0].evidenceStrength, /強い視覚・幾何照合/);
assert.match(withReferences[0].evidenceStrength, /GPSは参照写真の地点/);
const linkedGeo = withReferences.find((item) => item.id === "geo-a");
assert.equal(linkedGeo.evidence.regionalVisualMatches, 1);
assert.match(linkedGeo.evidenceStrength, /公開道路写真/);
assert.equal(withReferences.some((item) => item.id === "geo-b"), true);

const weakReport = {
  strongReferenceMatches: [{
    id: "weak-karta",
    photoLat: 35.6816,
    photoLon: 139.7673,
    candidateId: "geo-a",
    strongVisualMatch: false
  }]
};
assert.equal(fuseLocationEvidence(candidates, {}, weakReport)
  .some((item) => item.referenceGps), false,
  "weak matches must never become GPS reference candidates");

const invalidGpsReport = {
  strongReferenceMatches: [{
    id: "invalid-gps",
    photoLat: 0,
    photoLon: 0,
    candidateId: "geo-a",
    strongVisualMatch: true
  }]
};
assert.equal(fuseLocationEvidence(candidates, {}, invalidGpsReport)
  .some((item) => item.referenceGps), false,
  "invalid or out-of-Japan coordinates must be discarded");


const strongLandmark = {
  bestJapanLandmark: {
    id: "tokyo-tower",
    name: "東京タワー",
    region: "東京都",
    query: "Tokyo Tower Tokyo Japan",
    aliases: ["Tokyo Tower", "日本電波塔"],
    lat: 35.6586,
    lon: 139.7454,
    confidenceLevel: "strong",
    winsOverall: true,
    modelAgreement: true,
    crossPromptAgreement: true,
    viewSupportRatio: 1,
    sourceUrl: "https://www.tokyotower.co.jp/"
  }
};
const nearTowerCandidate = {
  id: "geo-tower-near",
  name: "日本国内候補",
  municipality: "東京都港区",
  lat: 35.6592,
  lon: 139.7460,
  geoRank: 8
};
const farCandidate = {
  id: "geo-far",
  name: "日本国内候補",
  lat: 35.7000,
  lon: 139.9000,
  geoRank: 1
};
const landmarkFused = fuseLocationEvidence(
  [farCandidate, nearTowerCandidate],
  {},
  null,
  strongLandmark
);
assert.equal(landmarkFused[0].id, "geo-tower-near",
  "a strong dual-model landmark match should reinforce nearby GeoCLIP coordinates");
assert.ok(landmarkFused[0].evidence.landmarkRecognitionPoints > 0);
assert.equal(landmarkFused.find((item) => item.id === "geo-far").evidence.landmarkRecognitionPoints, 0);

const finalResult = selectSingleFinalLocation(
  [farCandidate, nearTowerCandidate],
  {},
  null,
  strongLandmark
);
assert.equal(finalResult.isFinalResult, true);
assert.equal(finalResult.finalRank, 1);
assert.equal(finalResult.id, "geo-tower-near");
assert.equal(finalResult.landmarkAnchor, undefined);
assert.equal(finalResult.confidenceLevel, "中");
assert.equal(finalResult.evidenceSummary.landmark.startsWith("東京タワー"), true);
assert.equal(Array.isArray(finalResult), false,
  "the integrated result must be one object, not a candidate array");

const weakLandmark = {
  bestJapanLandmark: {
    id: "tokyo-tower",
    name: "東京タワー",
    lat: 35.6586,
    lon: 139.7454,
    confidenceLevel: "weak",
    winsOverall: false,
    modelAgreement: false
  }
};
const weakFinal = selectSingleFinalLocation([farCandidate, nearTowerCandidate], {}, null, weakLandmark);
assert.equal(weakFinal.unresolved, true,
  "weak or disagreeing landmark models plus a GeoCLIP-only ranking must not fabricate a location");
assert.equal(weakFinal.lat, null);
assert.equal(weakFinal.lon, null);
assert.equal(weakFinal.finalRank, 1);
const geoOnlyFinal = selectSingleFinalLocation([farCandidate, nearTowerCandidate], {});
assert.equal(geoOnlyFinal.unresolved, true,
  "a GeoCLIP-only top rank must be withheld instead of displayed as a location");
assert.equal(geoOnlyFinal.id, "unresolved");


const exifFinal = selectSingleFinalLocation(
  [farCandidate, nearTowerCandidate],
  { exif: { gpsPresent: true, latitude: 35.6586, longitude: 139.7454, altitude: 14.2 } },
  null,
  strongLandmark
);
assert.equal(exifFinal.id, "photo-exif-gps");
assert.equal(exifFinal.exifGps, true);
assert.equal(exifFinal.confidenceLevel, "高");
assert.equal(exifFinal.confidenceLabel, "高 — 写真ファイルに日本国内のEXIF GPS記録あり");
assert.equal(exifFinal.evidenceSummary.exifGpsPresent, true);
assert.match(exifFinal.locationNote, /編集・転載/);

const invalidExifFinal = selectSingleFinalLocation(
  [farCandidate, nearTowerCandidate],
  { exif: { gpsPresent: true, latitude: 0, longitude: 0 } },
  null,
  weakLandmark
);
assert.notEqual(invalidExifFinal.id, "photo-exif-gps",
  "coordinates outside Japan must not override the Japan-only result");

const commonsMatch = {
  id: "commons-tokyo-tower-1",
  title: "Tokyo Tower from public street.jpg",
  query: "Tokyo Tower Tokyo Japan",
  pageUrl: "https://commons.wikimedia.org/wiki/File:Tokyo_Tower_from_public_street.jpg",
  thumbUrl: "https://upload.wikimedia.org/wikipedia/commons/example.jpg",
  license: "CC BY-SA 4.0",
  latitude: 35.6586,
  longitude: 139.7454,
  visualMatches: 12,
  visualGeometricConsistency: 0.82,
  dinoImageSimilarity: 0.88,
  dinoPatch: { inliers: 14, coverage: 0.38, geometricConsistency: 0.81 }
};
const commonsFinal = selectSingleFinalLocation(
  [farCandidate],
  { commons: [commonsMatch] },
  null,
  strongLandmark
);
assert.equal(commonsFinal.referenceSource, "Wikimedia Commons");
assert.equal(commonsFinal.referenceGps, true);
assert.equal(commonsFinal.id, "commons-reference-commons-tokyo-tower-1");
assert.equal(commonsFinal.confidenceLevel, "中");
assert.match(commonsFinal.locationNote, /Wikimedia Commons公開参照画像/);

const weakCommonsMatch = {
  ...commonsMatch,
  id: "commons-weak",
  visualMatches: 1,
  visualGeometricConsistency: 0.1,
  dinoImageSimilarity: 0.91,
  dinoPatch: { inliers: 2, coverage: 0.04, geometricConsistency: 0.1 }
};
assert.equal(fuseLocationEvidence(
  [farCandidate], { commons: [weakCommonsMatch] }, null, strongLandmark
).some((item) => item.referenceSource === "Wikimedia Commons"), false,
"semantic similarity alone must not create a GPS result");

const foreignCommonsMatch = {
  ...commonsMatch,
  id: "commons-foreign",
  latitude: 48.8584,
  longitude: 2.2945
};
assert.equal(fuseLocationEvidence(
  [farCandidate], { commons: [foreignCommonsMatch] }, null, strongLandmark
).some((item) => item.referenceSource === "Wikimedia Commons"), false,
"foreign GPS metadata must not enter the Japan-only result");
console.log("Evidence fusion regression tests passed (one final result + landmark/EXIF/Commons GPS fusion).");
