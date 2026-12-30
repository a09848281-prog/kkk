import assert from "node:assert/strict";
import { createPrefectureCoverageGrid } from "../src/landmark-engine.js?v=0.17.0";

const polygon = {
  prefectureName: "テスト県",
  bounds: { minLat: 35.0, maxLat: 35.3, minLon: 139.0, maxLon: 139.3 },
  rings: [[
    [139.0, 35.0],
    [139.3, 35.0],
    [139.3, 35.3],
    [139.0, 35.3],
    [139.0, 35.0]
  ]]
};
const grid = createPrefectureCoverageGrid(["テスト県"], [polygon], {
  stepKm: 8,
  maxPointsPerPolygon: 900,
  stage: "全国格子再探索"
});
assert.ok(grid.length > 0, "a nationwide grid should cover a valid prefecture polygon");
assert.ok(grid.every((point) => point.stage === "全国格子再探索"));
assert.ok(grid.every((point) => point.lat >= 35 && point.lat <= 35.3
  && point.lon >= 139 && point.lon <= 139.3));
assert.equal(createPrefectureCoverageGrid(["存在しない県"], [polygon]).length, 0);
console.log("Nationwide grid regression tests passed.");
