let geoModelsPromise;
let galleryPromise;
const TRANSFORMERS_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1",
  "https://esm.sh/@huggingface/transformers@3.8.1?bundle",
  "https://unpkg.com/@huggingface/transformers@3.8.1"
];
const MODEL_ID = "Xenova/geoclip-large-patch14";
const PROCESSOR_ID = "openai/clip-vit-large-patch14";
const GALLERY_URL = "https://huggingface.co/Xenova/geoclip-large-patch14/resolve/main/gps_gallery/coordinates_100K.json";
const MODEL_WEIGHT_ESTIMATE_MB = 236.8;
const LOGIT_SCALE = Math.exp(3.681034803390503);
const BATCH_SIZE = 512;

export async function loadLandmarks() {
  const response = await fetch(new URL("../data/landmarks.json?v=0.5.0", import.meta.url), { cache: "no-cache" });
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

function createMultiCropCanvases(source, enabled = true) {
  if (!enabled || !source || typeof source.getContext !== "function") return [source];
  const width = source.width, height = source.height;
  if (!width || !height || width === height) return [source];
  const side = Math.min(width, height);
  const maxOriginX = Math.max(0, width - side);
  const maxOriginY = Math.max(0, height - side);
  const points = [
    [Math.round(maxOriginX / 2), Math.round(maxOriginY / 2)],
    [0, 0],
    [maxOriginX, 0],
    [0, maxOriginY],
    [maxOriginX, maxOriginY]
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

export async function locateImageWorldwide(imageInput, landmarks = [], onProgress = () => {}, options = {}) {
  const isCanvas = imageInput && typeof imageInput.getContext === "function";
  const isBlob = typeof Blob !== "undefined" && imageInput instanceof Blob;
  if (!isCanvas && !isBlob) throw new TypeError("位置推定する写真のCanvasまたはBlobを指定してください。");
  const models = await loadGeoClipModels(onProgress);
  progress(onProgress, "analysis", "GeoCLIPで複数領域の画像特徴を計算中…");
  const imageVector = await imageEmbedding(models, imageInput, onProgress, options);

  progress(onProgress, "gallery", "世界のGPS候補ギャラリー（100,000地点）を取得中…");
  const allCoordinates = await loadCoordinateGallery();
  const maxGalleryEntries = Number.isInteger(options.maxGalleryEntries)
    ? Math.max(1, Math.min(allCoordinates.length, options.maxGalleryEntries))
    : allCoordinates.length;
  const coordinates = allCoordinates.slice(0, maxGalleryEntries);
  const scores = new Float64Array(coordinates.length);
  const temperature = LOGIT_SCALE;

  for (let start = 0; start < coordinates.length; start += BATCH_SIZE) {
    const chunk = coordinates.slice(start, Math.min(start + BATCH_SIZE, coordinates.length));
    const flat = new Float32Array(chunk.length * 2);
    for (let i = 0; i < chunk.length; i++) {
      flat[i * 2] = chunk[i][0];
      flat[i * 2 + 1] = chunk[i][1];
    }

    const tensor = new models.Tensor("float32", flat, [chunk.length, 2]);
    let output;
    try {
      output = await withTimeout(models.locationModel({ location: tensor }), 120000,
        "GeoCLIP GPS候補の計算が120秒でタイムアウトしました。");
    } catch (error) {
      throw new Error("GeoCLIPの座標モデル推論に失敗しました（" + start + " / " + coordinates.length + "）: "
        + (error?.message || String(error)));
    }

    const rows = normalizedRows(output?.location_embeds, chunk.length);
    if (rows.columns !== imageVector.length) {
      throw new Error("GeoCLIPの画像埋め込みとGPS埋め込みの次元が一致しません: image="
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
      scores[start + i] = (dot / Math.sqrt(normSquared)) * temperature;
    }

    const completed = Math.min(start + chunk.length, coordinates.length);
    const percent = completed / coordinates.length * 100;
    progress(onProgress, "matching",
      "GeoCLIPが世界のGPS座標を照合中… " + completed.toLocaleString() + " / " + coordinates.length.toLocaleString(),
      { index: completed, count: coordinates.length, progress: percent });
    await delay(0);
  }

  let maxScore = -Infinity;
  for (const value of scores) maxScore = Math.max(maxScore, value);
  let sumExp = 0;
  const expScores = new Float64Array(scores.length);
  for (let i = 0; i < scores.length; i++) {
    const value = Math.exp(scores[i] - maxScore);
    expScores[i] = value;
    sumExp += value;
  }
  if (!Number.isFinite(sumExp) || sumExp <= 0) throw new Error("GeoCLIPスコアの正規化に失敗しました。");

  const topK = Math.max(1, Math.min(20, Number(options.topK) || 10));
  const indices = topIndices(scores, topK);
  const results = indices.map((coordinateIndex, rankIndex) => {
    const [lat, lon] = coordinates[coordinateIndex];
    const nearest = nearestLandmark(lat, lon, landmarks);
    const probability = expScores[coordinateIndex] / sumExp;
    const distanceLabel = nearest
      ? " · 最寄り名所: " + nearest.name + "（約" + nearest.distanceKm.toFixed(1) + " km）"
      : "";
    return {
      id: "geo-" + coordinateIndex,
      name: nearest && nearest.distanceKm <= 25 ? nearest.name + "周辺" : "座標候補 #" + (rankIndex + 1),
      region: "GeoCLIP GPSギャラリーの推定座標" + distanceLabel,
      lat,
      lon,
      geoCandidate: true,
      geoRank: rankIndex + 1,
      probability,
      similarity: Number((probability * 100).toFixed(4)),
      imageUrl: "",
      imageTitle: "GeoCLIP · 最大5クロップ · 100,000地点",
      rankingScore: Number(scores[coordinateIndex].toFixed(6)),
      scoreMeaning: "GeoCLIP照合スコア（確率ではありません）"
    };
  });

  progress(onProgress, "ready", "GeoCLIPの世界規模位置推定が完了しました。");
  return results;
}

export async function compareAgainstPublicLandmarks(file, landmarks, onProgress = () => {}) {
  return locateImageWorldwide(file, landmarks, onProgress);
}

export function loadDinoModel(onProgress = () => {}) {
  // Compatibility alias for older callers. The active model is GeoCLIP.
  return loadGeoClipModels(onProgress);
}
