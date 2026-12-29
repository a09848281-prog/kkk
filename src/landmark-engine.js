let geoModelsPromise;
let galleryPromise;
let dinoVprPromise;
const TRANSFORMERS_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1",
  "https://esm.sh/@huggingface/transformers@3.8.1?bundle",
  "https://unpkg.com/@huggingface/transformers@3.8.1"
];
const MODEL_ID = "Xenova/geoclip-large-patch14";
const DINO_VPR_MODEL_ID = "onnx-community/dinov2-small-ONNX";
const PROCESSOR_ID = "openai/clip-vit-large-patch14";
const GALLERY_URL = "https://huggingface.co/Xenova/geoclip-large-patch14/resolve/main/gps_gallery/coordinates_100K.json";
const MODEL_WEIGHT_ESTIMATE_MB = 236.8;
const LOGIT_SCALE = Math.exp(3.681034803390503);
const BATCH_SIZE = 256;

export async function loadLandmarks() {
  const response = await fetch(new URL("../data/landmarks.json?v=0.10.0", import.meta.url), { cache: "no-cache" });
  if (!response.ok) throw new Error("補助ランドマーク一覧を読み込めませんでした (HTTP " + response.status + ")。");
  const items = await response.json();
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
  const failures = [];
  for (const source of TRANSFORMERS_SOURCES) {
    try {
      progress(onProgress, "runtime", "Transformers.js 3.8.1を取得中: " + new URL(source).host);
      const module = await withTimeout(
        import(source),
        30000,
        "Transformers.jsの取得が30秒でタイムアウトしました: " + new URL(source).host
      );
      const required = ["AutoModel", "AutoProcessor", "RawImage", "Tensor"];
      const missing = required.filter((key) => !module[key]);
      if (missing.length) throw new Error("必要なAI APIがありません: " + missing.join(", "));
      return module;
    } catch (error) {
      failures.push(source + ": " + (error?.message || String(error)));
    }
  }
  throw new Error("AIランタイムの取得に失敗しました。CDN・通信制限・コンテンツブロッカーを確認してください。 " + failures.join(" | "));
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

  const nativeFetch = globalThis.fetch.bind(globalThis);
  env.fetch = async (input, options = {}) => {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await nativeFetch(input, options);
        if (response.ok || (response.status < 500 && response.status !== 429)) return response;
        lastError = new Error("HTTP " + response.status);
        try { await response.body?.cancel(); } catch { /* ignored */ }
      } catch (error) {
        lastError = error;
      }
      if (options.signal?.aborted) throw new Error("モデル取得がキャンセルされました。");
      if (attempt < 2) await delay(600 * (attempt + 1));
    }
    throw new Error("モデルの取得に3回失敗しました: " + (lastError?.message || String(lastError)));
  };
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
    const processor = await withTimeout(
      AutoProcessor.from_pretrained(PROCESSOR_ID),
      120000,
      "CLIP画像プロセッサーの取得が2分でタイムアウトしました。"
    );

    let visionModel;
    let locationModel;
    try {
      progress(onProgress, "runtime", "GeoCLIP画像モデル Q4（約199 MB）を取得・初期化中…");
      visionModel = await withTimeout(
        AutoModel.from_pretrained(MODEL_ID, {
          model_file_name: "vision_model",
          dtype: "q4",
          device: "wasm",
          progress_callback: modelProgress(onProgress, "vision_model_q4.onnx")
        }),
        900000,
        "GeoCLIP画像モデルの取得・初期化が15分でタイムアウトしました。"
      );

      progress(onProgress, "runtime", "GeoCLIP GPS座標モデル Q4（約37.8 MB）を取得・初期化中…");
      locationModel = await withTimeout(
        AutoModel.from_pretrained(MODEL_ID, {
          model_file_name: "location_model",
          dtype: "q4",
          device: "wasm",
          progress_callback: modelProgress(onProgress, "location_model_q4.onnx")
        }),
        300000,
        "GeoCLIP座標モデルの取得・初期化が5分でタイムアウトしました。"
      );

      progress(onProgress, "ready", "GeoCLIP Q4 / WASM の準備完了（モデル重み合計 約237 MB）", {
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
    const extractor = await withTimeout(
      transformers.pipeline("image-feature-extraction", DINO_VPR_MODEL_ID, {
        device: "wasm",
        dtype: "q4",
        progress_callback: modelProgress(onProgress, "dinov2_small_q4.onnx")
      }),
      600000,
      "DINOv2-smallの取得・初期化が10分でタイムアウトしました。"
    );
    progress(onProgress, "dino-ready", "DINOv2-small Q4 / WASMの準備完了。");
    return { extractor, modelId: DINO_VPR_MODEL_ID, device: "wasm" };
  })().catch((error) => {
    dinoVprPromise = null;
    throw error;
  });
  return dinoVprPromise;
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

export async function extractDinoVprEmbedding(model, canvas) {
  if (!model?.extractor || !canvas || typeof canvas.getContext !== "function") {
    throw new TypeError("DINOv2画像照合に必要なモデルまたはCanvasがありません。");
  }
  const output = await withTimeout(
    model.extractor(canvas),
    120000,
    "DINOv2画像特徴抽出が120秒でタイムアウトしました。"
  );
  return poolDinoVprFeatures(output);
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
        let response;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            response = await withTimeout(fetch(url, { mode: "cors", cache: "force-cache" }), 45000,
              "GPSギャラリー取得が45秒でタイムアウトしました。");
            if (response.ok) break;
            throw new Error("HTTP " + response.status);
          } catch (error) {
            failures.push(url + ": " + (error?.message || String(error)));
            if (attempt < 2) await delay(500 * (attempt + 1));
          }
        }
        if (!response?.ok) continue;
        const data = await response.json();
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
    const url = new URL("../data/japan-land.json?v=0.10.0", import.meta.url);
    const response = await withTimeout(fetch(url, { cache: "force-cache" }), 45000,
      "日本の陸地境界データ取得が45秒でタイムアウトしました。");
    if (!response.ok) throw new Error("日本の陸地境界データを取得できません (HTTP " + response.status + ")。");
    const data = await response.json();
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
        polygons.push({ rings, bounds });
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

