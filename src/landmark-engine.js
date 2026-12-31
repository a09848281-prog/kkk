import { fetchWithRetry, fetchJsonWithRetry, retryOperation } from "./network.js?v=0.23.0";

let geoModelsPromise;
let transformersModulePromise;
let galleryPromise;
let dinoVprPromise;
let publicLandmarkClassifierPromise;
let publicLandmarkSiglipClassifierPromise;
const TRANSFORMERS_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1",
  "https://esm.sh/@huggingface/transformers@3.8.1?bundle",
  "https://unpkg.com/@huggingface/transformers@3.8.1"
];
const MODEL_ID = "Xenova/geoclip-large-patch14";
const DINO_VPR_MODEL_ID = "onnx-community/dinov2-small-ONNX";
const STREETCLIP_MODEL_ID = "onnx-community/StreetCLIP-ONNX";
const ALLOW_NONCOMMERCIAL_MODELS = false;
const JAPAN_PREFECTURE_CHOICES = Object.freeze([
  { name: "北海道", label: "Sapporo, Hokkaido, Japan", lat: 43.0618, lon: 141.3545 },
  { name: "青森県", label: "Aomori, Aomori, Japan", lat: 40.8244, lon: 140.74 },
  { name: "岩手県", label: "Morioka, Iwate, Japan", lat: 39.7036, lon: 141.1527 },
  { name: "宮城県", label: "Sendai, Miyagi, Japan", lat: 38.2682, lon: 140.8694 },
  { name: "秋田県", label: "Akita, Akita, Japan", lat: 39.7186, lon: 140.1024 },
  { name: "山形県", label: "Yamagata, Yamagata, Japan", lat: 38.2404, lon: 140.3633 },
  { name: "福島県", label: "Fukushima, Fukushima, Japan", lat: 37.7503, lon: 140.4676 },
  { name: "茨城県", label: "Mito, Ibaraki, Japan", lat: 36.3418, lon: 140.4468 },
  { name: "栃木県", label: "Utsunomiya, Tochigi, Japan", lat: 36.5657, lon: 139.8836 },
  { name: "群馬県", label: "Maebashi, Gunma, Japan", lat: 36.3911, lon: 139.0608 },
  { name: "埼玉県", label: "Saitama, Saitama, Japan", lat: 35.8569, lon: 139.6489 },
  { name: "千葉県", label: "Chiba, Chiba, Japan", lat: 35.6073, lon: 140.1063 },
  { name: "東京都", label: "Tokyo, Tokyo, Japan", lat: 35.6895, lon: 139.6917 },
  { name: "神奈川県", label: "Yokohama, Kanagawa, Japan", lat: 35.4478, lon: 139.6425 },
  { name: "新潟県", label: "Niigata, Niigata, Japan", lat: 37.9026, lon: 139.0236 },
  { name: "富山県", label: "Toyama, Toyama, Japan", lat: 36.6953, lon: 137.2113 },
  { name: "石川県", label: "Kanazawa, Ishikawa, Japan", lat: 36.5947, lon: 136.6256 },
  { name: "福井県", label: "Fukui, Fukui, Japan", lat: 36.0652, lon: 136.2216 },
  { name: "山梨県", label: "Kofu, Yamanashi, Japan", lat: 35.6642, lon: 138.5684 },
  { name: "長野県", label: "Nagano, Nagano, Japan", lat: 36.6513, lon: 138.181 },
  { name: "岐阜県", label: "Gifu, Gifu, Japan", lat: 35.4233, lon: 136.7607 },
  { name: "静岡県", label: "Shizuoka, Shizuoka, Japan", lat: 34.9756, lon: 138.3828 },
  { name: "愛知県", label: "Nagoya, Aichi, Japan", lat: 35.1802, lon: 136.9066 },
  { name: "三重県", label: "Tsu, Mie, Japan", lat: 34.7303, lon: 136.5086 },
  { name: "滋賀県", label: "Otsu, Shiga, Japan", lat: 35.0045, lon: 135.8686 },
  { name: "京都府", label: "Kyoto, Kyoto, Japan", lat: 35.0116, lon: 135.7681 },
  { name: "大阪府", label: "Osaka, Osaka, Japan", lat: 34.6863, lon: 135.52 },
  { name: "兵庫県", label: "Kobe, Hyogo, Japan", lat: 34.6913, lon: 135.183 },
  { name: "奈良県", label: "Nara, Nara, Japan", lat: 34.6851, lon: 135.8048 },
  { name: "和歌山県", label: "Wakayama, Wakayama, Japan", lat: 34.226, lon: 135.1675 },
  { name: "鳥取県", label: "Tottori, Tottori, Japan", lat: 35.5039, lon: 134.2377 },
  { name: "島根県", label: "Matsue, Shimane, Japan", lat: 35.4723, lon: 133.0505 },
  { name: "岡山県", label: "Okayama, Okayama, Japan", lat: 34.6618, lon: 133.9344 },
  { name: "広島県", label: "Hiroshima, Hiroshima, Japan", lat: 34.3853, lon: 132.4553 },
  { name: "山口県", label: "Yamaguchi, Yamaguchi, Japan", lat: 34.1861, lon: 131.4705 },
  { name: "徳島県", label: "Tokushima, Tokushima, Japan", lat: 34.0658, lon: 134.5593 },
  { name: "香川県", label: "Takamatsu, Kagawa, Japan", lat: 34.3401, lon: 134.0434 },
  { name: "愛媛県", label: "Matsuyama, Ehime, Japan", lat: 33.8416, lon: 132.7657 },
  { name: "高知県", label: "Kochi, Kochi, Japan", lat: 33.5597, lon: 133.5311 },
  { name: "福岡県", label: "Fukuoka, Fukuoka, Japan", lat: 33.5904, lon: 130.4017 },
  { name: "佐賀県", label: "Saga, Saga, Japan", lat: 33.2494, lon: 130.2988 },
  { name: "長崎県", label: "Nagasaki, Nagasaki, Japan", lat: 32.7503, lon: 129.8777 },
  { name: "熊本県", label: "Kumamoto, Kumamoto, Japan", lat: 32.8031, lon: 130.7079 },
  { name: "大分県", label: "Oita, Oita, Japan", lat: 33.2382, lon: 131.6126 },
  { name: "宮崎県", label: "Miyazaki, Miyazaki, Japan", lat: 31.9077, lon: 131.4202 },
  { name: "鹿児島県", label: "Kagoshima, Kagoshima, Japan", lat: 31.5602, lon: 130.5581 },
  { name: "沖縄県", label: "Naha, Okinawa, Japan", lat: 26.2124, lon: 127.6809 }
]);
const PROCESSOR_ID = "openai/clip-vit-large-patch14";
const GALLERY_URL = "https://huggingface.co/Xenova/geoclip-large-patch14/resolve/main/gps_gallery/coordinates_100K.json";
const MODEL_WEIGHT_ESTIMATE_MB = 189.5;
const LOGIT_SCALE = Math.exp(3.681034803390503);
function getCoordinateBatchSize() {
  if (typeof navigator === "undefined") return 1024;
  const userAgent = String(navigator.userAgent || "");
  const isAppleMobile = /iPad|iPhone|iPod/i.test(userAgent)
    || (navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints) > 1);
  const memory = Number(navigator.deviceMemory) || 4;
  return isAppleMobile || memory <= 4 ? 512 : memory >= 8 ? 2048 : 1024;
}

function createPredictionDeadlineError(stage = "解析") {
  const error = new Error(stage + "が高速解析の時間上限に到達しました。AIデータの初回準備後に再実行してください。");
  error.name = "PredictionDeadlineError";
  error.code = "ANALYSIS_DEADLINE";
  return error;
}

function assertPredictionDeadline(deadlineAt, stage = "解析") {
  if (Number.isFinite(deadlineAt) && Date.now() >= deadlineAt) {
    throw createPredictionDeadlineError(stage);
  }
}

async function awaitPredictionTask(promise, deadlineAt, stage) {
  if (!Number.isFinite(deadlineAt)) return promise;
  const remaining = deadlineAt - Date.now();
  if (remaining <= 100) throw createPredictionDeadlineError(stage);
  return withTimeout(promise, remaining, stage + "が高速解析の時間上限に到達しました。");
}

/** Deterministically retains points across occupied half-degree geographic cells. */
export function sampleSpatiallyDistributedCoordinates(points, limit = 2000) {
  if (!Array.isArray(points) || !points.length) return [];
  const maximum = Math.max(1, Math.min(points.length, Math.floor(Number(limit) || 2000)));
  if (points.length <= maximum) return points.slice();
  const buckets = new Map();
  for (const point of points) {
    if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) continue;
    const key = Math.floor(point.lat * 2) + ":" + Math.floor(point.lon * 2);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(point);
  }
  const groups = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
  const selected = [];
  for (let round = 0; selected.length < maximum; round++) {
    let added = false;
    for (const group of groups) {
      if (group[round]) {
        selected.push(group[round]);
        added = true;
        if (selected.length >= maximum) break;
      }
    }
    if (!added) break;
  }
  return selected;
}

export async function loadLandmarks() {
  const items = await fetchJsonWithRetry(new URL("../data/landmarks.json?v=0.23.0", import.meta.url),
    { cache: "force-cache" }, { attempts: 3, timeoutMs: 20000, baseDelayMs: 400, maxDelayMs: 1800 });
  if (!Array.isArray(items)) throw new Error("ランドマークデータの形式が正しくありません。");
  return items.filter((item) => item && typeof item.id === "string"
    && typeof item.name === "string" && typeof item.region === "string"
    && Number.isFinite(item.lat) && Number.isFinite(item.lon)
    && item.lat >= -90 && item.lat <= 90 && item.lon >= -180 && item.lon <= 180);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    })
  ]).finally(() => clearTimeout(timer));
}

function progress(onProgress, status, message, extra = {}) {
  onProgress({ status, message, ...extra });
}

async function importTransformers(onProgress) {
  if (transformersModulePromise) return transformersModulePromise;
  transformersModulePromise = (async () => {
    const failures = [];
    for (const source of TRANSFORMERS_SOURCES) {
      try {
        progress(onProgress, "runtime", "Transformers.js 3.8.1を取得中: " + new URL(source).host);
        const module = await withTimeout(import(source), 12000,
          "Transformers.jsの取得が12秒でタイムアウトしました: " + new URL(source).host);
        const required = ["AutoModel", "AutoProcessor", "RawImage", "Tensor"];
        const missing = required.filter((key) => !module[key]);
        if (missing.length) throw new Error("必要なAI APIがありません: " + missing.join(", "));
        return module;
      } catch (error) {
        failures.push(source + ": " + (error?.message || String(error)));
      }
    }
    throw new Error("AIランタイムの取得に失敗しました。CDN・通信制限・コンテンツブロッカーを確認してください。 "
      + failures.join(" | "));
  })().catch((error) => { transformersModulePromise = null; throw error; });
  return transformersModulePromise;
}

function configureRuntime(env) {
  env.allowRemoteModels = true;
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.useWasmCache = true;
  if (env.backends?.onnx?.wasm) {
    // A single thread is the safest setting on iPad Safari and GitHub Pages
    // where SharedArrayBuffer may not be enabled by cross-origin isolation.
    env.backends.onnx.wasm.numThreads = 1;
  }

  env.fetch = (input, options = {}) => fetchWithRetry(input, options, {
    attempts: 4, timeoutMs: 60000, baseDelayMs: 800, maxDelayMs: 8000
  });
}

