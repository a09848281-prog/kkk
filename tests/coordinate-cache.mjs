import assert from "node:assert/strict";
import { coordinateEmbeddingKey } from "../src/landmark-engine.js?v=0.19.0";

const a = coordinateEmbeddingKey({ lat: 35.681411, lon: 139.767121 });
const b = coordinateEmbeddingKey({ lat: 35.681412, lon: 139.767122 });
const c = coordinateEmbeddingKey({ lat: 35.68151, lon: 139.767125 });

assert.equal(a, b, "coordinates within the stored 5-decimal precision reuse the same location vector");
assert.notEqual(a, c, "distinct 5-decimal coordinates must not collide");
assert.match(a, /^geoclip-large-patch14-v1:/, "cache keys are namespaced to the exact model version");

console.log("Coordinate embedding cache key regression tests passed.");
