import assert from "node:assert/strict";
import {
  REGIONAL_LIMITS,
  isValidJapanSeed,
  haversineMeters,
  normalizeRegionalSeeds,
  normalizeMunicipality,
  relationToAreaId,
  buildRegionalOverpassQuery,
  extractRoadIntersections,
  extractRegionalFeatures,
  extractVisualClues,
  summarizeRegionalReport,
  attachRegionalStreetEvidence,
  selectIntersectionReferenceTargets,
  searchMunicipalStreetImages
} from "../src/regional-engine.js";

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log("ok", checks, "-", name);
}

test("Japan coordinates are accepted", () => {
  assert.equal(isValidJapanSeed({ lat: 35.6812, lon: 139.7671 }), true);
});
test("coordinates outside the coarse Japan search rectangle are rejected", () => {
  assert.equal(isValidJapanSeed({ lat: 50, lon: 139 }), false);
  assert.equal(isValidJapanSeed({ lat: 35.68, lon: 121.4 }), false);
});
test("non-finite and missing coordinates are rejected", () => {
  assert.equal(isValidJapanSeed({ lat: NaN, lon: 139 }), false);
  assert.equal(isValidJapanSeed({}), false);
});
test("haversine distance is approximately correct for one degree latitude", () => {
  const distance = haversineMeters({ lat: 35, lon: 139 }, { lat: 36, lon: 139 });
  assert.ok(distance > 111000 && distance < 112500);
});
test("haversine returns infinity for invalid coordinates", () => {
  assert.equal(haversineMeters({ lat: 0, lon: 0 }, { lat: 35, lon: 139 }), Infinity);
});
test("seed normalization filters invalid coordinates", () => {
  const result = normalizeRegionalSeeds([
    { id: "valid", lat: 35.68, lon: 139.76 },
    { id: "invalid", lat: 50, lon: 139 }
  ]);
  assert.deepEqual(result.map((item) => item.id), ["valid"]);
});
test("seed normalization removes nearby duplicates", () => {
  const result = normalizeRegionalSeeds([
    { id: "a", lat: 35.6810, lon: 139.7670 },
    { id: "b", lat: 35.6811, lon: 139.7671 },
    { id: "c", lat: 35.71, lon: 139.80 }
  ], 3, 500);
  assert.deepEqual(result.map((item) => item.id), ["a", "c"]);
});
test("seed selection can retain five widely separated regional candidates", () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    id: "region-" + index, lat: 25 + index * 1.7, lon: 130 + index * 1.1
  }));
  const result = normalizeRegionalSeeds(items, 5, 5000);
  assert.equal(result.length, 5);
  assert.deepEqual(result.map((item) => item.id), ["region-0","region-1","region-2","region-3","region-4"]);
});
test("seed normalization obeys a hard candidate limit", () => {
  const items = Array.from({ length: 8 }, (_, index) => ({
    id: String(index), lat: 35 + index * 0.1, lon: 139
  }));
  assert.equal(normalizeRegionalSeeds(items, 2, 0).length, 2);
});
test("seed normalization bounds untrusted candidate labels", () => {
  const [seed] = normalizeRegionalSeeds([{
    id: "x".repeat(500), name: "n".repeat(500), region: "r".repeat(500), lat: 35, lon: 139
  }]);
  assert.equal(seed.id.length, 120);
  assert.equal(seed.name.length, 120);
  assert.equal(seed.region.length, 80);
});
test("municipality parser extracts prefecture and city", () => {
  const item = normalizeMunicipality({
    address: { state: "東京都", city: "港区" },
    osm_type: "relation", osm_id: 12345, category: "boundary", addresstype: "city"
  });
  assert.equal(item.prefecture, "東京都");
  assert.equal(item.municipality, "港区");
  assert.equal(item.relationId, 12345);
});
test("municipality parser can identify a ward or district", () => {
  const item = normalizeMunicipality({ address: { state: "東京都", city: "新宿区", suburb: "西新宿" } });
  assert.equal(item.municipality, "新宿区");
  assert.equal(item.ward, "西新宿");
  assert.equal(item.prefecture, "東京都");
});
test("untrusted non-boundary relation is not used as an administrative area", () => {
  const item = normalizeMunicipality({
    address: { state: "東京都", city: "港区" },
    osm_type: "relation", osm_id: 999, category: "route", addresstype: "road"
  });
  assert.equal(item.relationId, null);
});
test("valid OSM relation is converted to Overpass area id", () => {
  assert.equal(relationToAreaId(123), 3600000123);
});
test("invalid OSM relation identifiers are rejected", () => {
  assert.equal(relationToAreaId(0), null);
  assert.equal(relationToAreaId(-1), null);
  assert.equal(relationToAreaId(2_000_000_001), null);
});
test("administrative Overpass query is restricted to the expected area", () => {
  const query = buildRegionalOverpassQuery(
    { lat: 35.68, lon: 139.76 },
    { relationId: 123 }
  );
  assert.match(query, /area\(3600000123\)/);
  assert.match(query, /building/);
  assert.match(query, /highway/);
});
test("Overpass element limit is clamped", () => {
  const query = buildRegionalOverpassQuery(
    { lat: 35.68, lon: 139.76 },
    { relationId: 123, maxElements: 999999 }
  );
  assert.match(query, /out body center geom 5000;/);
});
test("fallback query uses a bounded search radius", () => {
  const query = buildRegionalOverpassQuery(
    { lat: 35.68, lon: 139.76 },
    { radiusMeters: 999999 }
  );
  assert.match(query, /around:5000,35\.680000,139\.760000/);
});
test("invalid seed coordinates cannot enter an Overpass query", () => {
  assert.throws(() => buildRegionalOverpassQuery({ lat: 70, lon: 139 }), /座標/);
});
test("three road ways sharing a node produce a junction candidate", () => {
  const elements = [
    { type: "way", id: 1, nodes: [10, 100], geometry: [{ lat: 35, lon: 139 }, { lat: 35.001, lon: 139 }], tags: { highway: "residential", name: "A通り" } },
    { type: "way", id: 2, nodes: [100, 20], geometry: [{ lat: 35.001, lon: 139 }, { lat: 35.002, lon: 139.001 }], tags: { highway: "tertiary", name: "B通り" } },
    { type: "way", id: 3, nodes: [100, 30], geometry: [{ lat: 35.001, lon: 139 }, { lat: 35.001, lon: 139.002 }], tags: { highway: "service" } }
  ];
  const result = extractRoadIntersections(elements);
  assert.equal(result.length, 1);
  assert.equal(result[0].roadCount, 3);
  assert.deepEqual(result[0].roadNames, ["A通り", "B通り"]);
});
test("two connected roads without crossing tags are not misclassified as a junction", () => {
  const elements = [
    { type: "way", id: 1, nodes: [1, 100], geometry: [{ lat: 35, lon: 139 }, { lat: 35.001, lon: 139 }], tags: { highway: "residential" } },
    { type: "way", id: 2, nodes: [100, 2], geometry: [{ lat: 35.001, lon: 139 }, { lat: 35.002, lon: 139 }], tags: { highway: "residential" } }
  ];
  assert.equal(extractRoadIntersections(elements).length, 0);
});
test("a four-way crossing represented by two through-ways is detected", () => {
  const elements = [
    { type: "way", id: 1, nodes: [1, 100, 2], geometry: [
      { lat: 35, lon: 139 }, { lat: 35.001, lon: 139 }, { lat: 35.002, lon: 139 }
    ], tags: { highway: "residential", name: "North-South" } },
    { type: "way", id: 2, nodes: [3, 100, 4], geometry: [
      { lat: 35.001, lon: 138.999 }, { lat: 35.001, lon: 139 }, { lat: 35.001, lon: 139.001 }
    ], tags: { highway: "tertiary", name: "East-West" } }
  ];
  const result = extractRoadIntersections(elements);
  assert.equal(result.length, 1);
  assert.equal(result[0].roadCount, 2);
  assert.equal(result[0].roadArms, 4);
});
test("three road ways terminating at a node have three incident arms", () => {
  const elements = [
    { type: "way", id: 1, nodes: [1, 100], geometry: [{ lat: 35, lon: 139 }, { lat: 35.001, lon: 139 }], tags: { highway: "residential" } },
    { type: "way", id: 2, nodes: [100, 2], geometry: [{ lat: 35.001, lon: 139 }, { lat: 35.002, lon: 139 }], tags: { highway: "residential" } },
    { type: "way", id: 3, nodes: [100, 3], geometry: [{ lat: 35.001, lon: 139 }, { lat: 35.001, lon: 139.002 }], tags: { highway: "service" } }
  ];
  assert.equal(extractRoadIntersections(elements)[0].roadArms, 3);
});
test("tagged traffic-signal nodes remain useful even with two attached roads", () => {
  const elements = [
    { type: "way", id: 1, nodes: [1, 100], geometry: [{ lat: 35, lon: 139 }, { lat: 35.001, lon: 139 }], tags: { highway: "residential" } },
    { type: "way", id: 2, nodes: [100, 2], geometry: [{ lat: 35.001, lon: 139 }, { lat: 35.002, lon: 139 }], tags: { highway: "residential" } },
    { type: "node", id: 100, lat: 35.001, lon: 139, tags: { highway: "traffic_signals" } }
  ];
  const result = extractRoadIntersections(elements);
  assert.equal(result.length, 1);
  assert.equal(result[0].trafficSignal, true);
});
test("intersection geometry without coordinates is safely omitted", () => {
  const elements = [
    { type: "way", id: 1, nodes: [1, 100], geometry: [], tags: { highway: "residential" } },
    { type: "way", id: 2, nodes: [100, 2], geometry: [], tags: { highway: "residential" } },
    { type: "way", id: 3, nodes: [100, 3], geometry: [], tags: { highway: "residential" } }
  ];
  assert.deepEqual(extractRoadIntersections(elements), []);
});
test("regional extraction deduplicates repeated OSM element IDs", () => {
  const result = extractRegionalFeatures([
    { type: "node", id: 1, lat: 35, lon: 139, tags: { amenity: "school", name: "学校" } },
    { type: "node", id: 1, lat: 35, lon: 139, tags: { amenity: "school", name: "学校" } }
  ]);
  assert.equal(result.counts.elements, 1);
  assert.equal(result.counts.pois, 1);
});
test("missing building heights are null, not zero", () => {
  const result = extractRegionalFeatures([
    { type: "way", id: 77, center: { lat: 35, lon: 139 }, tags: { building: "house" } }
  ]);
  assert.equal(result.buildings[0].height, null);
  assert.equal(result.buildings[0].levels, null);
});
test("intersection count reports all discovered candidates when display list is capped", () => {
  const elements = [];
  for (let index = 0; index < 501; index++) {
    const junction = 100000 + index;
    const lat = 35 + index * 0.0001;
    const lon = 139;
    for (let arm = 0; arm < 3; arm++) {
      const wayId = index * 3 + arm + 1;
      elements.push({
        type: "way",
        id: wayId,
        nodes: [wayId + 900000, junction],
        geometry: [{ lat: lat + 0.0002, lon: lon + arm * 0.0002 }, { lat, lon }],
        tags: { highway: "residential" }
      });
    }
  }
  const result = extractRegionalFeatures(elements);
  assert.equal(result.counts.intersections, 501);
  assert.equal(result.intersections.length, REGIONAL_LIMITS.maxIntersections);
  assert.equal(result.intersectionTruncated, true);
  assert.equal(result.truncated, true);
});
test("administrative query includes multipolygon building relations and ways", () => {
  const query = buildRegionalOverpassQuery({ lat: 35.68, lon: 139.76 }, { relationId: 123 });
  assert.match(query, /nwr\["building"\]/);
});