function createMultiCropCanvases(source, enabled = true) {
  if (!enabled || !source || typeof source.getContext !== "function") return [source];
  const width = source.width, height = source.height;
  if (!width || !height || width === height) return [source];
  const side = Math.min(width, height);
  const maxOriginX = Math.max(0, width - side);
  const maxOriginY = Math.max(0, height - side);
  // Three balanced crops keep context while reducing vision-model inference
  // and peak memory by 40% compared with the previous five-crop pass.
  const points = maxOriginX >= maxOriginY
    ? [
        [Math.round(maxOriginX / 2), 0],
        [0, 0],
        [maxOriginX, 0]
      ]
    : [
        [0, Math.round(maxOriginY / 2)],
        [0, 0],
        [0, maxOriginY]
      ];
  const unique = new Set();
  const crops = [];
  for (const [sx, sy] of points) {
    const key = sx + ":" + sy;
    if (unique.has(key)) continue;
    unique.add(key);
    const crop = document.createElement("canvas");
    crop.width = 320;
    crop.height = 320;
    const context = crop.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("AIマルチクロップCanvasを作成できません。");
    context.drawImage(source, sx, sy, side, side, 0, 0, 320, 320);
    crops.push(crop);
  }
  return crops.length ? crops : [source];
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

async function embedRawImage(models, input, label = "写真") {
  let image;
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
      image = await withTimeout(models.RawImage.fromBlob(input), 90000,
        label + "のデコードが90秒でタイムアウトしました。");
    } else {
      throw new TypeError(label + "の入力形式が未対応です。");
    }
    const inputs = await withTimeout(models.processor(image), 90000,
      label + "の画像前処理が90秒でタイムアウトしました。");
    const output = await withTimeout(models.visionModel(inputs), 180000,
      label + "のGeoCLIP特徴抽出が3分でタイムアウトしました。");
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
    const crops = isCanvas
      ? createMultiCropCanvases(imageInput, options.multiCrop !== false)
      : [imageInput];
    const vectors = [];
    for (let index = 0; index < crops.length; index++) {
      onProgress({
        status: "analysis",
        message: "GeoCLIP画像特徴を抽出中… crop " + (index + 1) + " / " + crops.length
      });
      vectors.push(await embedRawImage(models, crops[index], "画像crop " + (index + 1)));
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

async function scoreCoordinates(models, imageVector, coordinates, onProgress, phase, progressStart, progressSpan) {
  const ranked = [];
  if (!coordinates.length) return ranked;
  for (let start = 0; start < coordinates.length; start += BATCH_SIZE) {
    const chunk = coordinates.slice(start, Math.min(start + BATCH_SIZE, coordinates.length));
    const flat = new Float32Array(chunk.length * 2);
    for (let i = 0; i < chunk.length; i++) {
      flat[i * 2] = chunk[i].lat;
      flat[i * 2 + 1] = chunk[i].lon;
    }
    const tensor = new models.Tensor("float32", flat, [chunk.length, 2]);
    let output;
    try {
      output = await withTimeout(models.locationModel({ location: tensor }), 120000,
        "GeoCLIPの日本国内候補計算が120秒でタイムアウトしました。");
    } catch (error) {
      throw new Error("GeoCLIP座標モデルの" + phase + "に失敗しました（"
        + start + " / " + coordinates.length + "）: " + (error?.message || String(error)));
    }
    const rows = normalizedRows(output?.location_embeds, chunk.length);
    if (rows.columns !== imageVector.length) {
      throw new Error("GeoCLIP画像・座標特徴の次元が一致しません: image="
        + imageVector.length + ", location=" + rows.columns);
    }
    for (let i = 0; i < chunk.length; i++) {
      const offset = i * rows.columns;
      let dot = 0, normSquared = 0;
      for (let j = 0; j < rows.columns; j++) {
        const value = Number(rows.data[offset + j]);
        if (!Number.isFinite(value)) throw new Error("GeoCLIP座標埋め込みに不正値があります。");
        dot += imageVector[j] * value;
        normSquared += value * value;
      }
      if (normSquared < 1e-12) throw new Error("GeoCLIP座標埋め込みがゼロです。");
      ranked.push({
        lat: chunk[i].lat,
        lon: chunk[i].lon,
        stage: chunk[i].stage || phase,
        score: (dot / Math.sqrt(normSquared)) * LOGIT_SCALE
      });
    }
    const completed = Math.min(start + chunk.length, coordinates.length);
    const percent = progressStart + completed / coordinates.length * progressSpan;
    progress(onProgress, "matching",
      phase + " · 日本国内 " + completed.toLocaleString() + " / " + coordinates.length.toLocaleString(),
      { index: completed, count: coordinates.length, progress: percent, phase });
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

  if (isCanvas) {
    const signal = assessPhotoInformation(imageInput);
    if (!signal.usable) {
      throw new Error("この写真は単色・強いぼけ・情報不足の可能性があり、信頼できる位置候補を作れません。文字・道路・建物・山並みなどが写った写真を使ってください。");
    }
  }

  const models = await loadGeoClipModels(onProgress);
  progress(onProgress, "analysis", "画像を画素データから直接読み取り、GeoCLIP特徴を抽出中…");
  const imageVector = await imageEmbedding(models, imageInput, onProgress, options);

  progress(onProgress, "gallery", "日本の都道府県陸地境界と国内GPS候補を読み込んでいます…");
  const [allCoordinates, landPolygons] = await Promise.all([
    loadCoordinateGallery(),
    loadJapanLandGeometry()
  ]);
  const limit = Number.isInteger(options.maxGalleryEntries)
    ? Math.max(1, Math.min(allCoordinates.length, options.maxGalleryEntries))
    : allCoordinates.length;
  const japanCoordinates = await filterJapanGallery(
    allCoordinates.slice(0, limit), landPolygons, onProgress
  );

  if (japanCoordinates.length < 1) {
    throw new Error("GeoCLIP GPSギャラリー内に日本の陸地候補がありません（"
      + japanCoordinates.length + "地点）。日本の陸地データとGPSギャラリーを取得できたか確認してください。");
  }

  const coarseCount = japanCoordinates.length;
  progress(onProgress, "coarse", "日本国内だけを粗探索中… " + coarseCount.toLocaleString() + "地点");
  const coarse = await scoreCoordinates(
    models, imageVector, japanCoordinates, onProgress,
    "全国粗探索", 8, 48
  );
  const coarseSeeds = selectSpatiallyDistinct(coarse, 14, 8);
  const midGrid = createJapanRefinementGrid(coarseSeeds, landPolygons, {
    radiusKm: 4.5, stepKm: 1.5, decimals: 5, stage: "地域再探索"
  });
  if (!midGrid.length) throw new Error("日本国内の地域再探索地点を作成できませんでした。");
  progress(onProgress, "refine", "上位地域の周辺を約1.5 km間隔で再探索中… "
    + midGrid.length.toLocaleString() + "地点");
  const mid = await scoreCoordinates(
    models, imageVector, midGrid, onProgress,
    "地域再探索", 56, 24
  );

  let fineSeeds = selectSpatiallyDistinct(mid, 6, 1.5);
  if (fineSeeds.length < 3) fineSeeds = selectSpatiallyDistinct(mid, 6, 0.5);
  const fineGrid = createJapanRefinementGrid(fineSeeds, landPolygons, {
    radiusKm: 1.2, stepKm: 0.4, decimals: 5, stage: "詳細再探索"
  });
  if (!fineGrid.length) throw new Error("日本国内の詳細再探索地点を作成できませんでした。");
  progress(onProgress, "fine", "最上位地域を約400 m間隔で詳細再探索中… "
    + fineGrid.length.toLocaleString() + "地点");
  const fine = await scoreCoordinates(
    models, imageVector, fineGrid, onProgress,
    "詳細再探索", 82, 18
  );

  const combined = mergeRankedCoordinates(coarse, mid, fine);
  const topK = Math.max(1, Math.min(20, Number(options.topK) || 10));
  let selected = selectSpatiallyDistinct(combined, topK, 0.8);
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
    const stageLabel = candidate.stage === "詳細再探索" ? "詳細再探索"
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
      imageTitle: "GeoCLIP Japan · coarse-to-fine"
    };
  });

  progress(onProgress, "ready", "日本国内の三段階位置推定が完了しました。", {
    japanGalleryCandidates: coarseCount,
    refinedCandidates: midGrid.length + fineGrid.length,
    topCandidateCount: results.length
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