function modelProgress(onProgress, modelName) {
  return (info) => {
    onProgress({
      status: info?.status || "loading",
      file: info?.file || modelName,
      name: info?.name || modelName,
      progress: Number.isFinite(info?.progress) ? info.progress : null,
      loaded: Number.isFinite(info?.loaded) ? info.loaded : null,
      total: Number.isFinite(info?.total) ? info.total : null,
      message: info?.message || ""
    });
  };
}

export async function loadGeoClipModels(onProgress = () => {}) {
  if (geoModelsPromise) return geoModelsPromise;

  geoModelsPromise = (async () => {
    const transformers = await importTransformers(onProgress);
    const { AutoModel, AutoProcessor, RawImage, Tensor, env } = transformers;
    configureRuntime(env);

    progress(onProgress, "runtime", "GeoCLIPの画像処理設定を準備中…");
    const processor = await retryOperation(() => withTimeout(
      AutoProcessor.from_pretrained(PROCESSOR_ID),
      120000,
      "CLIP画像プロセッサーの取得が2分でタイムアウトしました。"
    ), {
      attempts: 3, baseDelayMs: 1200, maxDelayMs: 6000,
      onRetry: ({ attempt, delayMs }) => progress(onProgress, "retry",
        "CLIP画像プロセッサーの通信が不安定です。再取得します（" + (attempt + 1) + "/3、" + Math.ceil(delayMs / 1000) + "秒後）。")
    });

    let visionModel;
    let locationModel;
    try {
      progress(onProgress, "runtime", "GeoCLIP画像モデル BnB4（約180 MB）を取得・初期化中…");
      visionModel = await retryOperation(() => withTimeout(
        AutoModel.from_pretrained(MODEL_ID, {
          model_file_name: "vision_model",
          dtype: "bnb4",
          device: "wasm",
          progress_callback: modelProgress(onProgress, "vision_model_bnb4.onnx")
        }),
        900000,
        "GeoCLIP画像モデルの取得・初期化が15分でタイムアウトしました。"
      ), {
        attempts: 3, baseDelayMs: 2000, maxDelayMs: 10000,
        onRetry: ({ attempt, delayMs, error }) => progress(onProgress, "retry",
          "画像モデルの受信が途中で失敗しました。モデルファイルを最初から再取得します（"
          + (attempt + 1) + "/3、" + Math.ceil(delayMs / 1000) + "秒後）。"
          + (error?.message ? " " + error.message : ""))
      });

      progress(onProgress, "runtime", "GeoCLIP GPS座標モデル UINT8（約9.5 MB）を取得・初期化中…");
      locationModel = await retryOperation(() => withTimeout(
        AutoModel.from_pretrained(MODEL_ID, {
          model_file_name: "location_model",
          dtype: "uint8",
          device: "wasm",
          progress_callback: modelProgress(onProgress, "location_model_uint8.onnx")
        }),
        300000,
        "GeoCLIP座標モデルの取得・初期化が5分でタイムアウトしました。"
      ), {
        attempts: 3, baseDelayMs: 1000, maxDelayMs: 5000,
        onRetry: ({ attempt, delayMs }) => progress(onProgress, "retry",
          "GPS座標モデルの通信を再試行します（" + (attempt + 1) + "/3、" + Math.ceil(delayMs / 1000) + "秒後）。")
      });

      progress(onProgress, "ready", "GeoCLIP BnB4 + UINT8 / WASM の準備完了（モデル重み合計 約190 MB）", {
        modelId: MODEL_ID,
        modelWeightEstimateMB: MODEL_WEIGHT_ESTIMATE_MB,
        device: "wasm"
      });
      return { visionModel, locationModel, processor, RawImage, Tensor, device: "wasm", modelId: MODEL_ID };
    } catch (error) {
      try { await visionModel?.dispose?.(); } catch { /* ignored */ }
      try { await locationModel?.dispose?.(); } catch { /* ignored */ }
      throw error;
    }
  })().catch((error) => {
    geoModelsPromise = null;
    throw error;
  });

  return geoModelsPromise;
}

export function assessPhotoInformation(canvas) {
  if (!canvas || !canvas.width || !canvas.height) {
    return { usable: false, reason: "画像なし", lumaStdDev: 0, edgeDensity: 0 };
  }
  const sample = document.createElement("canvas");
  sample.width = 96;
  sample.height = 96;
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) return { usable: true, reason: "Canvas検査不可", lumaStdDev: 0, edgeDensity: 1 };
  context.drawImage(canvas, 0, 0, 96, 96);
  const rgba = context.getImageData(0, 0, 96, 96).data;
  const gray = new Uint8Array(96 * 96);
  let sum = 0;
  for (let index = 0, pixel = 0; index < rgba.length; index += 4, pixel++) {
    const value = Math.round(0.299 * rgba[index] + 0.587 * rgba[index + 1] + 0.114 * rgba[index + 2]);
    gray[pixel] = value;
    sum += value;
  }
  const mean = sum / gray.length;
  let variance = 0, edgeCount = 0, count = 0;
  for (let y = 1; y < 95; y++) {
    for (let x = 1; x < 95; x++) {
      const index = y * 96 + x;
      const dx = Math.abs(gray[index + 1] - gray[index - 1]);
      const dy = Math.abs(gray[index + 96] - gray[index - 96]);
      if (dx + dy > 54) edgeCount++;
      count++;
    }
  }
  for (const value of gray) variance += (value - mean) ** 2;
  const lumaStdDev = Math.sqrt(variance / gray.length);
  const edgeDensity = edgeCount / Math.max(1, count);
  const usable = lumaStdDev >= 7.5 && edgeDensity >= 0.008;
  return {
    usable,
    reason: usable ? "視覚情報あり" : "ほぼ単色、ぼけ、または低情報画像",
    lumaStdDev: Number(lumaStdDev.toFixed(2)),
    edgeDensity: Number(edgeDensity.toFixed(4))
  };
}


export async function loadDinoVprModel(onProgress = () => {}) {
  if (dinoVprPromise) return dinoVprPromise;
  dinoVprPromise = (async () => {
    const transformers = await importTransformers(onProgress);
    if (typeof transformers.pipeline !== "function") {
      throw new Error("Transformers.js image-feature-extraction pipelineが利用できません。");
    }
    configureRuntime(transformers.env);
    progress(onProgress, "dino-runtime", "独立画像照合器 DINOv2-small Q4（約15 MB）を準備中…");
    const extractor = await retryOperation(() => withTimeout(
      transformers.pipeline("image-feature-extraction", DINO_VPR_MODEL_ID, {
        device: "wasm",
        dtype: "q4",
        progress_callback: modelProgress(onProgress, "dinov2_small_q4.onnx")
      }),
      600000,
      "DINOv2-smallの取得・初期化が10分でタイムアウトしました。"
    ), {
      attempts: 2, baseDelayMs: 1800, maxDelayMs: 6000,
      onRetry: ({ attempt }) => progress(onProgress, "retry",
        "DINOv2モデルの取得を再試行します（" + (attempt + 1) + "/2）。")
    });
    progress(onProgress, "dino-ready", "DINOv2-small Q4 / WASMの準備完了。");
    return { extractor, modelId: DINO_VPR_MODEL_ID, device: "wasm" };
  })().catch((error) => {
    dinoVprPromise = null;
    throw error;
  });
  return dinoVprPromise;
}

export const PUBLIC_LANDMARK_CLIP_MODEL_ID = "Xenova/clip-vit-base-patch32";
export const PUBLIC_LANDMARK_CLIP_WEIGHT_ESTIMATE_MB = 189.4;

export async function loadPublicLandmarkClassifier(onProgress = () => {}) {
  if (publicLandmarkClassifierPromise) return publicLandmarkClassifierPromise;
  publicLandmarkClassifierPromise = (async () => {
    const transformers = await importTransformers(onProgress);
    if (typeof transformers.pipeline !== "function") {
      throw new Error("Transformers.js zero-shot-image-classification pipelineがありません。");
    }
    configureRuntime(transformers.env);
    progress(onProgress, "landmark-clip-runtime",
      "独立ランドマーク認識 CLIP Q4 CPU（統合ONNXモデル約189 MB）を準備中…");
    const classifier = await retryOperation(() => withTimeout(
      transformers.pipeline("zero-shot-image-classification", PUBLIC_LANDMARK_CLIP_MODEL_ID, {
        device: "wasm",
        dtype: "q4",
        progress_callback: modelProgress(onProgress, "model_q4.onnx")
      }),
      900000,
      "ランドマーク認識CLIPの取得・初期化が15分でタイムアウトしました。"
    ), {
      attempts: 2,
      baseDelayMs: 2000,
      maxDelayMs: 10000,
      onRetry: ({ attempt, error }) => progress(onProgress, "landmark-clip-retry",
        "CLIPモデルの取得に失敗したため再試行します（" + (attempt + 1) + "/2）。"
        + (error?.message ? " " + error.message : ""))
    });
    progress(onProgress, "landmark-clip-ready",
      "独立ランドマーク認識CLIP Q4 / WASM CPUの準備完了。");
    return classifier;
  })().catch((error) => {
    publicLandmarkClassifierPromise = null;
    throw error;
  });
  return publicLandmarkClassifierPromise;
}

export const PUBLIC_LANDMARK_SIGLIP_MODEL_ID = "Xenova/siglip-base-patch16-224";
export const PUBLIC_LANDMARK_SIGLIP_WEIGHT_ESTIMATE_MB = 218;

export async function loadPublicLandmarkSiglipClassifier(onProgress = () => {}) {
  if (publicLandmarkSiglipClassifierPromise) return publicLandmarkSiglipClassifierPromise;
  publicLandmarkSiglipClassifierPromise = (async () => {
    const transformers = await importTransformers(onProgress);
    if (typeof transformers.pipeline !== "function") {
      throw new Error("Transformers.js zero-shot-image-classification pipelineがありません。");
    }
    configureRuntime(transformers.env);
    progress(onProgress, "landmark-siglip-runtime",
      "第2ランドマーク認識器 SigLIP Q4 CPU（約218 MB）を準備中…");
    const classifier = await retryOperation(() => withTimeout(
      transformers.pipeline("zero-shot-image-classification", PUBLIC_LANDMARK_SIGLIP_MODEL_ID, {
        device: "wasm",
        dtype: "q4",
        progress_callback: modelProgress(onProgress, "model_q4.onnx")
      }),
      900000,
      "SigLIPランドマーク認識モデルの取得・初期化が15分でタイムアウトしました。"
    ), {
      attempts: 2,
      baseDelayMs: 2000,
      maxDelayMs: 10000,
      onRetry: ({ attempt, error }) => progress(onProgress, "landmark-siglip-retry",
        "SigLIPモデルの取得を再試行します（" + (attempt + 1) + "/2）。"
        + (error?.message ? " " + error.message : ""))
    });
    progress(onProgress, "landmark-siglip-ready",
      "第2ランドマーク認識器 SigLIP Q4 / WASM CPUの準備完了。");
    return classifier;
  })().catch((error) => {
    publicLandmarkSiglipClassifierPromise = null;
    throw error;
  });
  return publicLandmarkSiglipClassifierPromise;
}

