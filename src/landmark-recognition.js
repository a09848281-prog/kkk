import {
  loadPublicLandmarkClassifier,
  releasePublicLandmarkClassifier,
  loadPublicLandmarkSiglipClassifier,
  releasePublicLandmarkSiglipClassifier,
  isJapanCoordinate
} from "./landmark-engine.js?v=0.20.0";

export const LANDMARK_RECOGNITION_VERSION = "0.20.0";
export const LANDMARK_PROMPT_MODES = Object.freeze([
  { id: "photograph", template: "A photograph clearly showing {}." },
  { id: "illustration", template: "An illustration, drawing, or anime background clearly showing {}." }
]);
export const LANDMARK_IMAGE_VIEW_COUNT = 3;

export const LANDMARK_NEGATIVE_LABELS = Object.freeze([
  { id: "__generic-tower", label: "an ordinary telecommunications mast with no distinctive observation deck" },
  { id: "__generic-skyscraper", label: "a generic modern glass office skyscraper" },
  { id: "__generic-castle", label: "a generic Japanese castle with layered tiled roofs" },
  { id: "__generic-temple", label: "a generic Buddhist temple or shrine building" },
  { id: "__generic-mountain", label: "a generic mountain landscape without a distinctive named landmark" },
  { id: "__generic-city", label: "a generic Japanese city street with buildings and traffic" },
  { id: "__generic-bridge", label: "an ordinary road bridge without a famous landmark design" },
  { id: "__generic-building", label: "an ordinary building with no distinctive famous landmark features" }
]);

function safeText(value, maxLength = 280) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, maxLength);
}

function uniqueStrings(values) {
  return [...new Set(values.map((value) => safeText(value, 280)).filter(Boolean))];
}

export function buildLandmarkCandidates(landmarks) {
  const seen = new Set();
  const records = [];
  for (const item of Array.isArray(landmarks) ? landmarks : []) {
    if (!item || typeof item.id !== "string" || typeof item.name !== "string") continue;
    if (!Number.isFinite(Number(item.lat)) || !Number.isFinite(Number(item.lon))) continue;
    const id = safeText(item.id, 100);
    const name = safeText(item.name, 100);
    const region = safeText(item.region, 100);
    const label = safeText(item.visualPrompt || item.query || item.name, 280);
    if (!id || !label || !name || seen.has(id)) continue;
    seen.add(id);
    records.push({
      id,
      name,
      region,
      lat: Number(item.lat),
      lon: Number(item.lon),
      label,
      query: safeText(item.query, 180),
      aliases: Array.isArray(item.aliases)
        ? uniqueStrings(item.aliases.map((alias) => String(alias))).slice(0, 12) : [],
      sourceUrl: safeText(item.sourceUrl, 300),
      inJapan: isJapanCoordinate(Number(item.lat), Number(item.lon))
    });
  }
  return [
    ...records,
    ...LANDMARK_NEGATIVE_LABELS.map((item) => ({
      ...item,
      name: item.label,
      region: "",
      lat: null,
      lon: null,
      query: "",
      aliases: [],
      inJapan: false,
      isNegative: true
    }))
  ];
}

export function buildLandmarkPromptInventory(candidates) {
  const labels = [];
  const labelToCandidate = new Map();
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const region = candidate.region ? " in " + candidate.region : "";
    const aliases = Array.isArray(candidate.aliases) && candidate.aliases.length
      ? " also known as " + candidate.aliases.slice(0, 4).join(", ")
      : "";
    const variants = candidate.isNegative
      ? [
          candidate.label,
          "a generic example of " + candidate.label,
          "an ordinary scene featuring " + candidate.label,
          "a non-famous everyday example of " + candidate.label
        ]
      : [
          candidate.label,
          candidate.query,
          "the named landmark " + candidate.name + region + aliases,
          "a recognizable view of " + candidate.name + region + aliases
        ];
    for (const value of uniqueStrings(variants)) {
      const prompt = value;
      if (labelToCandidate.has(prompt)) continue;
      labels.push(prompt);
      labelToCandidate.set(prompt, candidate.id);
    }
  }
  return { labels, labelToCandidate };
}

