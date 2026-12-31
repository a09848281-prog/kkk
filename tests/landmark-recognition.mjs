import assert from "node:assert/strict";
import {
  LANDMARK_RECOGNITION_VERSION,
  LANDMARK_PROMPT_MODES,
  LANDMARK_IMAGE_VIEW_COUNT,
  buildLandmarkCandidates,
  computeSquareCropRect,
  buildLandmarkPromptInventory,
  combineLandmarkPromptResults,
  recognizePublicLandmarks
} from "../src/landmark-recognition.js?v=0.22.0";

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
  visualPrompt: "Tokyo Tower in Minato, Tokyo, the red-orange and white steel lattice broadcasting tower with a broad four-legged base, two observation decks and antenna",
  region: "東京都・日本",
  lat: 35.6586,
  lon: 139.7454,
  aliases: ["Tokyo Tower", "東京タワー", "日本電波塔"]
};
const skytree = {
  id: "tokyo-skytree",
  name: "東京スカイツリー",
  query: "Tokyo Skytree Japan",
  visualPrompt: "Tokyo Skytree, a very tall pale blue steel lattice broadcasting tower with two rounded observation decks",
  region: "東京都・日本",
  lat: 35.7101,
  lon: 139.8107
};
const eiffel = {
  id: "eiffel",
  name: "エッフェル塔",
  query: "Eiffel Tower Paris France",
  visualPrompt: "the Eiffel Tower in Paris, a dark iron lattice tower with four curved legs",
  region: "パリ・フランス",
  lat: 48.8584,
  lon: 2.2945
};

test("recognition version requires two models and multiple image views", () => {
  assert.equal(LANDMARK_RECOGNITION_VERSION, "0.22.0");
  assert.equal(LANDMARK_IMAGE_VIEW_COUNT, 4);
  assert.deepEqual(LANDMARK_PROMPT_MODES.map((mode) => mode.id), ["photograph", "illustration"]);
  assert.ok(LANDMARK_PROMPT_MODES.every((mode) => mode.template.includes("{}")));
});

test("landmark crop windows stay square and preserve the source aspect ratio", () => {
  const landscape = computeSquareCropRect(1600, 900, 0.2, 0.5);
  const portrait = computeSquareCropRect(900, 1600, 0.5, 0.8);
  assert.equal(landscape.sw, landscape.sh);
  assert.equal(portrait.sw, portrait.sh);
  assert.ok(landscape.sx >= 0 && landscape.sx + landscape.sw <= 1600);
  assert.ok(portrait.sy >= 0 && portrait.sy + portrait.sh <= 1600);
  assert.ok(landscape.sx < 450, "left landscape crop must sample the left side");
  assert.ok(portrait.sy > 450, "lower portrait crop must sample the lower side");
});

test("Tokyo Tower prompt inventory keeps aliases, query and visual shape details", () => {
  const candidates = buildLandmarkCandidates([tokyoTower]);
  const tower = candidates.find((item) => item.id === "tokyo-tower");
  const inventory = buildLandmarkPromptInventory(candidates);
  assert.match(tower.label, /red-orange and white steel lattice/);
  assert.deepEqual(tower.aliases, ["Tokyo Tower", "東京タワー", "日本電波塔"]);
  assert.ok(inventory.labels.some((label) => label.includes("Tokyo Tower Tokyo Japan")));
  assert.ok(inventory.labels.some((label) => label.includes("日本電波塔")));
  assert.ok(inventory.labels.some((label) => label.includes("東京タワー")));
  assert.ok(inventory.labels.length >= candidates.length * 3);
  assert.ok(inventory.labels.every((label) => !label.includes("[variant")));
});

test("catalog candidates keep overseas and generic distractors", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, eiffel]);
  assert.equal(candidates.find((item) => item.id === "tokyo-tower").inJapan, true);
  assert.equal(candidates.find((item) => item.id === "eiffel").inJapan, false);
  assert.ok(candidates.some((item) => item.id === "__generic-tower" && item.isNegative));
  assert.ok(candidates.some((item) => item.id === "__generic-building" && item.isNegative));
});