export async function releasePublicLandmarkSiglipClassifier() {
  const promise = publicLandmarkSiglipClassifierPromise;
  publicLandmarkSiglipClassifierPromise = null;
  if (!promise) return;
  try {
    const classifier = await promise;
    await classifier?.dispose?.();
  } catch {
    // A failed model load has no live pipeline to dispose.
  }
}

export async function releasePublicLandmarkClassifier() {
  const promise = publicLandmarkClassifierPromise;
  publicLandmarkClassifierPromise = null;
  if (!promise) return;
  try {
    const classifier = await promise;
    await classifier?.dispose?.();
  } catch {
    // A failed load has no live pipeline to dispose.
  }
}

export function poolDinoVprFeatures(output) {
  const data = output?.data;
  const dims = Array.isArray(output?.dims) ? output.dims : [];
  if (!data?.length || !dims.length) throw new Error("DINOv2特徴テンソルが空です。");
  const columns = Number(dims[dims.length - 1]);
  const rows = dims.length >= 3 ? Number(dims[dims.length - 2]) : 1;
  if (!Number.isInteger(columns) || columns < 1 || !Number.isInteger(rows)
    || rows < 1 || data.length < rows * columns) {
    throw new Error("DINOv2特徴テンソルのshapeが不正です: " + JSON.stringify(dims));
  }
  // Mean-pool patch tokens and skip the first CLS token when present.
  const startRow = rows > 1 ? 1 : 0;
  const tokenCount = rows - startRow;
  const pooled = new Float32Array(columns);
  for (let row = startRow; row < rows; row++) {
    const offset = row * columns;
    for (let column = 0; column < columns; column++) {
      pooled[column] += Number(data[offset + column]) / tokenCount;
    }
  }
  return normalizeEmbedding(pooled);
}

export function dinoPatchFeaturesFromTensor(output) {
  const data = output?.data;
  const dims = Array.isArray(output?.dims) ? output.dims.map(Number) : [];
  if (!data?.length || dims.length < 3 || dims[0] !== 1) {
    throw new Error("DINOv2局所特徴テンソルのshapeが不正です: " + JSON.stringify(dims));
  }
  const tokenRows = dims[dims.length - 2];
  const columns = dims[dims.length - 1];
  if (!Number.isInteger(tokenRows) || !Number.isInteger(columns) || tokenRows < 5 || columns < 8
    || data.length < tokenRows * columns) {
    throw new Error("DINOv2局所特徴テンソルの要素数が不正です。");
  }
  const withoutCls = Math.round(Math.sqrt(tokenRows - 1)) ** 2 === tokenRows - 1;
  const startRow = withoutCls ? 1 : 0;
  const tokenCount = tokenRows - startRow;
  const sourceGrid = Math.round(Math.sqrt(tokenCount));
  if (sourceGrid * sourceGrid !== tokenCount) {
    throw new Error("DINOv2パッチ数が正方格子ではありません: " + tokenCount);
  }

  const normalized = new Float32Array(tokenCount * columns);
  for (let row = 0; row < tokenCount; row++) {
    const sourceOffset = (row + startRow) * columns;
    const targetOffset = row * columns;
    let normSquared = 0;
    for (let column = 0; column < columns; column++) {
      const value = Number(data[sourceOffset + column]);
      if (!Number.isFinite(value)) throw new Error("DINOv2局所特徴に不正な数値があります。");
      normalized[targetOffset + column] = value;
      normSquared += value * value;
    }
    const norm = Math.sqrt(normSquared);
    if (norm > 1e-12) {
      for (let column = 0; column < columns; column++) normalized[targetOffset + column] /= norm;
    }
  }

  // Compress high-resolution patch grids to at most 8x8 by averaging
  // neighboring normalized patches. This reduces pairwise matching cost
  // by 16x for a 16x16 DINOv2 grid on mobile CPUs.
  const targetGrid = sourceGrid > 8 && sourceGrid % 8 === 0 ? 8 : sourceGrid;
  if (targetGrid === sourceGrid) {
    return { features: normalized, rows: tokenCount, columns, gridSize: sourceGrid };
  }
  const factor = sourceGrid / targetGrid;
  const rows = targetGrid * targetGrid;
  const features = new Float32Array(rows * columns);
  for (let y = 0; y < targetGrid; y++) {
    for (let x = 0; x < targetGrid; x++) {
      const targetOffset = (y * targetGrid + x) * columns;
      let normSquared = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const sourceRow = (y * factor + dy) * sourceGrid + (x * factor + dx);
          const sourceOffset = sourceRow * columns;
          for (let column = 0; column < columns; column++) {
            features[targetOffset + column] += normalized[sourceOffset + column] / (factor * factor);
          }
        }
      }
      for (let column = 0; column < columns; column++) {
        const value = features[targetOffset + column];
        normSquared += value * value;
      }
      const norm = Math.sqrt(normSquared);
      if (norm > 1e-12) {
        for (let column = 0; column < columns; column++) features[targetOffset + column] /= norm;
      }
    }
  }
  return { features, rows, columns, gridSize: targetGrid };
}

function medianNumber(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function solveLinear3(matrix, vector) {
  const rows = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (!Number.isFinite(rows[pivot][column]) || Math.abs(rows[pivot][column]) < 1e-10) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let j = column; j < 4; j++) rows[column][j] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let j = column; j < 4; j++) rows[row][j] -= factor * rows[column][j];
    }
  }
  const result = rows.map((row) => row[3]);
  return result.every(Number.isFinite) ? result : null;
}

function fitAffinePatchTransform(points) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const normal = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rightX = [0, 0, 0];
  const rightY = [0, 0, 0];
  for (const point of points) {
    const row = [point.rx, point.ry, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) normal[i][j] += row[i] * row[j];
      rightX[i] += row[i] * point.qx;
      rightY[i] += row[i] * point.qy;
    }
  }
  const x = solveLinear3(normal, rightX);
  const y = solveLinear3(normal, rightY);
  if (!x || !y) return null;
  const determinant = x[0] * y[1] - x[1] * y[0];
  const scale = Math.sqrt(Math.abs(determinant));
  if (!Number.isFinite(scale) || scale < 0.18 || scale > 5) return null;
  return {
    a: x[0], b: x[1], c: x[2],
    d: y[0], e: y[1], f: y[2],
    determinant,
    scale
  };
}

function patchTransformResidual(transform, point) {
  const predictedX = transform.a * point.rx + transform.b * point.ry + transform.c;
  const predictedY = transform.d * point.rx + transform.e * point.ry + transform.f;
  return Math.hypot(predictedX - point.qx, predictedY - point.qy);
}

function patchCoverage(points) {
  const covered = new Set();
  for (const point of points) {
    const x = Math.max(0, Math.min(3, Math.floor(point.qx * 4)));
    const y = Math.max(0, Math.min(3, Math.floor(point.qy * 4)));
    covered.add(y * 4 + x);
  }
  return Number((covered.size / 16).toFixed(3));
}

function estimateTranslationPatchGeometry(points, tolerance) {
  if (!points.length) return { inliers: [], dx: 0, dy: 0, residual: 1 };
  const dx = points.map((point) => point.qx - point.rx);
  const dy = points.map((point) => point.qy - point.ry);
  const offsetX = medianNumber(dx);
  const offsetY = medianNumber(dy);
  const inliers = points.filter((point) =>
    Math.hypot((point.qx - point.rx) - offsetX, (point.qy - point.ry) - offsetY) <= tolerance
  );
  const residual = inliers.length
    ? inliers.reduce((sum, point) =>
        sum + Math.hypot((point.qx - point.rx) - offsetX, (point.qy - point.ry) - offsetY), 0
      ) / inliers.length
    : 1;
  return { inliers, dx: offsetX, dy: offsetY, residual };
}

export function estimatePatchGeometricConsistency(matches, options = {}) {
  const points = (Array.isArray(matches) ? matches : []).filter((point) =>
    Number.isFinite(point?.qx) && Number.isFinite(point?.qy)
    && Number.isFinite(point?.rx) && Number.isFinite(point?.ry)
    && point.qx >= 0 && point.qx <= 1 && point.qy >= 0 && point.qy <= 1
    && point.rx >= 0 && point.rx <= 1 && point.ry >= 0 && point.ry <= 1
  );
  const tolerance = Math.max(0.04, Math.min(0.28, Number(options.spatialTolerance) || 0.13));
  if (points.length < 4) {
    const fallback = estimateTranslationPatchGeometry(points, tolerance);
    return {
      model: "translation",
      matches: points.length,
      inliers: fallback.inliers,
      coverage: patchCoverage(fallback.inliers),
      residual: fallback.residual,
      offsetX: fallback.dx,
      offsetY: fallback.dy,
      transform: null
    };
  }

  let best = null;
  const maxTrials = 5000;
  let seed = (points.length * 2654435761) >>> 0;
  const nextRandom = (limit) => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed % limit;
  };
  const totalTriples = points.length * (points.length - 1) * (points.length - 2) / 6;
  const trialCount = Math.min(maxTrials, totalTriples);
  const seenTriples = new Set();

  for (let trial = 0; trial < trialCount; trial++) {
    let first, second, third;
    if (totalTriples <= maxTrials) {
      let remaining = trial;
      let found = false;
      for (let i = 0; i < points.length - 2 && !found; i++) {
        const count = (points.length - i - 1) * (points.length - i - 2) / 2;
        if (remaining >= count) { remaining -= count; continue; }
        first = i;
        for (let j = i + 1; j < points.length - 1; j++) {
          const width = points.length - j - 1;
          if (remaining >= width) { remaining -= width; continue; }
          second = j;
          third = j + 1 + remaining;
          found = true;
          break;
        }
      }
      if (!found) continue;
    } else {
      let attempts = 0;
      do {
        first = nextRandom(points.length);
        second = nextRandom(points.length);
        third = nextRandom(points.length);
        attempts++;
      } while ((first === second || first === third || second === third) && attempts < 12);
      if (first === second || first === third || second === third) continue;
      const sorted = [first, second, third].sort((a, b) => a - b);
      first = sorted[0]; second = sorted[1]; third = sorted[2];
      const key = first + ":" + second + ":" + third;
      if (seenTriples.has(key)) continue;
      seenTriples.add(key);
    }

    const transform = fitAffinePatchTransform([points[first], points[second], points[third]]);
    if (!transform) continue;
    const inliers = [];
    let residualSum = 0;
    for (const point of points) {
      const residual = patchTransformResidual(transform, point);
      if (residual <= tolerance) {
        inliers.push(point);
        residualSum += residual;
      }
    }
    const residual = inliers.length ? residualSum / inliers.length : Infinity;
    if (!best || inliers.length > best.inliers.length
      || (inliers.length === best.inliers.length && residual < best.residual)) {
      best = { transform, inliers, residual };
    }
  }

  const minimumInliers = Math.max(4, Math.min(8, Math.ceil(points.length * 0.25)));
  if (!best || best.inliers.length < minimumInliers) {
    const fallback = estimateTranslationPatchGeometry(points, tolerance);
    return {
      model: "translation",
      matches: points.length,
      inliers: fallback.inliers,
      coverage: patchCoverage(fallback.inliers),
      residual: fallback.residual,
      offsetX: fallback.dx,
      offsetY: fallback.dy,
      transform: null
    };
  }

  const refined = fitAffinePatchTransform(best.inliers) || best.transform;
  const inliers = points.filter((point) => patchTransformResidual(refined, point) <= tolerance);
  const offsetX = medianNumber(inliers.map((point) => point.qx - point.rx));
  const offsetY = medianNumber(inliers.map((point) => point.qy - point.ry));
  const residual = inliers.length
    ? inliers.reduce((sum, point) => sum + patchTransformResidual(refined, point), 0) / inliers.length
    : 1;
  return {
    model: "affine-ransac",
    matches: points.length,
    inliers,
    coverage: patchCoverage(inliers),
    residual: Number(residual.toFixed(4)),
    offsetX: Number(offsetX.toFixed(3)),
    offsetY: Number(offsetY.toFixed(3)),
    transform: {
      a: Number(refined.a.toFixed(4)),
      b: Number(refined.b.toFixed(4)),
      c: Number(refined.c.toFixed(4)),
      d: Number(refined.d.toFixed(4)),
      e: Number(refined.e.toFixed(4)),
      f: Number(refined.f.toFixed(4)),
      scale: Number(refined.scale.toFixed(4)),
      determinant: Number(refined.determinant.toFixed(4))
    }
  };
}