function normalizeClassifierRows(output) {
  const rows = Array.isArray(output) ? output : output ? [output] : [];
  return rows.flatMap((row) => {
    const label = safeText(row?.label, 360);
    const score = Number(row?.score);
    return label && Number.isFinite(score) && score >= 0 && score <= 1
      ? [{ label, score }] : [];
  }).sort((a, b) => b.score - a.score);
}

function aggregateVariantScores(candidates, rows, labelToCandidate) {
  const grouped = new Map(candidates.map((candidate) => [candidate.id, {
    score: 0,
    bestVariantScore: 0,
    matchedVariants: 0
  }]));
  for (const row of normalizeClassifierRows(rows)) {
    const id = labelToCandidate.get(row.label);
    const current = grouped.get(id);
    if (!current) continue;
    current.score += row.score;
    current.bestVariantScore = Math.max(current.bestVariantScore, row.score);
    current.matchedVariants += 1;
  }
  return candidates.map((candidate) => {
    const value = grouped.get(candidate.id);
    return {
      label: candidate.label,
      score: value.matchedVariants ? value.score / value.matchedVariants : 0,
      bestVariantScore: value.bestVariantScore,
      matchedVariants: value.matchedVariants
    };
  });
}

function aggregateImageViews(candidates, runs, viewCount) {
  const rowMaps = runs.map((rows) => new Map(rows.map((item) => [item.label, item])));
  const rankedByView = rowMaps.map((map) => {
    const sorted = candidates.map((candidate) => ({
      id: candidate.id,
      score: Number(map.get(candidate.label)?.score) || 0
    })).sort((a, b) => b.score - a.score);
    return new Map(sorted.map((item, index) => [item.id, index + 1]));
  });

  const output = candidates.map((candidate) => {
    const values = rowMaps.map((map) => Number(map.get(candidate.label)?.score) || 0)
      .sort((a, b) => b - a);
    const best = values[0] || 0;
    const second = values[1] || 0;
    const topTwoMean = viewCount > 1 ? best * 0.62 + second * 0.38 : best;
    const support = rankedByView.filter((rankMap) => (rankMap.get(candidate.id) || Infinity) <= 3).length;
    return {
      label: candidate.label,
      score: Math.min(1, topTwoMean),
      viewSupport: support,
      viewCount,
      bestViewScore: best,
      secondViewScore: second
    };
  });
  return output.sort((a, b) => b.score - a.score);
}

function rankMap(rows) {
  return new Map(normalizeClassifierRows(rows).map((item, index) => [item.label, index + 1]));
}

