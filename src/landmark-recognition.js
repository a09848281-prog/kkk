import {
  loadPublicLandmarkClassifier,
  releasePublicLandmarkClassifier,
  isJapanCoordinate
} from "./landmark-engine.js?v=0.16.0";

export const LANDMARK_RECOGNITION_VERSION = "0.16.0";
export const LANDMARK_PROMPT_MODES = Object.freeze([
  { id: "photograph", template: "A photograph of {}." },
  { id: "illustration", template: "An illustration or drawing of {}." }
]);

export const LANDMARK_NEGATIVE_LABELS = Object.freeze([
  { id: "__generic-tower", label: "an ordinary telecommunications mast with no distinctive observation deck" },
  { id: "__generic-skyscraper", label: "a generic modern glass office skyscraper" },
  { id: "__generic-castle", label: "a generic Japanese castle with layered tiled roofs" },
  { id: "__generic-temple", label: "a generic Buddhist temple or shrine building" },
  { id: "__generic-mountain", label: "a generic mountain landscape without a distinctive named landmark" },
  { id: "__generic-city", label: "a generic Japanese city street with buildings and traffic" }
]);

function safeText(value, maxLength = 280) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, maxLength);
}

export function buildLandmarkCandidates(landmarks) {
  const seen = new Set();
  const records = [];
  for (const item of Array.isArray(landmarks) ? landmarks : []) {
    if (!item || typeof item.id !== "string" || typeof item.name !== "string") continue;
    if (!Number.isFinite(Number(item.lat)) || !Number.isFinite(Number(item.lon))) continue;
    const id = safeText(item.id, 100);
    const label = safeText(item.visualPrompt || item.query || item.name, 280);
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    records.push({
      id,
      name: safeText(item.name, 100),
      region: safeText(item.region, 100),
      lat: Number(item.lat),
      lon: Number(item.lon),
      label,
      aliases: Array.isArray(item.aliases) ? item.aliases.map((alias) => safeText(alias, 100)).filter(Boolean) : [],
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
      aliases: [],
      inJapan: false,
      isNegative: true
    }))
  ];
}

function normalizeClassifierRows(output) {
  const rows = Array.isArray(output) ? output : output ? [output] : [];
  return rows.flatMap((row) => {
    const label = safeText(row?.label, 280);
    const score = Number(row?.score);
    return label && Number.isFinite(score) && score >= 0 && score <= 1
      ? [{ label, score }] : [];
  }).sort((a, b) => b.score - a.score);
}