export function matchDinoPatchFeatures(query, reference, options = {}) {
  const rowsA = Number(query?.rows) || 0;
  const rowsB = Number(reference?.rows) || 0;
  const columns = Number(query?.columns) || 0;
  const gridA = Number(query?.gridSize) || Math.round(Math.sqrt(rowsA));
  const gridB = Number(reference?.gridSize) || Math.round(Math.sqrt(rowsB));
  const a = query?.features, b = reference?.features;
  if (!a?.length || !b?.length || rowsA < 4 || rowsB < 4
    || columns < 1 || columns !== Number(reference?.columns)
    || a.length < rowsA * columns || b.length < rowsB * columns
    || gridA * gridA !== rowsA || gridB * gridB !== rowsB) {
    return {
      matches: 0, inliers: 0, coverage: 0, similarity: 0,
      geometricConsistency: 0, geometricModel: "none"
    };
  }

  const threshold = Math.max(0.5, Math.min(0.98, Number(options.minSimilarity) || 0.72));
  const bestB = new Int32Array(rowsA);
  const scoreA = new Float32Array(rowsA);
  const bestA = new Int32Array(rowsB);
  const scoreB = new Float32Array(rowsB);
  bestB.fill(-1); bestA.fill(-1); scoreA.fill(-1); scoreB.fill(-1);
  for (let i = 0; i < rowsA; i++) {
    const offsetA = i * columns;
    for (let j = 0; j < rowsB; j++) {
      const offsetB = j * columns;
      let score = 0;
      for (let k = 0; k < columns; k++) score += a[offsetA + k] * b[offsetB + k];
      if (score > scoreA[i]) { scoreA[i] = score; bestB[i] = j; }
      if (score > scoreB[j]) { scoreB[j] = score; bestA[j] = i; }
    }
  }

  const pairs = [];
  for (let i = 0; i < rowsA; i++) {
    const j = bestB[i];
    if (j < 0 || bestA[j] !== i || scoreA[i] < threshold) continue;
    const qx = ((i % gridA) + 0.5) / gridA;
    const qy = (Math.floor(i / gridA) + 0.5) / gridA;
    const rx = ((j % gridB) + 0.5) / gridB;
    const ry = (Math.floor(j / gridB) + 0.5) / gridB;
    pairs.push({ i, j, qx, qy, rx, ry, score: scoreA[i] });
  }
  if (!pairs.length) {
    return {
      matches: 0, inliers: 0, coverage: 0, similarity: 0,
      geometricConsistency: 0, geometricModel: "none"
    };
  }

  const geometry = estimatePatchGeometricConsistency(pairs, options);
  const inliers = geometry.inliers;
  return {
    matches: pairs.length,
    inliers: inliers.length,
    coverage: geometry.coverage,
    similarity: Number((inliers.length / Math.max(1, Math.min(rowsA, rowsB)) * 100).toFixed(2)),
    geometricConsistency: Number((inliers.length / pairs.length).toFixed(3)),
    geometricModel: geometry.model,
    transform: geometry.transform,
    residual: geometry.residual,
    offsetX: geometry.offsetX,
    offsetY: geometry.offsetY
  };
}

export async function extractDinoVprAnalysis(model, canvas) {
  if (!model?.extractor || !canvas || typeof canvas.getContext !== "function") {
    throw new TypeError("DINOv2画像照合に必要なモデルまたはCanvasがありません。");
  }
  const output = await withTimeout(
    model.extractor(canvas),
    120000,
    "DINOv2画像特徴抽出が120秒でタイムアウトしました。"
  );
  const embedding = poolDinoVprFeatures(output);
  let patches = null;
  try { patches = dinoPatchFeaturesFromTensor(output); } catch { /* global vector remains usable */ }
  return { embedding, patches };
}

export async function extractDinoVprEmbedding(model, canvas) {
  return (await extractDinoVprAnalysis(model, canvas)).embedding;
}


export function normalizeStreetClipPredictions(predictions, limit = 4) {
  const byLabel = new Map(JAPAN_PREFECTURE_CHOICES.map((item) => [item.label, item]));
  const rows = Array.isArray(predictions?.[0]) ? predictions[0]
    : Array.isArray(predictions) ? predictions : [];
  const seen = new Set();
  return rows.map((item) => {
    const choice = byLabel.get(String(item?.label || ""));
    const score = Number(item?.score);
    if (!choice || !Number.isFinite(score) || score < 0 || score > 1 || seen.has(choice.name)) return null;
    seen.add(choice.name);
    return { name: choice.name, label: choice.label, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(10, Number(limit) || 4)));
}

export async function classifyJapanPrefectures(imageInput, onProgress = () => {}) {
  const isCanvas = imageInput && typeof imageInput.getContext === "function";
  const isBlob = typeof Blob !== "undefined" && imageInput instanceof Blob;
  if (!isCanvas && !isBlob) throw new TypeError("StreetCLIPにCanvasまたは画像Blobを指定してください。");
  const transformers = await importTransformers(onProgress);
  if (typeof transformers.pipeline !== "function") throw new Error("zero-shot-image-classification pipelineがありません。");
  configureRuntime(transformers.env);
  let classifier = null;
  try {
    progress(onProgress, "runtime", "StreetCLIP Q4F16（約298 MB）で日本47都道府県を判定中…");
    classifier = await retryOperation(() => withTimeout(
      transformers.pipeline("zero-shot-image-classification", STREETCLIP_MODEL_ID, {
        device: "wasm", dtype: "q4f16",
        progress_callback: modelProgress(onProgress, "StreetCLIP model_q4f16.onnx")
      }),
      900000,
      "StreetCLIPモデルの取得・初期化が15分でタイムアウトしました。"
    ), {
      attempts: 2, baseDelayMs: 2500, maxDelayMs: 8000,
      onRetry: ({ attempt }) => progress(onProgress, "retry",
        "StreetCLIPの大容量モデル取得を再試行します（" + (attempt + 1) + "/2）。")
    });
    const output = await withTimeout(
      classifier(imageInput, JAPAN_PREFECTURE_CHOICES.map((item) => item.label)),
      600000,
      "StreetCLIPの47都道府県判定が10分でタイムアウトしました。"
    );
    const predictions = normalizeStreetClipPredictions(output, 4);
    if (!predictions.length) throw new Error("有効な都道府県候補が返りませんでした。");
    progress(onProgress, "streetclip-ready",
      "StreetCLIP地域判定完了: " + predictions.slice(0, 3).map((item) => item.name).join("・"));
    return predictions;
  } finally {
    try { await classifier?.model?.dispose?.(); } catch { /* best-effort release */ }
    try { await classifier?.dispose?.(); } catch { /* best-effort release */ }
    await delay(0);
  }
}

export function normalizeEmbedding(values) {
  if (!values || typeof values.length !== "number" || values.length === 0) {
    throw new Error("AI特徴ベクトルが空です。");
  }
  let normSquared = 0;
  for (let i = 0; i < values.length; i++) {
    const value = Number(values[i]);
    if (!Number.isFinite(value)) throw new Error("AI特徴ベクトルに不正な数値があります。");
    normSquared += value * value;
  }
  const norm = Math.sqrt(normSquared);
  if (!Number.isFinite(norm) || norm < 1e-12) throw new Error("AI特徴ベクトルの大きさが0です。");
  const normalized = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) normalized[i] = Number(values[i]) / norm;
  return normalized;
}

// Kept as a small pure utility for testability and tensor validation.
export function embeddingFromTensor(output) {
  const data = output?.data;
  const dims = Array.isArray(output?.dims) ? output.dims : [];
  if (!data || typeof data.length !== "number" || !data.length) {
    throw new Error("AIモデルから特徴テンソルが返されませんでした。");
  }
  let length = data.length;
  if (dims.length >= 2 && dims[0] === 1 && Number.isInteger(dims[dims.length - 1])) {
    length = dims[dims.length - 1];
  } else if (dims.length === 1 && Number.isInteger(dims[0])) {
    length = dims[0];
  }
  if (length <= 0 || length > data.length) {
    throw new Error("AI特徴テンソルの形状が正しくありません: " + JSON.stringify(dims));
  }
  return normalizeEmbedding(data.subarray ? data.subarray(0, length) : Array.from(data).slice(0, length));
}

export async function extractImageVector(extractor, imageInput) {
  if (typeof extractor !== "function") throw new Error("画像特徴抽出関数が初期化されていません。");
  let output;
  try {
    output = await withTimeout(extractor(imageInput, { pool: true }), 120000, "画像特徴抽出が120秒でタイムアウトしました。");
  } catch (pooledError) {
    try {
      output = await withTimeout(extractor(imageInput), 120000, "画像特徴抽出（raw）が120秒でタイムアウトしました。");
    } catch (rawError) {
      throw new Error("画像のAI特徴抽出に失敗しました。pool: "
        + (pooledError?.message || String(pooledError)) + " / raw: "
        + (rawError?.message || String(rawError)));
    }
  }
  return embeddingFromTensor(output);
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return -1;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = Number(a[i]), bv = Number(b[i]);
    if (!Number.isFinite(av) || !Number.isFinite(bv)) return -1;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA < 1e-12 || normB < 1e-12) return -1;
  return dot / Math.sqrt(normA * normB);
}

async function loadCoordinateGallery() {
  if (galleryPromise) return galleryPromise;
  galleryPromise = (async () => {
    const failures = [];
    const urls = [
      GALLERY_URL,
      "https://huggingface.co/Xenova/geoclip-large-patch14/resolve/main/gps_gallery/coordinates_100K.json?download=true"
    ];
    for (const url of urls) {
      try {
        const data = await fetchJsonWithRetry(url, { mode: "cors", cache: "force-cache" }, {
          attempts: 4, timeoutMs: 90000, baseDelayMs: 700, maxDelayMs: 5000
        });
        if (!Array.isArray(data) || data.length < 1000) {
          throw new Error("GPSギャラリーの形式または件数が正しくありません。");
        }
        return data.map((entry, index) => {
          const lat = Array.isArray(entry) ? Number(entry[0]) : Number(entry?.lat);
          const lon = Array.isArray(entry) ? Number(entry[1]) : Number(entry?.lon ?? entry?.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)
            || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            throw new Error("GPSギャラリー " + index + " 番目の座標が不正です。");
          }
          return [lat, lon];
        });
      } catch (error) {
        failures.push(url + ": " + (error?.message || String(error)));
      }
    }
    throw new Error("GeoCLIPの10万地点GPSギャラリーを取得できませんでした。 " + failures.join(" | "));
  })().catch((error) => {
    galleryPromise = null;
    throw error;
  });
  return galleryPromise;
}

