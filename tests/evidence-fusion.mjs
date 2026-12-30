import assert from "node:assert/strict";
import { attachRegionalStreetEvidence } from "../src/regional-engine.js?v=0.17.0";
import { fuseLocationEvidence } from "../src/osint-engine.js?v=0.17.0";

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
assert.equal(withReferences[0].id, "geo-a");
assert.equal(withReferences[0].evidence.regionalVisualMatches, 1);
assert.match(withReferences[0].evidenceStrength, /公開道路写真/);

console.log("Evidence fusion regression tests passed (candidate association + reranking + unverified labeling).");
