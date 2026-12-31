import assert from "node:assert/strict";
import { sampleSpatiallyDistributedCoordinates } from "../src/landmark-engine.js?v=0.22.0";

function makeGrid() {
  const points = [];
  for (let row = 0; row < 30; row++) {
    for (let column = 0; column < 30; column++) {
      points.push({
        lat: 25 + row * 0.22 + (column % 3) * 0.001,
        lon: 128 + column * 0.42 + (row % 3) * 0.001,
        id: row + ":" + column
      });
    }
  }
  return points;
}

const source = makeGrid();
const sampled = sampleSpatiallyDistributedCoordinates(source, 120);
assert.equal(sampled.length, 120, "fast mode respects its maximum search budget");
assert.equal(new Set(sampled.map((item) => item.id)).size, sampled.length,
  "sampling never duplicates a coordinate");
assert.deepEqual(
  sampled.map((item) => item.id),
  sampleSpatiallyDistributedCoordinates(source, 120).map((item) => item.id),
  "sampling order is deterministic for stable inputs"
);
const occupiedCells = new Set(sampled.map((item) =>
  Math.floor(item.lat * 2) + ":" + Math.floor(item.lon * 2)
));
assert.ok(occupiedCells.size >= 60,
  "sampled points retain broad geographic coverage instead of clustering at the top of the input");
assert.deepEqual(sampleSpatiallyDistributedCoordinates([], 10), []);
assert.equal(sampleSpatiallyDistributedCoordinates(source, 0).length, source.length,
  "zero falls back to the safe default sampling limit");
console.log("Fast prediction spatial-sampling tests passed.");