let japanLandPromise;
const JAPAN_BOUNDS = Object.freeze({
  minLatitude: 20.0,
  maxLatitude: 45.8,
  minLongitude: 122.0,
  maxLongitude: 154.5
});

export function isJapanCoordinate(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= JAPAN_BOUNDS.minLatitude && latitude <= JAPAN_BOUNDS.maxLatitude
    && longitude >= JAPAN_BOUNDS.minLongitude && longitude <= JAPAN_BOUNDS.maxLongitude;
}

function ringBounds(ring) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const point of ring || []) {
    const lon = Number(point?.[0]), lat = Number(point?.[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
  }
  return { minLon, maxLon, minLat, maxLat };
}

function pointInRing(longitude, latitude, ring) {
  let inside = false;
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = Number(ring[i][0]), yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]), yj = Number(ring[j][1]);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    const crosses = ((yi > latitude) !== (yj > latitude))
      && (longitude < (xj - xi) * (latitude - yi) / ((yj - yi) || Number.EPSILON) + xi);
    if (crosses) inside = !inside;
  }
  return inside;
}

export function isJapanLandCoordinate(latitude, longitude, polygons) {
  if (!isJapanCoordinate(latitude, longitude) || !Array.isArray(polygons)) return false;
  for (const polygon of polygons) {
    const bounds = polygon.bounds;
    if (!bounds || longitude < bounds.minLon || longitude > bounds.maxLon
      || latitude < bounds.minLat || latitude > bounds.maxLat) continue;
    const rings = polygon.rings || [];
    if (!rings.length || !pointInRing(longitude, latitude, rings[0])) continue;
    let inHole = false;
    for (let ringIndex = 1; ringIndex < rings.length; ringIndex++) {
      if (pointInRing(longitude, latitude, rings[ringIndex])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

async function loadJapanLandGeometry() {
  if (japanLandPromise) return japanLandPromise;
  japanLandPromise = (async () => {
    const url = new URL("../data/japan-land.json?v=0.23.0", import.meta.url);
    const data = await fetchJsonWithRetry(url, { cache: "force-cache" }, {
      attempts: 3, timeoutMs: 30000, baseDelayMs: 400, maxDelayMs: 2500
    });
    if (data?.type !== "FeatureCollection" || !Array.isArray(data.features) || data.features.length < 40) {
      throw new Error("日本の陸地境界データの形式が正しくありません。");
    }
    const polygons = [];
    for (const feature of data.features) {
      const geometry = feature?.geometry;
      if (!geometry) continue;
      const parts = geometry.type === "Polygon" ? [geometry.coordinates]
        : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
      for (const rings of parts) {
        if (!Array.isArray(rings) || !rings.length) continue;
        const bounds = ringBounds(rings[0]);
        if (!Number.isFinite(bounds.minLon)) continue;
        polygons.push({
          rings,
          bounds,
          prefectureName: String(feature?.properties?.name || ""),
          prefectureId: Number.isFinite(Number(feature?.properties?.id))
            ? Number(feature.properties.id) : null
        });
      }
    }
    if (!polygons.length) throw new Error("日本の陸地ポリゴンが空です。");
    return polygons;
  })().catch((error) => {
    japanLandPromise = null;
    throw error;
  });
  return japanLandPromise;
}

export function findJapanPrefecture(latitude, longitude, polygons) {
  if (!isJapanCoordinate(latitude, longitude) || !Array.isArray(polygons)) return null;
  for (const polygon of polygons) {
    const bounds = polygon?.bounds;
    if (!bounds || longitude < bounds.minLon || longitude > bounds.maxLon
      || latitude < bounds.minLat || latitude > bounds.maxLat) continue;
    const rings = polygon.rings || [];
    if (!rings.length || !pointInRing(longitude, latitude, rings[0])) continue;
    let inHole = false;
    for (let index = 1; index < rings.length; index++) {
      if (pointInRing(longitude, latitude, rings[index])) { inHole = true; break; }
    }
    if (!inHole) {
      const name = String(polygon.prefectureName || polygon.name || "");
      return name ? { name, id: polygon.prefectureId ?? polygon.id ?? null } : null;
    }
  }
  return null;
}

export function createPrefectureCoverageGrid(prefectureNames, polygons, options = {}) {
  const wanted = new Set((prefectureNames || []).map((name) => String(name || "")).filter(Boolean));
  if (!wanted.size || !Array.isArray(polygons)) return [];
  const baseStepKm = Math.max(3, Math.min(20, Number(options.stepKm) || 8));
  const maxPointsPerPolygon = Math.max(100, Math.min(900, Number(options.maxPointsPerPolygon) || 700));
  const result = [];
  const seen = new Set();

  for (const polygon of polygons) {
    const name = String(polygon?.prefectureName || polygon?.name || "");
    const bounds = polygon?.bounds;
    const rings = polygon?.rings || [];
    if (!wanted.has(name) || !bounds || !rings.length) continue;
    const midLatitude = (bounds.minLat + bounds.maxLat) / 2;
    let stepKm = baseStepKm;
    let latitudeStep = 0, longitudeStep = 0;

    const measureGrid = () => {
      latitudeStep = stepKm / 111.32;
      longitudeStep = stepKm / (111.32 * Math.max(0.2, Math.cos(midLatitude * Math.PI / 180)));
      const rows = Math.floor((bounds.maxLat - bounds.minLat) / latitudeStep) + 1;
      const columns = Math.floor((bounds.maxLon - bounds.minLon) / longitudeStep) + 1;
      return rows * columns;
    };
    let estimatedPoints = measureGrid();
    if (estimatedPoints > maxPointsPerPolygon) {
      stepKm *= Math.sqrt(estimatedPoints / maxPointsPerPolygon);
      estimatedPoints = measureGrid();
    }
    if (!Number.isFinite(estimatedPoints) || estimatedPoints > maxPointsPerPolygon * 1.15) continue;

    for (let latitude = bounds.minLat; latitude <= bounds.maxLat + latitudeStep * 0.25; latitude += latitudeStep) {
      for (let longitude = bounds.minLon; longitude <= bounds.maxLon + longitudeStep * 0.25; longitude += longitudeStep) {
        if (!pointInRing(longitude, latitude, rings[0])) continue;
        let inHole = false;
        for (let index = 1; index < rings.length; index++) {
          if (pointInRing(longitude, latitude, rings[index])) { inHole = true; break; }
        }
        if (inHole || !isJapanCoordinate(latitude, longitude)) continue;
        const key = latitude.toFixed(5) + "," + longitude.toFixed(5);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ lat: Number(latitude.toFixed(5)), lon: Number(longitude.toFixed(5)),
          stage: String(options.stage || "StreetCLIP地域再探索") });
      }
    }
  }
  return result;
}

export function createJapanRefinementGrid(seeds, polygons, options = {}) {
  const radiusKm = Number.isFinite(options.radiusKm) ? options.radiusKm : 4.5;
  const stepKm = Number.isFinite(options.stepKm) ? options.stepKm : 1.5;
  const decimals = Number.isInteger(options.decimals) ? Math.max(3, Math.min(7, options.decimals)) : 5;
  if (radiusKm <= 0 || stepKm <= 0) throw new RangeError("日本国内の再探索半径と間隔は正の数にしてください。");
  const result = new Map();
  for (const seed of (seeds || [])) {
    if (!isJapanLandCoordinate(seed.lat, seed.lon, polygons)) continue;
    const latSteps = Math.ceil(radiusKm / stepKm);
    for (let y = -latSteps; y <= latSteps; y++) {
      const northKm = y * stepKm;
      const latitude = seed.lat + northKm / 111.32;
      const cosLatitude = Math.max(0.25, Math.cos(latitude * Math.PI / 180));
      for (let x = -latSteps; x <= latSteps; x++) {
        const eastKm = x * stepKm;
        const longitude = seed.lon + eastKm / (111.32 * cosLatitude);
        if (!isJapanLandCoordinate(latitude, longitude, polygons)) continue;
        const lat = Number(latitude.toFixed(decimals));
        const lon = Number(longitude.toFixed(decimals));
        const key = lat.toFixed(decimals) + "," + lon.toFixed(decimals);
        if (!result.has(key)) result.set(key, { lat, lon, stage: options.stage || "refine" });
      }
    }
  }
  return [...result.values()];
}

async function filterJapanGallery(coordinates, polygons, onProgress) {
  const result = [];
  const total = coordinates.length;
  const chunkSize = 2048;
  for (let start = 0; start < total; start += chunkSize) {
    const end = Math.min(total, start + chunkSize);
    for (let index = start; index < end; index++) {
      const [lat, lon] = coordinates[index];
      if (isJapanLandCoordinate(lat, lon, polygons)) {
        result.push({ lat, lon, stage: "全国粗探索" });
      }
    }
    const percent = (end / Math.max(1, total)) * 6;
    progress(onProgress, "gallery",
      "日本の陸地内候補を確認中… " + end.toLocaleString() + " / " + total.toLocaleString(),
      { progress: percent, index: end, count: total, matched: result.length });
    await delay(0);
  }
  return result;
}

function createMultiCropCanvases(source, enabled = true, cropCount = 2) {
  if (!enabled || !source || typeof source.getContext !== "function") return [source];
  const width = source.width, height = source.height;
  if (!width || !height || width === height) return [source];
  const requestedCrops = Math.max(1, Math.min(3, Number(cropCount) || 2));
  const crops = [];

  // Preserve the complete composition first, including skyline, road layout and terrain.
  const contextCanvas = document.createElement("canvas");
  contextCanvas.width = 320;
  contextCanvas.height = 320;
  const context = contextCanvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("AI全景Canvasを作成できません。");
  context.fillStyle = "#808080";
  context.fillRect(0, 0, 320, 320);
  const scale = Math.min(320 / width, 320 / height);
  const scaledWidth = Math.max(1, Math.round(width * scale));
  const scaledHeight = Math.max(1, Math.round(height * scale));
  context.drawImage(source, Math.round((320 - scaledWidth) / 2),
    Math.round((320 - scaledHeight) / 2), scaledWidth, scaledHeight);
  crops.push(contextCanvas);

  if (requestedCrops >= 2) {
    const side = Math.min(width, height);
    const crop = document.createElement("canvas");
    crop.width = 320;
    crop.height = 320;
    const cropContext = crop.getContext("2d", { willReadFrequently: true });
    if (!cropContext) throw new Error("AI詳細Canvasを作成できません。");
    cropContext.drawImage(source, Math.round((width - side) / 2),
      Math.round((height - side) / 2), side, side, 0, 0, 320, 320);
    crops.push(crop);
  }
  return crops.slice(0, requestedCrops);
}

export function rawImageFromCanvas(RawImageClass, canvas) {
  if (typeof RawImageClass !== "function") throw new TypeError("Transformers.js RawImage constructorがありません。");
  if (!canvas || !Number.isInteger(canvas.width) || !Number.isInteger(canvas.height)
    || canvas.width < 1 || canvas.height < 1) {
    throw new Error("AI画像Canvasのサイズが不正です。");
  }
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("AI画像Canvasの2Dコンテキストを取得できません。");
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  if (!pixels?.data || pixels.data.length !== canvas.width * canvas.height * 4) {
    throw new Error("AI画像の画素データが空か、不完全です。");
  }
  // Construct RawImage from real pixel bytes. This bypasses browser image
  // decoding and URL fetching completely, avoiding "source image could not be decoded".
  return new RawImageClass(pixels.data, canvas.width, canvas.height, 4);
}

async function embedRawImage(models, input, label = "写真", deadlineAt = Infinity) {
  let image;
  const timeoutFor = (maximum) => {
    if (!Number.isFinite(deadlineAt)) return maximum;
    const remaining = deadlineAt - Date.now();
    if (remaining <= 100) throw createPredictionDeadlineError(label);
    return Math.max(100, Math.min(maximum, remaining));
  };
  try {
    if (input && typeof input.getContext === "function") {
      try {
        image = rawImageFromCanvas(models.RawImage, input);
      } catch (pixelError) {
        // Keep a documented fallback for browser builds with a non-standard canvas context.
        try {
          image = models.RawImage.fromCanvas(input);
        } catch (canvasError) {
          throw new Error("Canvas画素変換: " + (pixelError?.message || String(pixelError))
            + " / RawImage.fromCanvas: " + (canvasError?.message || String(canvasError)));
        }
      }
    } else if (typeof Blob !== "undefined" && input instanceof Blob) {
      image = await withTimeout(models.RawImage.fromBlob(input), timeoutFor(90000),
        label + "のデコードが時間上限でタイムアウトしました。");
    } else {
      throw new TypeError(label + "の入力形式が未対応です。");
    }
    const inputs = await withTimeout(models.processor(image), timeoutFor(90000),
      label + "の画像前処理が時間上限でタイムアウトしました。");
    const output = await withTimeout(models.visionModel(inputs), timeoutFor(180000),
      label + "のGeoCLIP特徴抽出が時間上限でタイムアウトしました。");
    const tensor = output?.image_embeds;
    if (!tensor?.data?.length) throw new Error("GeoCLIP vision_modelからimage_embedsが返されませんでした。");
    return embeddingFromTensor(tensor);
  } catch (error) {
    throw new Error(label + "のGeoCLIP特徴抽出に失敗しました: " + (error?.message || String(error)));
  }
}

export async function extractGeoClipImageEmbedding(models, canvas) {
  if (!models || !canvas || typeof canvas.getContext !== "function") {
    throw new TypeError("GeoCLIP画像比較に必要なモデルまたはCanvasがありません。");
  }
  return embedRawImage(models, canvas, "公開参照画像");
}

async function imageEmbedding(models, imageInput, onProgress = () => {}, options = {}) {
  const isCanvas = imageInput && typeof imageInput.getContext === "function";
  const isBlob = typeof Blob !== "undefined" && imageInput instanceof Blob;
  if (!isCanvas && !isBlob) throw new TypeError("Canvasまたは画像Blobを指定してください。");
  try {
    // The fast path uses one full-scene view. It preserves skyline, road layout,
    // terrain and buildings while avoiding multiple sequential WASM inferences.
    const crops = isCanvas
      ? createMultiCropCanvases(imageInput, options.fastMode ? false : options.multiCrop !== false, options.multiCropCount || 3)
      : [imageInput];
    const vectors = [];
    for (let index = 0; index < crops.length; index++) {
      assertPredictionDeadline(options.deadlineAt, "GeoCLIP画像特徴抽出");
      onProgress({
        status: "analysis",
        message: "GeoCLIP画像特徴を抽出中… crop " + (index + 1) + " / " + crops.length
      });
      vectors.push(await embedRawImage(models, crops[index], "画像crop " + (index + 1), options.deadlineAt));
    }
    if (vectors.length === 1) return vectors[0];
    const combined = new Float32Array(vectors[0].length);
    for (const vector of vectors) {
      if (vector.length !== combined.length) throw new Error("マルチクロップ間で特徴ベクトルの次元が一致しません。");
      for (let index = 0; index < vector.length; index++) combined[index] += vector[index] / vectors.length;
    }
    return normalizeEmbedding(combined);
  } catch (error) {
    throw new Error("写真のGeoCLIP特徴抽出に失敗しました。JPEG/PNG/WebPへ変換し、メモリに余裕のある状態で再試行してください: "
      + (error?.message || String(error)));
  }
}

function haversineKm(aLat, aLon, bLat, bLon) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const x = Math.sin(dLat / 2) ** 2
    + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(Math.max(0, 1 - x)));
}