export function combineLandmarkPromptResults(candidates, photographRows, illustrationRows, ensemble = {}) {
  const byLabel = new Map(candidates.map((candidate) => [candidate.label, candidate]));
  const models = ensemble.models && typeof ensemble.models === "object" ? ensemble.models : {
    clip: { photograph: photographRows || [], illustration: illustrationRows || [] }
  };
  const modelEntries = Object.entries(models).filter(([, value]) =>
    Array.isArray(value?.photograph) && Array.isArray(value?.illustration));
  const modelRanks = new Map();
  const modelTopIds = {};
  const styleRows = { photograph: [], illustration: [] };
  for (const [modelId, value] of modelEntries) {
    const photoRanks = rankMap(value.photograph);
    const illustrationRanks = rankMap(value.illustration);
    const photoTop = [...photoRanks.entries()].sort((a, b) => a[1] - b[1])[0]?.[0] || null;
    const illustrationTop = [...illustrationRanks.entries()].sort((a, b) => a[1] - b[1])[0]?.[0] || null;
    modelTopIds[modelId] = { photograph: photoTop, illustration: illustrationTop };
    modelRanks.set(modelId, { photograph: photoRanks, illustration: illustrationRanks });
    styleRows.photograph.push(...value.photograph);
    styleRows.illustration.push(...value.illustration);
  }

  const modelsAvailable = modelEntries.map(([id]) => id);
  const modelTopLandmarkIds = modelsAvailable.map((id) => {
    const value = modelRanks.get(id);
    const photo = [...value.photograph.entries()].sort((a, b) => a[1] - b[1])[0]?.[0];
    const illustration = [...value.illustration.entries()].sort((a, b) => a[1] - b[1])[0]?.[0];
    return photo && illustration && photo === illustration ? photo : photo || illustration;
  });
  const modelAgreement = modelsAvailable.length >= 2
    && modelTopLandmarkIds.every((id) => id && id === modelTopLandmarkIds[0]);

  const scores = candidates.map((candidate) => {
    const modelDetails = {};
    const reciprocalRanks = [];
    let totalViewSupport = 0;
    let totalViewSlots = 0;
    let photographRank = Infinity;
    let illustrationRank = Infinity;
    for (const [modelId, value] of modelEntries) {
      const rows = modelRanks.get(modelId);
      const photoRank = rows.photograph.get(candidate.label) ?? Infinity;
      const drawingRank = rows.illustration.get(candidate.label) ?? Infinity;
      const photoScore = Number(value.photograph.find((item) => item.label === candidate.label)?.score) || 0;
      const drawingScore = Number(value.illustration.find((item) => item.label === candidate.label)?.score) || 0;
      const photoSupport = Number(value.photograph.find((item) => item.label === candidate.label)?.viewSupport) || 0;
      const drawingSupport = Number(value.illustration.find((item) => item.label === candidate.label)?.viewSupport) || 0;
      const modelViewCount = Math.max(
        Number(value.photograph[0]?.viewCount) || 1,
        Number(value.illustration[0]?.viewCount) || 1
      );
      photographRank = Math.min(photographRank, photoRank);
      illustrationRank = Math.min(illustrationRank, drawingRank);
      if (Number.isFinite(photoRank)) reciprocalRanks.push(1 / photoRank);
      if (Number.isFinite(drawingRank)) reciprocalRanks.push(1 / drawingRank);
      totalViewSupport += photoSupport + drawingSupport;
      totalViewSlots += modelViewCount * 2;
      modelDetails[modelId] = {
        photographRank: Number.isFinite(photoRank) ? photoRank : null,
        illustrationRank: Number.isFinite(drawingRank) ? drawingRank : null,
        photographScore: photoScore,
        illustrationScore: drawingScore,
        viewSupport: photoSupport + drawingSupport,
        viewCount: modelViewCount * 2
      };
    }
    const rankingScore = reciprocalRanks.length
      ? reciprocalRanks.reduce((sum, score) => sum + score, 0) / reciprocalRanks.length
      : 0;
    return {
      ...candidate,
      photographRank: Number.isFinite(photographRank) ? photographRank : null,
      illustrationRank: Number.isFinite(illustrationRank) ? illustrationRank : null,
      photographScore: Math.max(0, ...modelEntries.map(([, value]) =>
        Number(value.photograph.find((item) => item.label === candidate.label)?.score) || 0)),
      illustrationScore: Math.max(0, ...modelEntries.map(([, value]) =>
        Number(value.illustration.find((item) => item.label === candidate.label)?.score) || 0)),
      viewSupport: totalViewSupport,
      viewSlots: totalViewSlots,
      viewSupportRatio: totalViewSlots ? totalViewSupport / totalViewSlots : 0,
      modelDetails,
      rankingScore,
      score: rankingScore,
      winningStyle: (Number.isFinite(photographRank) ? photographRank : Infinity)
        <= (Number.isFinite(illustrationRank) ? illustrationRank : Infinity)
        ? "photograph" : "illustration",
      crossPromptAgreement: photographRank <= 3 && illustrationRank <= 3,
      modelAgreement: modelEntries.length < 2
        ? false
        : modelDetails[modelsAvailable[0]] && modelDetails[modelsAvailable[1]]
          && modelDetails[modelsAvailable[0]].photographRank <= 3
          && modelDetails[modelsAvailable[0]].illustrationRank <= 3
          && modelDetails[modelsAvailable[1]].photographRank <= 3
          && modelDetails[modelsAvailable[1]].illustrationRank <= 3
    };
  }).sort((a, b) => b.rankingScore - a.rankingScore);

  const japanRanked = scores.filter((item) => item.inJapan && !item.isNegative);
  const outsideOrGenericRanked = scores.filter((item) => !item.inJapan || item.isNegative);
  const top = japanRanked[0] || null;
  const second = japanRanked[1] || null;
  const margin = top ? top.rankingScore - (second?.rankingScore ?? 0) : null;
  const overallTop = scores[0] || null;
  const winsOverall = Boolean(top && overallTop?.id === top.id);
  const supportRatio = top?.viewSupportRatio || 0;
  let confidenceLevel = "weak";
  if (top && winsOverall && top.crossPromptAgreement && top.modelAgreement
    && supportRatio >= 0.55 && margin >= 0.045) {
    confidenceLevel = "strong";
  } else if (top && winsOverall && supportRatio >= 0.35
    && (top.crossPromptAgreement || top.modelAgreement) && margin >= 0.02) {
    confidenceLevel = "medium";
  }

  const allRanked = scores.map((item, index) => ({ ...item, rank: index + 1 }));
  const rankedById = new Map(allRanked.map((item) => [item.id, item]));
  const best = top ? rankedById.get(top.id) : null;

  return {
    status: japanRanked.length ? "complete" : "no-japan-landmark",
    candidateCount: japanRanked.length,
    scoredLabelCount: scores.length,
    promptModes: LANDMARK_PROMPT_MODES.map((mode) => mode.id),
    modelsUsed: modelsAvailable,
    modelAgreement,
    topJapanLandmarks: allRanked.filter((item) => item.inJapan && !item.isNegative).slice(0, 5),
    topOutsideOrGeneric: allRanked.filter((item) => !item.inJapan || item.isNegative).slice(0, 3),
    bestJapanLandmark: best ? {
      id: best.id,
      name: best.name,
      region: best.region,
      query: best.query || "",
      aliases: Array.isArray(best.aliases) ? best.aliases : [],
      lat: best.lat,
      lon: best.lon,
      sourceUrl: best.sourceUrl || "",
      score: best.rankingScore,
      photographScore: best.photographScore,
      illustrationScore: best.illustrationScore,
      photographRank: best.photographRank,
      illustrationRank: best.illustrationRank,
      margin,
      crossPromptAgreement: best.crossPromptAgreement,
      modelAgreement: best.modelAgreement,
      modelDetails: best.modelDetails,
      viewSupport: best.viewSupport,
      viewSlots: best.viewSlots,
      viewSupportRatio: best.viewSupportRatio,
      winsOverall,
      overallTopId: overallTop?.id || null,
      overallTopName: overallTop?.name || "",
      confidenceLevel,
      requiresReview: confidenceLevel === "weak",
      winningStyle: best.winningStyle,
      scoreMeaning: "複数モデル・複数画像範囲・写真/イラスト説明文の順位統合値。確率ではありません。"
    } : null,
    styleTopAgreement: Boolean(best?.crossPromptAgreement),
    overallTop: overallTop ? { id: overallTop.id, name: overallTop.name, isNegative: Boolean(overallTop.isNegative) } : null,
    note: "CLIPとSigLIPの複数画像範囲・写真/イラスト説明文の順位を統合しています。モデル間で一致しない、一般物体が上回る、画像の特徴が小さすぎる場合はランドマークを断定しません。スコアは確率・GPS精度・撮影地点の保証ではありません。"
  };
}

function withRecognitionTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    })
  ]).finally(() => clearTimeout(timer));
}

function drawLetterboxedCanvas(source, size = 336) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("ランドマーク認識用Canvasを作成できません。");
  context.fillStyle = "#808080";
  context.fillRect(0, 0, size, size);
  const scale = Math.min(size / source.width, size / source.height);
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  context.drawImage(source, Math.round((size - width) / 2),
    Math.round((size - height) / 2), width, height);
  return canvas;
}

function drawCenterCrop(source, widthRatio, heightRatio, size = 336) {
  const cropWidth = Math.max(1, Math.round(source.width * widthRatio));
  const cropHeight = Math.max(1, Math.round(source.height * heightRatio));
  const sx = Math.round((source.width - cropWidth) / 2);
  const sy = Math.round((source.height - cropHeight) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("ランドマーク詳細Cropを作成できません。");
  context.drawImage(source, sx, sy, cropWidth, cropHeight, 0, 0, size, size);
  return canvas;
}

export function createLandmarkImageViews(source, size = 336) {
  if (!source || !Number.isFinite(Number(source.width)) || !Number.isFinite(Number(source.height))
    || source.width < 1 || source.height < 1) {
    throw new TypeError("ランドマーク認識用の画像サイズが不正です。");
  }
  if (typeof document === "undefined") return [source];
  const aspect = source.width / source.height;
  const focusWidth = aspect >= 1 ? 0.92 : 0.72;
  const focusHeight = aspect >= 1 ? 0.72 : 0.92;
  return [
    drawLetterboxedCanvas(source, size),
    drawCenterCrop(source, 0.78, 0.78, size),
    drawCenterCrop(source, focusWidth, focusHeight, size)
  ];
}

function getModelStyleRows(candidates, promptInventory, modelRuns, modeId, viewCount) {
  const perView = modelRuns[modeId] || [];
  const grouped = perView.map((rows) =>
    aggregateVariantScores(candidates, rows, promptInventory.labelToCandidate));
  return aggregateImageViews(candidates, grouped, viewCount);
}

export async function recognizePublicLandmarks(canvas, landmarks, onProgress = () => {}, options = {}) {
  const candidates = buildLandmarkCandidates(landmarks);
  if (!candidates.length || !candidates.some((item) => item.inJapan)) {
    return {
      status: "no-catalog",
      topJapanLandmarks: [],
      topOutsideOrGeneric: [],
      warnings: ["日本国内のランドマーク認識データがありません。"]
    };
  }

  const promptInventory = buildLandmarkPromptInventory(candidates);
  const modelResults = {};
  const warnings = [];
  const modelIds = [];
  const views = typeof options.prepareViews === "function"
    ? await options.prepareViews(canvas)
    : createLandmarkImageViews(canvas);
  if (!Array.isArray(views) || !views.length) {
    throw new Error("ランドマーク認識用の画像ビューを作成できませんでした。");
  }

  const runOneModel = async (modelId, classifier) => {
    const modeRuns = { photograph: [], illustration: [] };
    for (const mode of LANDMARK_PROMPT_MODES) {
      for (let viewIndex = 0; viewIndex < views.length; viewIndex++) {
        onProgress({
          status: "landmark-classification",
          model: modelId,
          mode: mode.id,
          view: viewIndex + 1,
          viewCount: views.length,
          message: (modelId === "clip" ? "CLIP" : "SigLIP")
            + " · " + (mode.id === "photograph" ? "写真" : "イラスト")
            + " · 画像範囲 " + (viewIndex + 1) + " / " + views.length
            + " · 全" + promptInventory.labels.length + "ラベルを比較中…"
        });
        const output = await withRecognitionTimeout(
          classifier(views[viewIndex], promptInventory.labels, {
            hypothesis_template: mode.template,
            top_k: promptInventory.labels.length
          }),
          Number.isFinite(options.inferenceTimeoutMs)
            ? Math.max(10000, Math.min(180000, options.inferenceTimeoutMs)) : 120000,
          (modelId === "clip" ? "CLIP" : "SigLIP") + "の"
            + (mode.id === "photograph" ? "写真" : "イラスト")
            + "ランドマーク照合がタイムアウトしました。"
        );
        const rows = normalizeClassifierRows(output);
        if (!rows.length) {
          throw new Error(modelId.toUpperCase() + "が画像ビュー " + (viewIndex + 1)
            + " の候補スコアを返しませんでした。");
        }
        modeRuns[mode.id].push(rows);
      }
    }
    return {
      photograph: getModelStyleRows(candidates, promptInventory, modeRuns, "photograph", views.length),
      illustration: getModelStyleRows(candidates, promptInventory, modeRuns, "illustration", views.length)
    };
  };

  if (options.skipClip !== true) {
    let classifier = options.classifier || null;
    const ownsClassifier = !classifier;
    try {
      if (!classifier) {
        onProgress({ status: "landmark-model", message: "第1認識器 CLIP Q4（約190 MB）を準備中…" });
        classifier = await loadPublicLandmarkClassifier(onProgress);
      }
      if (typeof classifier !== "function") throw new TypeError("CLIP分類器が呼び出し可能ではありません。");
      modelResults.clip = await runOneModel("clip", classifier);
      modelIds.push("clip");
    } catch (error) {
      warnings.push("CLIP: " + (error?.message || String(error)));
    } finally {
      if (ownsClassifier) await releasePublicLandmarkClassifier();
    }
  }

  // Run SigLIP only after CLIP's owned pipeline has been released. This keeps
  // the peak landmark-model memory close to the larger of the two models.
  if (options.skipSiglip !== true) {
    let classifier = options.siglipClassifier || null;
    const ownsClassifier = !classifier;
    try {
      if (!classifier) {
        onProgress({ status: "landmark-siglip-model", message: "第2認識器 SigLIP Q4（約218 MB）を準備中…" });
        classifier = await loadPublicLandmarkSiglipClassifier(onProgress);
      }
      if (typeof classifier !== "function") throw new TypeError("SigLIP分類器が呼び出し可能ではありません。");
      modelResults.siglip = await runOneModel("siglip", classifier);
      modelIds.push("siglip");
    } catch (error) {
      warnings.push("SigLIP: " + (error?.message || String(error)));
    } finally {
      if (ownsClassifier) await releasePublicLandmarkSiglipClassifier();
    }
  }

  if (!modelIds.length) {
    return {
      status: "error",
      topJapanLandmarks: [],
      topOutsideOrGeneric: [],
      warnings: warnings.length ? warnings : ["ランドマーク認識モデルを取得できませんでした。"]
    };
  }

  const report = combineLandmarkPromptResults(candidates, [], [], { models: modelResults });
  report.version = LANDMARK_RECOGNITION_VERSION;
  report.modelIds = modelIds.map((modelId) => modelId === "clip"
    ? "Xenova/clip-vit-base-patch32" : "Xenova/siglip-base-patch16-224");
  report.modelDtype = "q4";
  report.device = "wasm";
  report.viewCount = views.length;
  report.promptVariantCount = promptInventory.labels.length;
  report.estimatedModelWeightsMB = modelIds.reduce((sum, modelId) =>
    sum + (modelId === "clip" ? 189.4 : 218), 0);
  report.warnings = warnings;
  if (modelIds.length < 2) {
    report.warnings.push("2モデルの独立比較ができていません。確信度を高く判定しません。");
  }
  if (report.bestJapanLandmark?.confidenceLevel === "weak") {
    report.warnings.push("ランドマークの一致が弱いため、名前だけで撮影場所を決めず、GeoCLIP・道路写真・地図情報との総合照合を優先します。");
  }
  onProgress({
    status: "landmark-complete",
    message: "CLIP・SigLIPの複数画像範囲・写真/イラスト説明文の総合照合が完了しました。",
    resultCount: report.topJapanLandmarks.length,
    modelsUsed: modelIds
  });
  return report;
}, options = {}) {
  const candidates = buildLandmarkCandidates(landmarks);
  if (!candidates.length || !candidates.some((item) => item.inJapan)) {
    return {
      status: "no-catalog",
      topJapanLandmarks: [],
      topOutsideOrGeneric: [],
      warnings: ["日本国内のランドマーク認識データがありません。"]
    };
  }

  const promptInventory = buildLandmarkPromptInventory(candidates);
  const ownsClip = !options.classifier;
  const ownsSiglip = !options.siglipClassifier;
  let clipClassifier = options.classifier || null;
  let siglipClassifier = options.siglipClassifier || null;
  const warnings = [];
  const models = [];

  try {
    if (!clipClassifier && options.skipClip !== true) {
      try {
        onProgress({ status: "landmark-model", message: "第1認識器 CLIP Q4（約190 MB）を準備中…" });
        clipClassifier = await loadPublicLandmarkClassifier(onProgress);
      } catch (error) {
        warnings.push("CLIP: " + (error?.message || String(error)));
      }
    }
    if (clipClassifier) models.push({ id: "clip", classifier: clipClassifier });

    if (!siglipClassifier && options.skipSiglip !== true) {
      try {
        onProgress({ status: "landmark-siglip-model", message: "第2認識器 SigLIP Q4（約218 MB）を準備中…" });
        siglipClassifier = await loadPublicLandmarkSiglipClassifier(onProgress);
      } catch (error) {
        warnings.push("SigLIP: " + (error?.message || String(error)));
      }
    }
    if (siglipClassifier) models.push({ id: "siglip", classifier: siglipClassifier });

    if (!models.length) {
      return {
        status: "error",
        topJapanLandmarks: [],
        topOutsideOrGeneric: [],
        warnings: warnings.length ? warnings : ["ランドマーク認識モデルを取得できませんでした。"]
      };
    }

    const views = typeof options.prepareViews === "function"
      ? await options.prepareViews(canvas)
      : createLandmarkImageViews(canvas);
    const modelResults = {};
    for (const model of models) {
      const modeRuns = { photograph: [], illustration: [] };
      for (const mode of LANDMARK_PROMPT_MODES) {
        for (let viewIndex = 0; viewIndex < views.length; viewIndex++) {
          onProgress({
            status: "landmark-classification",
            model: model.id,
            mode: mode.id,
            view: viewIndex + 1,
            viewCount: views.length,
            message: (model.id === "clip" ? "CLIP" : "SigLIP")
              + " · " + (mode.id === "photograph" ? "写真" : "イラスト")
              + " · 画像範囲 " + (viewIndex + 1) + " / " + views.length + " を照合中…"
          });
          const output = await withRecognitionTimeout(
            model.classifier(views[viewIndex], promptInventory.labels, {
              hypothesis_template: mode.template,
              top_k: promptInventory.labels.length
            }),
            Number.isFinite(options.inferenceTimeoutMs)
              ? Math.max(10000, Math.min(180000, options.inferenceTimeoutMs)) : 120000,
            (model.id === "clip" ? "CLIP" : "SigLIP") + "の"
              + (mode.id === "photograph" ? "写真" : "イラスト")
              + "ランドマーク照合がタイムアウトしました。"
          );
          modeRuns[mode.id].push(normalizeClassifierRows(output));
        }
      }
      modelResults[model.id] = {
        photograph: getModelStyleRows(candidates, promptInventory, modeRuns, "photograph", views.length),
        illustration: getModelStyleRows(candidates, promptInventory, modeRuns, "illustration", views.length)
      };
    }

    const report = combineLandmarkPromptResults(candidates, [], [], { models: modelResults });
    report.version = LANDMARK_RECOGNITION_VERSION;
    report.modelIds = models.map((model) => model.id === "clip"
      ? "Xenova/clip-vit-base-patch32" : "Xenova/siglip-base-patch16-224");
    report.modelDtype = "q4";
    report.device = "wasm";
    report.viewCount = views.length;
    report.promptVariantCount = promptInventory.labels.length;
    report.estimatedModelWeightsMB = models.reduce((sum, model) =>
      sum + (model.id === "clip" ? 189.4 : 218), 0);
    report.warnings = warnings;
    if (models.length < 2) {
      report.warnings.push("2モデルの独立比較ができていません。確信度を高く判定しません。");
    }
    if (report.bestJapanLandmark?.confidenceLevel === "weak") {
      report.warnings.push("ランドマークの一致が弱いため、名前だけで撮影場所を決めず、GeoCLIP・道路写真・地図情報との総合照合を優先します。");
    }
    onProgress({
      status: "landmark-complete",
      message: "CLIP・SigLIPの複数画像範囲・写真/イラスト説明文の総合照合が完了しました。",
      resultCount: report.topJapanLandmarks.length,
      modelsUsed: report.modelsUsed
    });
    return report;
  } finally {
    if (ownsClip) await releasePublicLandmarkClassifier();
    if (ownsSiglip) await releasePublicLandmarkSiglipClassifier();
  }
}
