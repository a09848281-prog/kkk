import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPrefectureCoverageGrid } from "../src/landmark-engine.js?v=0.22.0";

const geojson = JSON.parse(await readFile(new URL("../data/japan-land.json", import.meta.url), "utf8"));
assert.equal(geojson.type, "FeatureCollection");
assert.equal(geojson.features.length, 47, "Japan dataset must include all 47 prefectures");

const polygons = [];
for (const feature of geojson.features) {
  const geometry = feature.geometry;
  const parts = geometry?.type === "Polygon" ? [geometry.coordinates]
    : geometry?.type === "MultiPolygon" ? geometry.coordinates : [];
  for (const rings of parts) {
    const ring = rings?.[0];
    if (!Array.isArray(ring) || ring.length < 4) continue;
    const longitudes = ring.map((point) => Number(point[0]));
    const latitudes = ring.map((point) => Number(point[1]));
    polygons.push({
      prefectureName: feature.properties?.name || "",
      rings,
      bounds: {
        minLon: Math.min(...longitudes),
        maxLon: Math.max(...longitudes),
        minLat: Math.min(...latitudes),
        maxLat: Math.max(...latitudes)
      }
    });
  }
}
const prefectures = [...new Set(polygons.map((polygon) => polygon.prefectureName))];
assert.equal(prefectures.length, 47, "all prefectures must be represented in the polygon parts");
const fullGrid = createPrefectureCoverageGrid(prefectures, polygons, {
  stepKm: 8,
  maxPointsPerPolygon: 900,
  stage: "全国格子再探索"
});
assert.ok(fullGrid.length > 3000, "national 8 km grid must contain more than 3,000 points");
assert.ok(fullGrid.length < 15000, "national grid must remain bounded for client-side inference");
assert.ok(fullGrid.every((point) => point.stage === "全国格子再探索"));
assert.ok(fullGrid.some((point) => point.lat > 43), "northern Japan must be covered");
assert.ok(fullGrid.some((point) => point.lat < 27), "southern Japan must be covered");
console.log("Nationwide grid regression tests passed for all 47 prefectures:", fullGrid.length, "coordinates.");