test("invalid and duplicated catalog records are ignored", () => {
  const candidates = buildLandmarkCandidates([
    tokyoTower,
    tokyoTower,
    { id: "missing-coordinates", name: "No GPS", visualPrompt: "no coordinates" },
    { id: "", name: "bad", lat: 35, lon: 139 }
  ]);
  assert.equal(candidates.filter((item) => item.id === "tokyo-tower").length, 1);
  assert.ok(!candidates.some((item) => item.id === "missing-coordinates"));
});

test("two-model reciprocal-rank fusion identifies Tokyo Tower when both models and both styles agree", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, skytree, eiffel]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const skyLabel = candidates.find((item) => item.id === "tokyo-skytree").label;
  const eiffelLabel = candidates.find((item) => item.id === "eiffel").label;
  const rows = (topScore, nextScore, foreignScore) => [
    { label: towerLabel, score: topScore, viewSupport: 3, viewCount: 3 },
    { label: skyLabel, score: nextScore, viewSupport: 1, viewCount: 3 },
    { label: eiffelLabel, score: foreignScore, viewSupport: 0, viewCount: 3 }
  ];
  const report = combineLandmarkPromptResults(candidates, [], [], {
    models: {
      clip: { photograph: rows(0.88, 0.13, 0.02), illustration: rows(0.91, 0.11, 0.01) },
      siglip: { photograph: rows(0.82, 0.16, 0.03), illustration: rows(0.86, 0.14, 0.02) }
    }
  });
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.bestJapanLandmark.modelAgreement, true);
  assert.equal(report.bestJapanLandmark.crossPromptAgreement, true);
  assert.equal(report.bestJapanLandmark.confidenceLevel, "strong");
  assert.equal(report.modelsUsed.length, 2);
  assert.ok(report.bestJapanLandmark.viewSupportRatio >= 0.9);
});

test("an overseas or generic class outranking the Japanese landmark blocks a strong label", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, eiffel]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const eiffelLabel = candidates.find((item) => item.id === "eiffel").label;
  const rows = (tower, foreign) => [
    { label: eiffelLabel, score: foreign, viewSupport: 3, viewCount: 3 },
    { label: towerLabel, score: tower, viewSupport: 3, viewCount: 3 }
  ];
  const report = combineLandmarkPromptResults(candidates, [], [], {
    models: {
      clip: { photograph: rows(0.31, 0.89), illustration: rows(0.28, 0.87) },
      siglip: { photograph: rows(0.35, 0.91), illustration: rows(0.33, 0.90) }
    }
  });
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.bestJapanLandmark.winsOverall, false);
  assert.equal(report.bestJapanLandmark.confidenceLevel, "weak");
  assert.equal(report.overallTop.id, "eiffel");
});

test("CLIP-only fallback never claims two-model agreement", () => {
  const candidates = buildLandmarkCandidates([tokyoTower, skytree]);
  const towerLabel = candidates.find((item) => item.id === "tokyo-tower").label;
  const skyLabel = candidates.find((item) => item.id === "tokyo-skytree").label;
  const report = combineLandmarkPromptResults(candidates, [
    { label: towerLabel, score: 0.8, viewSupport: 3, viewCount: 3 },
    { label: skyLabel, score: 0.1, viewSupport: 1, viewCount: 3 }
  ], [
    { label: towerLabel, score: 0.85, viewSupport: 3, viewCount: 3 },
    { label: skyLabel, score: 0.1, viewSupport: 1, viewCount: 3 }
  ]);
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.equal(report.bestJapanLandmark.modelAgreement, false);
  assert.notEqual(report.bestJapanLandmark.confidenceLevel, "strong");
});