export function haversineDistanceKm(aLat, aLon, bLat, bLon) {
  return haversineKm(aLat, aLon, bLat, bLon);
}

function nearestLandmark(lat, lon, landmarks) {
  if (!Array.isArray(landmarks) || !landmarks.length) return null;
  let best = null;
  for (const item of landmarks) {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
    const distanceKm = haversineKm(lat, lon, item.lat, item.lon);
    if (!best || distanceKm < best.distanceKm) best = { ...item, distanceKm };
  }
  return best;
}

function normalizedRows(tensor, expectedRows) {
  const data = tensor?.data;
  const dims = Array.isArray(tensor?.dims) ? tensor.dims : [];
  if (!data?.length) throw new Error("GeoCLIP location_modelがlocation_embedsを返しませんでした。");
  const columns = dims.length ? dims[dims.length - 1] : Math.floor(data.length / expectedRows);
  const rows = dims.length >= 2 ? dims[dims.length - 2] : expectedRows;
  if (!Number.isInteger(columns) || columns <= 0 || rows !== expectedRows || data.length < rows * columns) {
    throw new Error("GeoCLIP座標埋め込みのshapeが不正です: " + JSON.stringify(dims));
  }
  return { data, rows, columns };
}

function topIndices(scores, count) {
  const indices = Array.from({ length: scores.length }, (_, index) => index);
  indices.sort((a, b) => scores[b] - scores[a]);
  return indices.slice(0, count);
}


const COORDINATE_EMBEDDING_DB = "nova-geo-coordinate-embeddings-v1";
const COORDINATE_EMBEDDING_STORE = "location-vectors";
const COORDINATE_EMBEDDING_MODEL_VERSION = "geoclip-large-patch14-v1";

export function coordinateEmbeddingKey(point) {
  return COORDINATE_EMBEDDING_MODEL_VERSION + ":"
    + Number(point.lat).toFixed(5) + "," + Number(point.lon).toFixed(5);
}

let coordinateEmbeddingDbPromise;
function openCoordinateEmbeddingDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (coordinateEmbeddingDbPromise) return coordinateEmbeddingDbPromise;
  coordinateEmbeddingDbPromise = new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(COORDINATE_EMBEDDING_DB, 1);
    } catch {
      coordinateEmbeddingDbPromise = null;
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(COORDINATE_EMBEDDING_STORE)) {
        db.createObjectStore(COORDINATE_EMBEDDING_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      coordinateEmbeddingDbPromise = null;
      resolve(null);
    };
    request.onblocked = () => {
      coordinateEmbeddingDbPromise = null;
      resolve(null);
    };
  });
  return coordinateEmbeddingDbPromise;
}

