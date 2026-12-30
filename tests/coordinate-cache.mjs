import assert from "node:assert/strict";
import { coordinateEmbeddingKey } from "../src/landmark-engine.js?v=0.17.0";

const a = coordinateEmbeddingKey({ lat: 35.681415, lon: 139.767125 });
const b = coordinateEmbeddingKey({ lat: 35.681416, lon: 139.767126 });
const c = coordinateEmbeddingKey({ lat: 35.68151, lon: 139.767125 });

assert.equal(a, b, "coordinates within the stored 5-decimal precision reuse the same location vector");
assert.notEqual(a, c, "distinct 5-decimal coordinates must not collide");
assert.match(a, /^geoclip-large-patch14-v1:/, "cache keys are namespaced to the exact model version");

console.log("Coordinate embedding cache key regression tests passed.");