testAsync("recognition runs both models across four image views and two prompt modes", async () => {
  const calls = { clip: 0, siglip: 0 };
  const requestedLabelCounts = { clip: [], siglip: [] };
  const classifier = (kind) => async (_image, labels, options) => {
    calls[kind]++;
    requestedLabelCounts[kind].push(labels.length);
    return labels.map((label) => ({
      label,
      score: label.includes("Tokyo Tower") || label.includes("東京タワー")
        ? (options.hypothesis_template.includes("illustration") ? 0.86 : 0.82)
        : label.includes("Tokyo Skytree") ? 0.11
          : label.includes("Eiffel Tower") ? 0.02 : 0.01
    }));
  };
  const report = await recognizePublicLandmarks(
    { width: 1200, height: 800 },
    [tokyoTower, skytree, eiffel],
    () => {},
    {
      classifier: classifier("clip"),
      siglipClassifier: classifier("siglip"),
      prepareViews: () => [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]
    }
  );
  assert.equal(calls.clip, 8);
  assert.equal(calls.siglip, 8);
  assert.ok(requestedLabelCounts.clip.every((value) => value === report.promptVariantCount));
  assert.ok(requestedLabelCounts.siglip.every((value) => value === report.promptVariantCount));
  assert.equal(report.bestJapanLandmark.id, "tokyo-tower");
  assert.deepEqual(report.modelsUsed, ["clip", "siglip"]);
  assert.equal(report.viewCount, 4);
  assert.ok(report.promptVariantCount > report.scoredLabelCount);
  assert.equal(report.bestJapanLandmark.confidenceLevel, "strong");
  assert.equal(report.warnings.length, 0);
});

testAsync("single-model fallback is visible and does not invent a second model", async () => {
  const classifier = async (_image, labels) => labels.map((label) => ({
    label,
    score: label.includes("Tokyo Tower") ? 0.7 : 0.01
  }));
  const report = await recognizePublicLandmarks(
    { width: 600, height: 600 },
    [tokyoTower, skytree],
    () => {},
    {
      classifier,
      skipSiglip: true,
      prepareViews: () => [{ id: 1 }, { id: 2 }]
    }
  );
  assert.deepEqual(report.modelsUsed, ["clip"]);
  assert.equal(report.modelAgreement, false);
  assert.equal(report.bestJapanLandmark.modelAgreement, false);
  assert.notEqual(report.bestJapanLandmark.confidenceLevel, "strong");
  assert.ok(report.warnings.some((warning) => warning.includes("2モデル")));
});

testAsync("failed or empty recognition does not fabricate a landmark", async () => {
  const empty = await recognizePublicLandmarks(
    { width: 400, height: 300 },
    [],
    () => {},
    { classifier: async () => [], siglipClassifier: async () => [], prepareViews: () => [{}] }
  );
  assert.equal(empty.status, "no-catalog");
  assert.equal(empty.bestJapanLandmark, undefined);
});

testAsync("fast mode evaluates one full-scene view with CLIP only", async () => {
  let calls = 0;
  const classifier = async (_image, labels, options) => {
    calls++;
    assert.ok(options.hypothesis_template);
    return labels.map((label) => ({
      label,
      score: label.includes("Tokyo Tower") || label.includes("東京タワー") ? 0.82 : 0.01
    }));
  };
  const report = await recognizePublicLandmarks(
    { width: 1400, height: 900 },
    [tokyoTower, skytree, eiffel],
    () => {},
    {
      fastMode: true,
      inferenceTimeoutMs: 1400,
      classifier,
      prepareViews: () => [{ id: "full" }, { id: "center" }, { id: "left" }, { id: "right" }]
    }
  );
  assert.equal(calls, 2, "fast mode runs photograph and illustration prompts once each");
  assert.deepEqual(report.modelsUsed, ["clip"]);
  assert.deepEqual(report.modelIds, ["Xenova/clip-vit-base-patch32"]);
  assert.equal(report.viewCount, 1, "fast mode retains only the full-scene view");
  assert.equal(report.fastMode, true);
});

console.log("Landmark recognition regression tests passed:", checks);