async function readCoordinateEmbeddingBatch(db, coordinates) {
  const result = new Map();
  if (!db || !coordinates.length) return result;
  return new Promise((resolve) => {
    let transaction;
    try {
      transaction = db.transaction(COORDINATE_EMBEDDING_STORE, "readonly");
      const store = transaction.objectStore(COORDINATE_EMBEDDING_STORE);
      for (const point of coordinates) {
        const key = coordinateEmbeddingKey(point);
        const request = store.get(key);
        request.onsuccess = () => {
          const value = request.result;
          if (value instanceof Float32Array && value.length > 0) result.set(key, value);
        };
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => resolve(result);
      transaction.onabort = () => resolve(result);
    } catch {
      resolve(result);
    }
  });
}

async function writeCoordinateEmbeddingBatch(db, records, deadlineAt = Infinity) {
  if (!db || !records.length) return false;
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(COORDINATE_EMBEDDING_STORE, "readwrite");
      const store = transaction.objectStore(COORDINATE_EMBEDDING_STORE);
      for (const record of records) store.put(record.embedding, record.key);
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function getOrComputeCoordinateEmbeddings(models, coordinates, phase, deadlineAt = Infinity) {
  const db = await awaitPredictionTask(openCoordinateEmbeddingDb(), deadlineAt, "IndexedDB接続");
  const embeddings = await awaitPredictionTask(readCoordinateEmbeddingBatch(db, coordinates), deadlineAt, "座標キャッシュの読み込み");
  const missing = coordinates.filter((point) => !embeddings.has(coordinateEmbeddingKey(point)));
  let computedCount = 0;
  let persistedCount = 0;

  if (missing.length) {
    const flat = new Float32Array(missing.length * 2);
    for (let index = 0; index < missing.length; index++) {
      flat[index * 2] = missing[index].lat;
      flat[index * 2 + 1] = missing[index].lon;
    }
    const tensor = new models.Tensor("float32", flat, [missing.length, 2]);
    let output;
    try {
      assertPredictionDeadline(deadlineAt, phase + "の座標特徴計算");
      const remaining = Number.isFinite(deadlineAt) ? Math.max(100, deadlineAt - Date.now()) : 120000;
      output = await withTimeout(models.locationModel({ location: tensor }), Math.min(120000, remaining),
        "GeoCLIPの座標特徴計算が時間上限に到達しました。");
    } catch (error) {
      throw new Error("GeoCLIP座標モデルの" + phase + "に失敗しました: "
        + (error?.message || String(error)));
    }
    const rows = normalizedRows(output?.location_embeds, missing.length);
    const records = [];
    for (let index = 0; index < missing.length; index++) {
      const offset = index * rows.columns;
      const vector = Float32Array.from(rows.data.subarray(offset, offset + rows.columns));
      if (vector.some((value) => !Number.isFinite(value))) {
        throw new Error("GeoCLIP座標埋め込みに不正値があります。");
      }
      const key = coordinateEmbeddingKey(missing[index]);
      embeddings.set(key, vector);
      records.push({ key, embedding: vector });
    }
    // Quota/private-mode failures only disable the optimization; scoring remains valid.
    let persisted = false;
    if (!Number.isFinite(deadlineAt) || Date.now() < deadlineAt - 150) {
      try {
        persisted = await awaitPredictionTask(
          writeCoordinateEmbeddingBatch(db, records, deadlineAt), deadlineAt, "座標キャッシュの保存"
        );
      } catch {
        // Persistence is an optimization; keep the freshly computed vectors for this result.
      }
    }
    computedCount = missing.length;
    persistedCount = persisted ? records.length : 0;
  }

  return {
    embeddings,
    cacheHits: coordinates.length - computedCount,
    computedCount,
    persistedCount
  };
}

async function precomputeCoordinateEmbeddings(models, coordinates, onProgress = () => {}) {
  const batchSize = getCoordinateBatchSize();
  let cached = 0, computed = 0, persisted = 0;
  for (let start = 0; start < coordinates.length; start += batchSize) {
    const chunk = coordinates.slice(start, Math.min(start + batchSize, coordinates.length));
    const result = await getOrComputeCoordinateEmbeddings(models, chunk, "初回事前計算");
    cached += result.cacheHits;
    computed += result.computedCount;
    persisted += result.persistedCount;
    if (result.computedCount > 0 && result.persistedCount !== result.computedCount) {
      throw new Error("端末のIndexedDBへ座標特徴を保存できませんでした。空き容量・プライベートブラウズ設定を確認してください。");
    }
    const completed = Math.min(start + chunk.length, coordinates.length);
    progress(onProgress, "coordinate-cache",
      "日本全国GPS候補の座標特徴を保存中… " + completed.toLocaleString()
        + " / " + coordinates.length.toLocaleString(),
      { index: completed, count: coordinates.length, progress: 35 + completed / Math.max(1, coordinates.length) * 15,
        cached, computed, persisted });
    await delay(0);
  }
  return { total: coordinates.length, cached, computed, persisted };
}

async function scoreCoordinates(models, imageVector, coordinates, onProgress, phase, progressStart, progressSpan, deadlineAt = Infinity) {
  const ranked = [];
  if (!coordinates.length) return ranked;
  const batchSize = getCoordinateBatchSize();
  let totalCacheHits = 0;
  let totalComputed = 0;

  for (let start = 0; start < coordinates.length; start += batchSize) {
    if (Number.isFinite(deadlineAt) && Date.now() >= deadlineAt) break;
    const chunk = coordinates.slice(start, Math.min(start + batchSize, coordinates.length));
    let result;
    try {
      result = await getOrComputeCoordinateEmbeddings(models, chunk, phase, deadlineAt);
    } catch (error) {
      if (Number.isFinite(deadlineAt) && Date.now() >= deadlineAt) break;
      throw error;
    }
    totalCacheHits += result.cacheHits;
    totalComputed += result.computedCount;

    for (const point of chunk) {
      const vector = result.embeddings.get(coordinateEmbeddingKey(point));
      if (!vector || vector.length !== imageVector.length) {
        throw new Error("GeoCLIP保存済み座標特徴の次元が画像特徴と一致しません。");
      }
      let dot = 0, normSquared = 0;
      for (let index = 0; index < vector.length; index++) {
        const value = Number(vector[index]);
        if (!Number.isFinite(value)) throw new Error("GeoCLIP座標埋め込みに不正値があります。");
        dot += imageVector[index] * value;
        normSquared += value * value;
      }
      if (normSquared < 1e-12) throw new Error("GeoCLIP座標埋め込みがゼロです。");
      ranked.push({
        lat: point.lat,
        lon: point.lon,
        stage: point.stage || phase,
        score: (dot / Math.sqrt(normSquared)) * LOGIT_SCALE
      });
    }

    const completed = Math.min(start + chunk.length, coordinates.length);
    const percent = progressStart + completed / coordinates.length * progressSpan;
    progress(onProgress, "matching",
      phase + " · 日本国内 " + completed.toLocaleString() + " / "
        + coordinates.length.toLocaleString() + " · キャッシュ " + totalCacheHits.toLocaleString()
        + " / 新規計算 " + totalComputed.toLocaleString(),
      { index: completed, count: coordinates.length, progress: percent, phase,
        cacheHits: totalCacheHits, computed: totalComputed });
    await delay(0);
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}
function selectSpatiallyDistinct(ranked, limit, minDistanceKm) {
  const selected = [];
  for (const item of ranked) {
    if (selected.every((other) => haversineKm(item.lat, item.lon, other.lat, other.lon) >= minDistanceKm)) {
      selected.push(item);
      if (selected.length >= limit) break;
    }
  }
  return selected;
}

function mergeRankedCoordinates(...groups) {
  const bestByCoordinate = new Map();
  for (const group of groups) {
    for (const item of group) {
      const key = item.lat.toFixed(5) + "," + item.lon.toFixed(5);
      const current = bestByCoordinate.get(key);
      if (!current || item.score > current.score) bestByCoordinate.set(key, item);
    }
  }
  return [...bestByCoordinate.values()].sort((a, b) => b.score - a.score);
}

export async function locateImageJapan(imageInput, landmarks = [], onProgress = () => {}, options = {}) {
  const isCanvas = imageInput && typeof imageInput.getContext === "function";
  const isBlob = typeof Blob !== "undefined" && imageInput instanceof Blob;
  if (!isCanvas && !isBlob) throw new TypeError("位置推定する写真のCanvasまたはBlobを指定してください。");
  const fastMode = options.fastMode === true;
  const deadlineAt = Number.isFinite(options.deadlineAt) ? options.deadlineAt : Infinity;

  if (isCanvas) {
    const signal = assessPhotoInformation(imageInput);
    if (!signal.usable) {
      throw new Error("この写真は単色・強いぼけ・情報不足の可能性があり、信頼できる位置候補を作れません。文字・道路・建物・山並みなどが写った写真を使ってください。");
    }
  }
  assertPredictionDeadline(deadlineAt, "GeoCLIP開始前");

  let streetClipPredictions = [];
  const useStreetClip = options.useStreetClip === true && ALLOW_NONCOMMERCIAL_MODELS;
  if (options.useStreetClip === true && !ALLOW_NONCOMMERCIAL_MODELS) {
    progress(onProgress, "streetclip-disabled",
      "StreetCLIPはCC BY-NC 4.0のため、この商用利用想定ビルドでは無効です。");
  }
  if (useStreetClip) {
    try { streetClipPredictions = await classifyJapanPrefectures(imageInput, onProgress); }
    catch (error) {
      progress(onProgress, "streetclip-warning",
        "StreetCLIPは利用できなかったためGeoCLIP単独で続行します: " + (error?.message || String(error)));
    }
  }

  let models;
  if (fastMode && Number.isFinite(deadlineAt)) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 250) throw createPredictionDeadlineError("GeoCLIPモデル準備");
    models = await withTimeout(loadGeoClipModels(onProgress), remaining,
      "GeoCLIPモデルの準備が高速解析の時間上限に到達しました。初回AIデータ準備を完了してから再実行してください。");
  } else {
    models = await loadGeoClipModels(onProgress);
  }

  progress(onProgress, "analysis", "画像全体を1回だけGeoCLIPへ入力して特徴を抽出中…");
  const imageVector = await imageEmbedding(models, imageInput, onProgress, {
    ...options,
    fastMode
  });

  assertPredictionDeadline(deadlineAt, "日本国内GPS候補の読み込み");
  progress(onProgress, "gallery", "日本の都道府県陸地境界と国内GPS候補を読み込んでいます…");
  const galleryAndLandTask = Promise.all([
    loadCoordinateGallery(),
    loadJapanLandGeometry()
  ]);
  const [allCoordinates, landPolygons] = fastMode && Number.isFinite(deadlineAt)
    ? await withTimeout(galleryAndLandTask, Math.max(100, deadlineAt - Date.now()),
        "日本国内のGPS・陸地データ取得が高速解析の時間上限に到達しました。")
    : await galleryAndLandTask;
  assertPredictionDeadline(deadlineAt, "日本国内GPS候補の抽出");

  const limit = Number.isInteger(options.maxGalleryEntries)
    ? Math.max(1, Math.min(allCoordinates.length, options.maxGalleryEntries))
    : allCoordinates.length;
  const filterTask = filterJapanGallery(allCoordinates.slice(0, limit), landPolygons, onProgress);
  const japanCoordinates = fastMode && Number.isFinite(deadlineAt)
    ? await withTimeout(filterTask, Math.max(100, deadlineAt - Date.now()),
        "日本の陸地候補抽出が高速解析の時間上限に到達しました。")
    : await filterTask;

  if (japanCoordinates.length < 1) {
    throw new Error("GeoCLIP GPSギャラリー内に日本の陸地候補がありません（"
      + japanCoordinates.length + "地点）。日本の陸地データとGPSギャラリーを取得できたか確認してください。");
  }

  const coarseCount = japanCoordinates.length;
  const coarseInput = fastMode
    ? sampleSpatiallyDistributedCoordinates(japanCoordinates,
        options.fastMaxGalleryEntries || 1800)
    : japanCoordinates;
  progress(onProgress, "coarse",
    (fastMode ? "日本全国を均等サンプリングして粗探索中… " : "日本国内だけを粗探索中… ")
      + coarseInput.length.toLocaleString() + " / " + coarseCount.toLocaleString() + "地点");
  const coarse = await scoreCoordinates(
    models, imageVector, coarseInput, onProgress,
    "全国粗探索", 8, 40, deadlineAt
  );

  const allPrefectureNames = [...new Set(landPolygons
    .map((polygon) => String(polygon.prefectureName || polygon.name || ""))
    .filter(Boolean))];
  const nationwideGridFull = createPrefectureCoverageGrid(allPrefectureNames, landPolygons, {
    stepKm: 8,
    maxPointsPerPolygon: 900,
    stage: "全国格子再探索"
  });
  const nationwideGrid = fastMode
    ? sampleSpatiallyDistributedCoordinates(nationwideGridFull,
        options.fastMaxNationwideEntries || 1400)
    : nationwideGridFull;
  let nationwide = [];
  if (!Number.isFinite(deadlineAt) || Date.now() < deadlineAt - 700) {
    progress(onProgress, "nationwide-grid",
      (fastMode ? "日本全国の事前計算済み格子を均等照合中… " : "日本全国の独立格子を約8 km間隔で追加照合中… ")
        + nationwideGrid.length.toLocaleString() + "地点");
    nationwide = await scoreCoordinates(
      models, imageVector, nationwideGrid, onProgress,
      "全国格子再探索", 48, 8, deadlineAt
    );
  }

  const nationalRanking = mergeRankedCoordinates(coarse, nationwide);
  if (!nationalRanking.length) {
    throw Number.isFinite(deadlineAt) && Date.now() >= deadlineAt
      ? createPredictionDeadlineError("日本全国の粗探索")
      : new Error("日本国内の候補を採点できませんでした。");
  }

  let mid = [];
  let fine = [];
  let midGrid = [];
  let fineGrid = [];
  if (!Number.isFinite(deadlineAt) || Date.now() < deadlineAt - 1800) {
    const coarseSeeds = selectSpatiallyDistinct(nationalRanking,
      fastMode ? 8 : 14, fastMode ? 8 : 8);
    const baseMidGrid = createJapanRefinementGrid(coarseSeeds, landPolygons, {
      radiusKm: 4.5,
      stepKm: fastMode ? 2.0 : 1.5,
      decimals: 5,
      stage: "地域再探索"
    });
    const streetClipGrid = streetClipPredictions.length
      ? createPrefectureCoverageGrid(
          streetClipPredictions.slice(0, 3).map((item) => item.name),
          landPolygons,
          { stepKm: 8, maxPointsPerPolygon: 700 }
        )
      : [];
    const midGridMap = new Map();
    for (const point of [...baseMidGrid, ...streetClipGrid]) {
      const key = point.lat.toFixed(5) + "," + point.lon.toFixed(5);
      if (!midGridMap.has(key)) midGridMap.set(key, point);
    }
    const midGridAll = [...midGridMap.values()];
    midGrid = fastMode
      ? sampleSpatiallyDistributedCoordinates(midGridAll, options.fastMaxRegionalEntries || 240)
      : midGridAll;
    if (midGrid.length) {
      progress(onProgress, "refine",
        (fastMode ? "上位地域を絞って追加照合中… " : "上位地域の周辺を約1.5 km間隔で再探索中… ")
          + midGrid.length.toLocaleString() + "地点");
      mid = await scoreCoordinates(
        models, imageVector, midGrid, onProgress,
        "地域再探索", 56, 24, deadlineAt
      );
    }
  }

  if (fastMode) {
    if (mid.length && Date.now() < deadlineAt - 1400) {
      let fineSeeds = selectSpatiallyDistinct(mid, 3, 1.5);
      if (fineSeeds.length < 2) fineSeeds = selectSpatiallyDistinct(mid, 3, 0.5);
      fineGrid = createJapanRefinementGrid(fineSeeds, landPolygons, {
        radiusKm: 1.2, stepKm: 0.6, decimals: 5, stage: "短時間詳細再探索"
      });
      fineGrid = sampleSpatiallyDistributedCoordinates(fineGrid,
        options.fastMaxFineEntries || 90);
      if (fineGrid.length) {
        progress(onProgress, "fine-fast",
          "上位地点だけを短時間で追加精査中… " + fineGrid.length.toLocaleString() + "地点");
        fine = await scoreCoordinates(
          models, imageVector, fineGrid, onProgress,
          "短時間詳細再探索", 82, 18, deadlineAt
        );
      }
    }
  } else {
    let fineSeeds = selectSpatiallyDistinct(mid, 6, 1.5);
    if (fineSeeds.length < 3) fineSeeds = selectSpatiallyDistinct(mid, 6, 0.5);
    fineGrid = createJapanRefinementGrid(fineSeeds, landPolygons, {
      radiusKm: 1.5, stepKm: 0.3, decimals: 5, stage: "詳細再探索"
    });
    if (!fineGrid.length) throw new Error("日本国内の詳細再探索地点を作成できませんでした。");
    progress(onProgress, "fine", "最上位地域を約300 m間隔で詳細再探索中… "
      + fineGrid.length.toLocaleString() + "地点");
    fine = await scoreCoordinates(
      models, imageVector, fineGrid, onProgress,
      "詳細再探索", 82, 18, deadlineAt
    );
  }

  const combined = mergeRankedCoordinates(coarse, nationwide, mid, fine);
  if (!combined.length) throw new Error("日本国内の候補を作成できませんでした。");
  const topK = Math.max(1, Math.min(20, Number(options.topK) || 10));
  let selected = selectSpatiallyDistinct(combined, topK, fastMode ? 1.2 : 0.8);
  if (selected.length < topK) {
    const used = new Set(selected.map((item) => item.lat.toFixed(5) + "," + item.lon.toFixed(5)));
    for (const item of combined) {
      const key = item.lat.toFixed(5) + "," + item.lon.toFixed(5);
      if (used.has(key)) continue;
      if (selected.every((other) => haversineKm(item.lat, item.lon, other.lat, other.lon) >= 0.25)) {
        selected.push(item);
        used.add(key);
      }
      if (selected.length >= topK) break;
    }
  }

  const japanLandmarks = (landmarks || []).filter((item) =>
    isJapanCoordinate(item.lat, item.lon));
  const results = selected.map((candidate, index) => {
    const nearest = nearestLandmark(candidate.lat, candidate.lon, japanLandmarks);
    const nearestDistance = nearest?.distanceKm ?? Infinity;
    const name = nearest && nearestDistance <= 5
      ? nearest.name + "周辺"
      : "日本国内候補 #" + (index + 1);
    const stageLabel = candidate.stage === "短時間詳細再探索" ? "短時間詳細再探索"
      : candidate.stage === "詳細再探索" ? "詳細再探索"
        : candidate.stage === "全国格子再探索" ? "全国格子再探索"
          : candidate.stage === "地域再探索" ? "地域再探索" : "全国粗探索";
    return {
      id: "japan-" + index + "-" + candidate.lat.toFixed(5) + "-" + candidate.lon.toFixed(5),
      name,
      region: "日本国内 · " + stageLabel
        + (nearest && nearestDistance <= 25 ? " · 最寄りの公開ランドマーク " + nearestDistance.toFixed(1) + " km" : ""),
      lat: candidate.lat,
      lon: candidate.lon,
      geoCandidate: true,
      geoRank: index + 1,
      probability: null,
      similarity: null,
      rankingScore: Number(candidate.score.toFixed(6)),
      scoreMeaning: "日本国内候補間のGeoCLIP照合スコア（確率ではありません）",
      searchStage: stageLabel,
      imageUrl: "",
      imageTitle: "GeoCLIP Japan · coarse-to-fine",
      streetClipEnabled: streetClipPredictions.length > 0,
      streetClipTopPrefecture: streetClipPredictions[0]?.name || "",
      streetClipTopScore: streetClipPredictions[0]?.score ?? null,
      streetClipPredictions
    };
  });

  progress(onProgress, "ready",
    fastMode ? "高速GeoCLIP位置推定が時間上限内で完了しました。" : "日本国内のGeoCLIP＋地域補助AIによる位置推定が完了しました。",
    {
      japanGalleryCandidates: coarseCount,
      searchedGalleryCandidates: coarseInput.length,
      nationwideGridCandidates: nationwideGrid.length,
      refinedCandidates: midGrid.length + fineGrid.length,
      fastMode,
      truncatedByTimeBudget: Number.isFinite(deadlineAt) && Date.now() >= deadlineAt
    });
  return results;
}

// Kept for compatibility with prior callers. The active UI uses Japan-only search.
export async function locateImageWorldwide(imageInput, landmarks = [], onProgress = () => {}, options = {}) {
  return locateImageJapan(imageInput, landmarks, onProgress, options);
}

export async function compareAgainstPublicLandmarks(file, landmarks, onProgress = () => {}) {
  return locateImageJapan(file, landmarks, onProgress);
}

export function loadDinoModel(onProgress = () => {}) {
  // Compatibility alias for older callers. The active model is GeoCLIP.
  return loadGeoClipModels(onProgress);
}
 

export async function releaseGeoClipModels() {
  const pending = geoModelsPromise;
  geoModelsPromise = null;
  if (!pending) return;
  try {
    const models = await pending;
    await Promise.allSettled([
      models?.visionModel?.dispose?.(),
      models?.locationModel?.dispose?.()
    ]);
  } catch {
    // A failed preload has no live model to release.
  }
}

export async function releaseDinoVprModel() {
  const pending = dinoVprPromise;
  dinoVprPromise = null;
  if (!pending) return;
  try {
    const model = await pending;
    await model?.extractor?.dispose?.();
  } catch {
    // A failed preload has no live model to release.
  }
}

/**
 * Downloads the model weights and static Japan data used by the workflow.
 * Model instances are disposed after download; Transformers.js browser cache
 * retains the weights so they can be loaded again without network transfer.
 */
export async function preloadAllModelsAndData(onProgress = () => {}) {
  const startedAt = Date.now();
  const report = (stage, progressValue, message, extra = {}) => onProgress({
    status: "preload",
    stage,
    progress: progressValue,
    message,
    ...extra
  });

  report("GeoCLIP", 2, "GeoCLIP位置推定モデルを取得中（約190 MB）…");
  const geoModels = await loadGeoClipModels((info) => onProgress({
    ...info,
    status: "preload-model",
    preloadStage: "GeoCLIP"
  }));

  let gallery = [];
  let polygons = [];
  let japanCoordinates = [];
  let coordinateCacheStats = { total: 0, cached: 0, computed: 0 };
  try {
    report("地理データ", 30, "日本全国の陸地境界と10万地点ギャラリーを保存中…");
    [gallery, polygons] = await Promise.all([
      loadCoordinateGallery(),
      loadJapanLandGeometry()
    ]);
    japanCoordinates = await filterJapanGallery(gallery, polygons, (info) => {
      const fraction = Number(info.index) / Math.max(1, Number(info.count));
      report("日本全国候補", 31 + fraction * 2,
        info.message || "日本の陸地内候補を整理中…");
    });
    const allPrefectureNames = [...new Set(polygons
      .map((polygon) => String(polygon.prefectureName || polygon.name || ""))
      .filter(Boolean))];
    const nationwideGrid = createPrefectureCoverageGrid(allPrefectureNames, polygons, {
      stepKm: 8,
      maxPointsPerPolygon: 900,
      stage: "全国格子再探索"
    });
    const coordinatesToCache = new Map();
    for (const point of [...japanCoordinates, ...nationwideGrid]) {
      coordinatesToCache.set(coordinateEmbeddingKey(point), point);
    }
    const allCoordinatesToCache = [...coordinatesToCache.values()];

    report("座標特徴の事前計算", 34,
      "GeoCLIP全国ギャラリーと日本全国約8 km格子、合計 "
        + allCoordinatesToCache.length.toLocaleString()
        + "地点の座標特徴を端末へ保存中。次回から大部分の再計算を省きます。");
    coordinateCacheStats = await precomputeCoordinateEmbeddings(
      geoModels,
      allCoordinatesToCache,
      (info) => report(
        "座標特徴の事前計算",
        Number.isFinite(info.progress) ? Math.min(52, info.progress) : 34,
        info.message || "座標特徴を保存中…",
        { cached: info.cached, computed: info.computed }
      )
    );
    coordinateCacheStats.nationwideGridEntries = nationwideGrid.length;
  }

  // Keep GeoCLIP resident after preload. Reusing the live WASM session avoids
  // paying model initialization cost again when the user starts prediction.
  report("DINOv2", 54, "街並みの局所特徴照合モデルを取得中（約15 MB）…");
  await loadDinoVprModel((info) => onProgress({ ...info, preloadStage: "DINOv2" }));
  await releaseDinoVprModel();

  report("ランドマークCLIP", 68, "第1ランドマーク認識モデル CLIPを取得中（約190 MB）…");
  await loadPublicLandmarkClassifier((info) => onProgress({ ...info, preloadStage: "ランドマークCLIP" }));
  await releasePublicLandmarkClassifier();

  report("ランドマークSigLIP", 82, "第2ランドマーク認識モデル SigLIPを取得中（約218 MB）…");
  await loadPublicLandmarkSiglipClassifier((info) => onProgress({ ...info, preloadStage: "ランドマークSigLIP" }));
  await releasePublicLandmarkSiglipClassifier();

  report("完了", 100, "2種類のランドマークAI・OCR・全国位置データ・座標特徴の初回準備が完了しました。", {
    coordinateEmbeddings: coordinateCacheStats.total,
    cachedCoordinateEmbeddings: coordinateCacheStats.cached,
    computedCoordinateEmbeddings: coordinateCacheStats.computed
  });
  return {
    galleryEntries: gallery.length,
    japanGalleryEntries: japanCoordinates.length,
    nationwideGridEntries: coordinateCacheStats.nationwideGridEntries || 0,
    landPolygonCount: polygons.length,
    coordinateCacheStats,
    modelWeightsEstimateMB: Math.round((MODEL_WEIGHT_ESTIMATE_MB
      + 15 + PUBLIC_LANDMARK_CLIP_WEIGHT_ESTIMATE_MB
      + PUBLIC_LANDMARK_SIGLIP_WEIGHT_ESTIMATE_MB) * 10) / 10,
    elapsedMs: Date.now() - startedAt
  };
}
