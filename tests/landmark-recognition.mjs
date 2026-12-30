import assert from "node:assert/strict";
import {
  LANDMARK_RECOGNITION_VERSION,
  LANDMARK_PROMPT_MODES,
  buildLandmarkCandidates,
  combineLandmarkPromptResults,
  recognizePublicLandmarks
} from "../src/landmark-recognition.js";

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log("ok", checks, "-", name);
}
async function testAsync(name, fn) {
  await fn();
  checks++;
  console.log("ok", checks, "-", name);
}

const tokyoTower = {
  id: "tokyo-tower",
  name: "東京タワー",
  query: "Tokyo Tower Tokyo Japan",
  visualPrompt: "the Tokyo Tower, a red-orange and white steel lattice tower with a broad four-legged base and antenna",
  region: "東京都・日本",
  lat: 35.6586,
  lon: 139.7454,
  aliases: ["Tokyo Tower", "東京タワー"]
};
const skytree = {
  id: "tokyo-skytree",
  name: "東京スカイツリー",
  visualPrompt: "Tokyo Skytree, an extremely tall pale blue lattice tower with two rounded observation decks",
  region: "東京都・日本",
  lat: 35.7101,
  lon: 139.8107
};
const eiffel = {
  id: "eiffel",
  name: "エッフェル塔",
  query: "Eiffel Tower Paris France",
  region: "パリ・フランス",
  lat: 48.8584,
  lon: 2.2945
};

test("recognition version and prompt modes cover photography and illustration", () => {
  assert.equal(LANDMARK_RECOGNITION_VERSION, "0.17.0");
  assert.deepEqual(LANDMARK_PROMPT_MODES.map((mode) => mode.id), ["photograph", "illustration"]);
  assert.ok(LANDMARK_PROMPT_MODES.every((mode) => mode.template.includes("{}")));
});

test("candidate builder preserves Japanese visual description and aliases", () => {
  const candidates = buildLandmarkCandidates([tokyoTower]);
  const item = candidates.find((candidate) => candidate.id === "tokyo-tower");
  assert.ok(item);
  assert.match(item.label, /red-orange and white steel lattice tower/);
  assert.deepEqual(item.aliases, ["Tokyo Tower", "東京タワー"]);
  assert.equal(item.inJapan, true);
});

test("catalog candidates include worldwide landmarks as comparison distractors", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, eiffel]);
  assert.equal(candidates.find((item) => item.id === "tokyo-tower").inJapan, true);
  assert.equal(candidates.find((item) => item.id === "eiffel").inJapan, false);
  assert.ok(candidates.some((item) => item.id === "__generic-tower" && item.isNegative));
});

test("invalid, duplicated and malformed catalog entries are ignored", () => {
  const candidates = buildLandmarkCandidates([
    tokyoTower,
    tokyoTower,
    { id: "missing-coordinates", name: "No GPS", visualPrompt: "no coordinates" },
    { id: "", name: "bad", lat: 35, lon: 139 }
  ]);
  assert.equal(candidates.filter((item) => item.id === "tokyo-tower").length, 1);
  assert.ok(!candidates.some((item) => item.id === "missing-coordinates"));
});

test("CLIP result fusion picks an illustration winner with prompt-specific scores", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, skytree, eiffel]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const skyLabel = candidates.find((item) => item.id === "tokyo-skytree").label;
  const eiffelLabel = candidates.find((item) => item.id === "eiffel").label;
  const photo = [
    { label: skyLabel, score: 0.31 },
    { label: towerLabel, score: 0.20 },
    { label: eiffelLabel, score: 0.02 }
  ];
  const drawing = [
    { label: towerLabel, score: 0.78 },
    { label: skyLabel, score: 0.06 },
    { label: eiffelLabel, score: 0.01 }
  ];
  const report = combineLandmarkPromptResults(candidates, photo, drawing);
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.bestJapanLandmark.winningStyle, "illustration");
  assert.equal(report.bestJapanLandmark.illustrationScore, 0.78);
  assert.equal(report.bestJapanLandmark.photographScore, 0.20);
  assert.equal(report.bestJapanLandmark.crossPromptAgreement, true);
  assert.ok(report.bestJapanLandmark.lat > 35.65 && report.bestJapanLandmark.lon < 139.75);
});