export function combineLandmarkPromptResults(candidates, photographRows, illustrationRows) {
  const byLabel = new Map(candidates.map((candidate) => [candidate.label, candidate]));
  const photograph = normalizeClassifierRows(photographRows);
  const illustration = normalizeClassifierRows(illustrationRows);
  const photographRank = new Map(photograph.map((item, index) => [item.label, index + 1]));
  const illustrationRank = new Map(illustration.map((item, index) => [item.label, index + 1]));
  const scores = new Map();

  for (const candidate of candidates) {
    const photo = photograph.find((item) => item.label === candidate.label)?.score ?? null;
    const drawing = illustration.find((item) => item.label === candidate.label)?.score ?? null;
    if (photo === null && drawing === null) continue;
    const bestScore = Math.max(photo ?? -1, drawing ?? -1);
    const winningStyle = photo === null ? "illustration"
      : drawing === null ? "photograph"
        : photo >= drawing ? "photograph" : "illustration";
    scores.set(candidate.id, {
      ...candidate,
      photographScore: photo,
      illustrationScore: drawing,
      score: bestScore,
      winningStyle,
      photographRank: photographRank.get(candidate.label) ?? null,
      illustrationRank: illustrationRank.get(candidate.label) ?? null,
      crossPromptAgreement: (photographRank.get(candidate.label) ?? Infinity) <= 3
        && (illustrationRank.get(candidate.label) ?? Infinity) <= 3
    });
  }

  const allRanked = [...scores.values()].sort((a, b) => b.score - a.score);
  const japanRanked = allRanked.filter((item) => item.inJapan && !item.isNegative);
  const outsideOrGenericRanked = allRanked.filter((item) => !item.inJapan || item.isNegative);
  const top = japanRanked[0] || null;
  const second = japanRanked[1] || null;
  const margin = top ? top.score - (second?.score ?? 0) : null;
  const overallTop = allRanked[0] || null;
  const winsOverall = Boolean(top && overallTop?.id === top.id);
  const overallPhotographTop = photograph[0] ? byLabel.get(photograph[0].label) || null : null;
  const overallIllustrationTop = illustration[0] ? byLabel.get(illustration[0].label) || null : null;

  return {
    status: japanRanked.length ? "complete" : "no-japan-landmark",
    candidateCount: japanRanked.length,
    scoredLabelCount: allRanked.length,
    promptModes: LANDMARK_PROMPT_MODES.map((mode) => mode.id),
    topJapanLandmarks: japanRanked.slice(0, 5).map((item, index) => ({
      ...item,
      rank: index + 1
    })),
    topOutsideOrGeneric: outsideOrGenericRanked.slice(0, 3).map((item, index) => ({
      ...item,
      rank: index + 1
    })),
    bestJapanLandmark: top ? {
      id: top.id,
      name: top.name,
      region: top.region,
      lat: top.lat,
      lon: top.lon,
      sourceUrl: top.sourceUrl || "",
      score: top.score,
      photographScore: top.photographScore,
      illustrationScore: top.illustrationScore,
      margin,
      crossPromptAgreement: top.crossPromptAgreement,
      winsOverall,
      overallTopId: overallTop?.id || null,
      overallTopName: overallTop?.name || "",
      requiresReview: !winsOverall || !top.crossPromptAgreement,
      winningStyle: top.winningStyle,
      photographRank: top.photographRank,
      illustrationRank: top.illustrationRank,
      // This is a relative CLIP score, not a calibrated probability or GPS accuracy.
      scoreMeaning: "同じ候補集合内の相対的な画像・文章一致スコア"
    } : null,
    styleTopAgreement: Boolean(overallPhotographTop && overallIllustrationTop
      && overallPhotographTop.id === overallIllustrationTop.id),
    overallTop: overallTop ? { id: overallTop.id, name: overallTop.name, isNegative: Boolean(overallTop.isNegative) } : null,
    note: "CLIPは画像と説明文の意味的一致を比較します。スコアは確率・実際の撮影地点・測位誤差ではありません。海外ランドマークまたは一般物体ラベルが国内候補より上位の場合は国内候補を断定せず、曖昧として確認してください。イラストは画風差も残るため上位候補を必ず確認してください。"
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

function makeLetterboxedCanvas(source, size = 336) {
  if (!source || !Number.isFinite(Number(source.width)) || !Number.isFinite(Number(source.height))
    || source.width < 1 || source.height < 1) {
    throw new TypeError("ランドマーク認識用の画像サイズが不正です。");
  }
  if (typeof document === "undefined") return source;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return source;
  context.fillStyle = "#808080";
  context.fillRect(0, 0, size, size);
  const scale = Math.min(size / source.width, size / source.height);
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const x = Math.round((size - width) / 2);
  const y = Math.round((size - height) / 2);
  context.drawImage(source, x, y, width, height);
  return canvas;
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

  let classifier = options.classifier || null;
  const ownsClassifier = !classifier;
  try {
    if (!classifier) {
      onProgress({
        status: "landmark-model",
        message: "追加ランドマーク認識AI CLIP Q4 CPU（画像189 MB＋文章126 MB、合計約315 MB）を準備中…"
      });
      classifier = await loadPublicLandmarkClassifier(onProgress);
    }
    if (typeof classifier !== "function") {
      throw new TypeError("ランドマーク認識パイプラインが呼び出し可能ではありません。");
    }

    const image = typeof options.prepareImage === "function"
      ? await options.prepareImage(canvas)
      : makeLetterboxedCanvas(canvas);
    const labels = candidates.map((item) => item.label);
    const styleResults = {};
    for (let index = 0; index < LANDMARK_PROMPT_MODES.length; index++) {
      const mode = LANDMARK_PROMPT_MODES[index];
      onProgress({
        status: "landmark-classification",
        message: (mode.id === "photograph" ? "写真向け" : "イラスト向け")
          + "の説明文でランドマークを比較中… " + (index + 1) + " / " + LANDMARK_PROMPT_MODES.length
      });
      const output = await withRecognitionTimeout(
        classifier(image, labels, { hypothesis_template: mode.template }),
        Number.isFinite(options.inferenceTimeoutMs)
          ? Math.max(10000, Math.min(180000, options.inferenceTimeoutMs)) : 90000,
        (mode.id === "photograph" ? "写真" : "イラスト")
          + "ランドマーク照合がタイムアウトしました。"
      );
      styleResults[mode.id] = normalizeClassifierRows(output);
    }

    const report = combineLandmarkPromptResults(
      candidates,
      styleResults.photograph,
      styleResults.illustration
    );
    report.version = LANDMARK_RECOGNITION_VERSION;
    report.modelId = "Xenova/clip-vit-base-patch32";
    report.modelDtype = "q4";
    report.device = "wasm";
    report.estimatedModelWeightsMB = 315;
    report.warnings = [];
    if (report.status !== "complete") {
      report.warnings.push("日本国内ランドマークの上位一致を得られませんでした。GeoCLIPの位置候補はそのまま保持します。");
    }
    onProgress({
      status: "landmark-complete",
      message: "写真・イラストの両テンプレートによるランドマーク照合が完了しました。",
      resultCount: report.topJapanLandmarks.length
    });
    return report;
  } finally {
    if (ownsClassifier && options.keepModel !== true) {
      await releasePublicLandmarkClassifier();
    }
  }
}
