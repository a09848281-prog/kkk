import assert from "node:assert/strict";
import { attachRegionalStreetEvidence } from "../src/regional-engine.js?v=0.18.0";
import { fuseLocationEvidence } from "../src/osint-engine.js?v=0.18.0";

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
assert.match(withReferences[0].evidenceStrength, /参照写真のGPS地点/);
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

console.log("Evidence fusion regression tests passed (GPS photo candidates + candidate association + unverified labeling).");