test("building type and colour aggregates include records beyond displayed detail cap", () => {
  const elements = Array.from({ length: 510 }, (_, index) => ({
    type: "way", id: index + 1, center: { lat: 35, lon: 139 },
    tags: { building: index % 2 ? "house" : "apartments", "building:colour": index % 2 ? "red" : "white" }
  }));
  const result = extractRegionalFeatures(elements);
  assert.equal(result.buildings.length, 500);
  assert.equal(result.counts.buildings, 510);
  assert.equal(result.buildingTypeCounts.house, 255);
  assert.equal(result.buildingTypeCounts.apartments, 255);
  assert.equal(result.buildingColourCounts.red, 255);
  assert.equal(result.buildingDetailsTruncated, true);
});
test("building and road feature counts are separated from public facilities", () => {
  const result = extractRegionalFeatures([
    { type: "way", id: 1, center: { lat: 35, lon: 139 }, nodes: [1, 2], geometry: [{ lat: 35, lon: 139 }, { lat: 35.1, lon: 139.1 }], tags: { highway: "residential" } },
    { type: "way", id: 2, center: { lat: 35, lon: 139 }, tags: { building: "school" } },
    { type: "node", id: 3, lat: 35, lon: 139, tags: { amenity: "school" } }
  ]);
  assert.equal(result.counts.roads, 1);
  assert.equal(result.counts.buildings, 1);
  assert.equal(result.counts.pois, 1);
});
test("visual clue extraction detects a red region without claiming it is a house", () => {
  const pixels = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 220; pixels[i + 1] = 220; pixels[i + 2] = 220; pixels[i + 3] = 255;
  }
  for (let y = 10; y < 25; y++) for (let x = 10; x < 25; x++) {
    const i = (y * 64 + x) * 4;
    pixels[i] = 220; pixels[i + 1] = 20; pixels[i + 2] = 20;
  }
  const canvas = { width: 64, height: 64, getContext: () => ({ getImageData: () => ({ data: pixels }) }) };
  const result = extractVisualClues(canvas);
  assert.ok(result.redRatio > 0);
  assert.ok(result.redRegions.length > 0);
  assert.match(result.note, /建物と断定する物体認識ではありません/);
});
test("visual clue sampling preserves wide-image aspect ratio", () => {
  const previous = globalThis.OffscreenCanvas;
  let dimensions = null;
  class MockOffscreenCanvas {
    constructor(width, height) { this.width = width; this.height = height; dimensions = { width, height }; }
    getContext() {
      return {
        drawImage() {},
        getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) })
      };
    }
  }
  globalThis.OffscreenCanvas = MockOffscreenCanvas;
  try {
    extractVisualClues({ width: 200, height: 100 });
    assert.deepEqual(dimensions, { width: 64, height: 32 });
  } finally {
    if (previous === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = previous;
  }
});
test("visual clue extraction handles missing canvas safely", () => {
  const result = extractVisualClues(null);
  assert.equal(result.usable, false);
  assert.equal(result.redRegions.length, 0);
});
test("report summary aggregates regional counts", () => {
  const summary = summarizeRegionalReport([
    { features: { counts: { roads: 3, buildings: 4, intersections: 2, pois: 5 }, truncated: false } },
    { features: { counts: { roads: 7, buildings: 8, intersections: 6, pois: 9 }, truncated: true } }
  ]);
  assert.deepEqual(summary, {
    municipalities: 2, roads: 10, buildings: 12, intersections: 8, pois: 14, truncated: true
  });
});
test("intersection reference targets are selected with priority for mapped traffic features", () => {
  const regions = [{
    features: { intersections: [
      { id: "plain", lat: 35.6800, lon: 139.7600, roadCount: 3 },
      { id: "signal", lat: 35.6810, lon: 139.7610, roadCount: 3, trafficSignal: true },
      { id: "far", lat: 35.7200, lon: 139.8000, roadCount: 4, crossing: true }
    ] }
  }];
  const targets = selectIntersectionReferenceTargets(regions, 5, 180);
  assert.equal(targets.length, 2);
  assert.equal(targets[0].id, "signal");
  assert.equal(targets[1].id, "far");
});
test("intersection target sampling spreads photo searches across the municipality", () => {
  const intersections = [
    { id: "central-signal", lat: 35.6800, lon: 139.7600, roadArms: 4, trafficSignal: true },
    { id: "central-nearby", lat: 35.6805, lon: 139.7605, roadArms: 4, trafficSignal: true },
    { id: "north-area", lat: 35.7200, lon: 139.7600, roadArms: 3 },
    { id: "south-area", lat: 35.6400, lon: 139.7600, roadArms: 3 }
  ];
  const targets = selectIntersectionReferenceTargets([{ features: { intersections } }], 3, 500);
  assert.equal(targets[0].id, "central-signal");
  assert.ok(targets.some((item) => item.id === "north-area"));
  assert.ok(targets.some((item) => item.id === "south-area"));
});
test("intersection reference target search enforces its maximum request budget", () => {
  const intersections = Array.from({ length: 60 }, (_, index) => ({
    id: "j" + index, lat: 30 + index * 0.01, lon: 130, roadCount: 3
  }));
  const targets = selectIntersectionReferenceTargets([{ features: { intersections } }], 100, 0);
  assert.equal(targets.length, 40);
});
test("municipal photo search exits without a canvas or intersections", async () => {
  assert.deepEqual(await searchMunicipalStreetImages(null, { regions: [] }), []);
  assert.deepEqual(await searchMunicipalStreetImages(
    { width: 1, height: 1 }, { regions: [{ features: { intersections: [] } }] }
  ), []);
});
test("regional report keeps complete and incomplete map coverage distinct", () => {
  const summary = summarizeRegionalReport([
    { features: { counts: { roads: 1, buildings: 2, intersections: 3, pois: 4 }, truncated: true } }
  ]);
  assert.equal(summary.truncated, true);
  assert.equal(summary.municipalities, 1);
});