test("foreign landmark wins remain visible as distractors but are not returned as Japan locations", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, eiffel]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const eiffelLabel = candidates.find((item) => item.id === "eiffel").label;
  const report = combineLandmarkPromptResults(
    candidates,
    [{ label: eiffelLabel, score: 0.82 }, { label: towerLabel, score: 0.12 }],
    [{ label: eiffelLabel, score: 0.76 }, { label: towerLabel, score: 0.10 }]
  );
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.topOutsideOrGeneric[0].id, "eiffel");
  assert.ok(report.topJapanLandmarks.every((item) => item.inJapan));
});

test("a stronger generic or foreign class marks the Japanese landmark as ambiguous", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, eiffel]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const eiffelLabel = candidates.find((item) => item.id === "eiffel").label;
  const report = combineLandmarkPromptResults(
    candidates,
    [{ label: eiffelLabel, score: 0.85 }, { label: towerLabel, score: 0.64 }],
    [{ label: eiffelLabel, score: 0.78 }, { label: towerLabel, score: 0.60 }]
  );
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.bestJapanLandmark.winsOverall, false);
  assert.equal(report.bestJapanLandmark.requiresReview, true);
  assert.equal(report.overallTop.id, "eiffel");
});
test("generic negative classes can outrank a weak landmark without becoming a location result", () => {
  const candidates = buildLandmarkCandidates([tokyoTower]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const genericLabel = candidates.find((item) => item.id === "__generic-tower").label;
  const report = combineLandmarkPromptResults(
    candidates,
    [{ label: genericLabel, score: 0.66 }, { label: towerLabel, score: 0.08 }],
    [{ label: genericLabel, score: 0.62 }, { label: towerLabel, score: 0.06 }]
  );
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.topOutsideOrGeneric[0].id, "__generic-tower");
  assert.equal(report.topOutsideOrGeneric[0].isNegative, true);
});

test("invalid classifier rows are discarded and the highest score is ranked first", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, skytree]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const skyLabel = candidates.find((item) => item.id === "tokyo-skytree").label;
  const report = combineLandmarkPromptResults(
    candidates,
    [
      { label: towerLabel, score: NaN },
      { label: skyLabel, score: 0.1 },
      { label: towerLabel, score: 0.7 },
      { label: "unknown label", score: 1.4 }
    ],
    [{ label: towerLabel, score: 0.6 }, { label: skyLabel, score: 0.2 }]
  );
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.bestJapanLandmark.photographScore, 0.7);
});

await testAsync("recognizePublicLandmarks calls the classifier with both photo and illustration templates", async () => {
  const candidates = buildLandmarkCandidates([tokyoTower, skytree, eiffel]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const skyLabel = candidates.find((item) => item.id === "tokyo-skytree").label;
  const calls = [];
  const classifier = async (image, labels, options) => {
    calls.push({ image, labels, options });
    return labels.map((label) => ({
      label,
      score: label === towerLabel
        ? (options.hypothesis_template.includes("illustration") ? 0.72 : 0.22)
        : label === skyLabel ? 0.08 : 0.001
    }));
  };
  const image = { width: 120, height: 240 };
  const report = await recognizePublicLandmarks(image, [tokyoTower, skytree, eiffel], () => {}, {
    classifier,
    prepareImage: (value) => value
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].image, image);
  assert.match(calls[0].options.hypothesis_template, /photograph/);
  assert.match(calls[1].options.hypothesis_template, /illustration/);
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.modelId, "Xenova/clip-vit-base-patch32");
  assert.equal(report.modelDtype, "q4");
  assert.equal(report.device, "wasm");
  assert.equal(report.estimatedModelWeightsMB, 189.4);
});

await testAsync("recognizePublicLandmarks returns a safe no-catalog report", async () => {
  const report = await recognizePublicLandmarks({ width: 10, height: 10 }, [], () => {});
  assert.equal(report.status, "no-catalog");
  assert.equal(report.topJapanLandmarks.length, 0);
});

await testAsync("recognition failure does not fabricate a named location", async () => {
  const classifier = async () => { throw new Error("model offline"); };
  await assert.rejects(
    recognizePublicLandmarks({ width: 10, height: 10 }, [tokyoTower], () => {}, {
      classifier,
      prepareImage: (value) => value
    }),
    /model offline/
  );
});

console.log("\nLandmark recognition regression tests passed:", checks);