test("KartaView latitude/longitude fields are linked to their nearest intersection", () => {
  const report = {
    regions: [{
      features: {
        intersections: [{ id: "j1", lat: 35.6812, lon: 139.7671, streetReferences: [] }]
      }
    }],
    summary: {}
  };
  attachRegionalStreetEvidence(report, [{
    id: "photo-1", latitude: 35.6813, longitude: 139.7672,
    pageUrl: "https://example.org/photo/1", visualMatches: 8
  }]);
  assert.equal(report.streetReferences.length, 1);
  assert.equal(report.streetReferences[0].intersectionId, "j1");
  assert.ok(report.streetReferences[0].distanceMeters < 100);
});
test("street evidence helper tolerates a missing summary object", () => {
  const report = { regions: [{ features: { intersections: [] } }] };
  assert.doesNotThrow(() => attachRegionalStreetEvidence(report, []));
  assert.equal(report.summary.streetReferences, 0);
});
test("duplicate street-photo IDs are not attached more than once", () => {
  const report = {
    regions: [{ features: { intersections: [{ id: "j1", lat: 35.6812, lon: 139.7671 }] } }]
  };
  const photos = [
    { id: "same", latitude: 35.6813, longitude: 139.7672 },
    { id: "same", latitude: 35.6813, longitude: 139.7672 }
  ];
  attachRegionalStreetEvidence(report, photos);
  assert.equal(report.streetReferences.length, 1);
});
test("only independent image similarity plus local geometric agreement becomes a strong match", () => {
  const report = {
    regions: [{
      displayName: "東京都港区",
      features: { intersections: [{ id: "j-strong", lat: 35.6812, lon: 139.7671 }] }
    }],
    summary: {}
  };
  attachRegionalStreetEvidence(report, [{
    id: "strong-photo", latitude: 35.6813, longitude: 139.7672,
    pageUrl: "https://example.org/strong",
    geoclipImageSimilarity: 0.90,
    dinoImageSimilarity: 0.83,
    dinoPatch: { inliers: 15, coverage: 0.35, geometricConsistency: 0.70 },
    visualMatches: 7,
    visualGeometricConsistency: 0.62
  }]);
  assert.equal(report.strongReferenceMatches.length, 1);
  assert.equal(report.strongReferenceMatches[0].regionName, "東京都港区");
  assert.equal(report.summary.strongReferenceMatches, 1);
  assert.ok(Number.isFinite(report.strongReferenceMatches[0].photoLat));
});
test("strong public photo evidence retains source and mapped intersection coordinates", () => {
  const report = {
    regions: [{
      displayName: "東京都",
      features: { intersections: [{ id: "j-coords", lat: 35.6812, lon: 139.7671 }] }
    }],
    summary: {}
  };
  attachRegionalStreetEvidence(report, [{
    id: "p-coords", latitude: 35.6813, longitude: 139.7672,
    geoclipImageSimilarity: 0.9, visualMatches: 5, visualGeometricConsistency: 0.6
  }]);
  const hit = report.strongReferenceMatches[0];
  assert.equal(hit.photoLat, 35.6813);
  assert.equal(hit.intersectionLat, 35.6812);
  assert.equal(hit.intersectionLon, 139.7671);
});
test("semantic image similarity without local geometry is not a strong match", () => {
  const report = {
    regions: [{ features: { intersections: [{ id: "j-weak", lat: 35.6812, lon: 139.7671 }] } }],
    summary: {}
  };
  attachRegionalStreetEvidence(report, [{
    id: "weak-photo", latitude: 35.6813, longitude: 139.7672,
    geoclipImageSimilarity: 0.95,
    dinoImageSimilarity: 0.90,
    dinoPatch: { inliers: 2, coverage: 0.02, geometricConsistency: 0.10 },
    visualMatches: 1,
    visualGeometricConsistency: 0.10
  }]);
  assert.equal(report.strongReferenceMatches.length, 0);
});
test("KartaView photos outside Japan are ignored", () => {
  const report = { regions: [{ features: { intersections: [{ id: "j", lat: 35.68, lon: 139.76 }] } }], summary: {} };
  attachRegionalStreetEvidence(report, [{ id: "x", latitude: 48, longitude: 2 }]);
  assert.equal(report.streetReferences.length, 0);
});
test("KartaView photo far from an intersection is not attached", () => {
  const report = { regions: [{ features: { intersections: [{ id: "j", lat: 35.68, lon: 139.76 }] } }], summary: {} };
  attachRegionalStreetEvidence(report, [{ id: "x", latitude: 35.70, longitude: 139.80 }], 50);
  assert.equal(report.streetReferences.length, 0);
});
test("regional engine hard limits remain conservative", () => {
  assert.equal(REGIONAL_LIMITS.maxSeeds, 3);
  assert.ok(REGIONAL_LIMITS.maxElements <= 5000);
  assert.ok(REGIONAL_LIMITS.maxIntersections <= 500);
});

console.log("\nRegional engine regression tests passed:", checks);
