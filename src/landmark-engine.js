let extractorPromise;
const TRANSFORMERS_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1",
  "https://esm.sh/@huggingface/transformers@3.8.1?bundle"
];

export async function loadLandmarks() {
  const response = await fetch(new URL("../data/landmarks.json?v=0.3.0", import.meta.url), { cache: "no-cache" });
  if (!response.ok) throw new Error("公開ランドマーク一覧を読み込めませんでした (HTTP " + response.status + ")。");
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error("公開ランドマークデータの形式が正しくありません。");
  return items.filter((item) => item && typeof item.name === "string"
    && Number.isFinite(item.lat) && Number.isFinite(item.lon)
    && item.lat >= -90 && item.lat <= 90 && item.lon >= -180 && item.lon <= 180
    && typeof item.query === "string");
}

function toProgressInfo(info) {
  return {
    status: info?.status || "loading",
    file: info?.file || "",
    name: info?.name || "",
    progress: Number.isFinite(info?.progress) ? info.progress : null,
    loaded: Number.isFinite(info?.loaded) ? info.loaded : null,
    total: Number.isFinite(info?.total) ? info.total : null
  };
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

async function importTransformers() {
  const errors = [];
  for (const source of TRANSFORMERS_SOURCES) {
    try {
      const module = await withTimeout(
        import(source),
        30000,
        "Transformers.jsの取得が30秒でタイムアウトしました: " + source
      );
      if (typeof module.pipeline !== "function") throw new Error("Transformers.jsのpipeline APIが見つかりません。");
      return module;
    } catch (error) {
      errors.push(source + ": " + (error?.message || String(error)));
    }
  }
  throw new Error("AIランタイムの取得に失敗しました。CDNまたはネットワークを確認してください。 " + errors.join(" | "));
}

export async function loadDinoModel(onProgress = () => {}) {
  if (extractorPromise) return extractorPromise;

  extractorPromise = (async () => {
    onProgress({ status: "runtime", message: "Transformers.js 3.8.1を読み込み中…" });
    const { pipeline, env } = await importTransformers();
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    if (env.backends?.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1;

    const failures = [];
    for (const dtype of ["q8", "q4"]) {
      try {
        onProgress({ status: "runtime", message: "DINOv2-small / WASM (" + dtype.toUpperCase() + ") を準備中…" });
        const extractor = await withTimeout(
          pipeline("image-feature-extraction", "Xenova/dinov2-small", {
            device: "wasm",
            dtype,
            progress_callback: (info) => onProgress(toProgressInfo(info))
          }),
          240000,
          "DINOv2-small " + dtype.toUpperCase() + " のモデル取得・初期化が4分でタイムアウトしました。"
        );
        onProgress({ status: "ready", message: "DINOv2-small " + dtype.toUpperCase() + " / WASM の読み込みが完了しました。" });
        return extractor;
      } catch (error) {
        failures.push(dtype + ": " + (error?.message || String(error)));
        onProgress({ status: "runtime", message: dtype.toUpperCase() + "モデルで失敗。別の量子化モデルを試します…" });
      }
    }
    throw new Error("DINOv2-smallのWASMモデルを初期化できませんでした。 " + failures.join(" | "));
  })().catch((error) => {
    extractorPromise = null;
    throw error;
  });

  return extractorPromise;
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

export function embeddingFromTensor(output) {
  const data = output?.data;
  const dims = Array.isArray(output?.dims) ? output.dims : [];
  if (!data || typeof data.length !== "number" || !data.length) {
    throw new Error("AIモデルから特徴テンソルが返されませんでした。");
  }

  // pool:true normally returns [1, hidden]. If the model returns raw
  // [1, tokens, hidden], use the CLS token instead of flattening all tokens.
  let length = data.length;
  if (dims.length >= 3 && dims[0] === 1 && Number.isInteger(dims[dims.length - 1])) {
    length = dims[dims.length - 1];
  } else if (dims.length >= 2 && dims[0] === 1 && Number.isInteger(dims[dims.length - 1])) {
    length = dims[dims.length - 1];
  } else if (dims.length === 1 && Number.isInteger(dims[0])) {
    length = dims[0];
  }
  if (length <= 0 || length > data.length) {
    throw new Error("AI特徴テンソルの形状が正しくありません: " + JSON.stringify(dims));
  }
  const values = data.subarray ? data.subarray(0, length) : Array.prototype.slice.call(data, 0, length);
  return normalizeEmbedding(values);
}

export async function extractImageVector(extractor, imageInput) {
  if (!extractor || typeof extractor !== "function") throw new Error("AI特徴抽出モデルが初期化されていません。");
  let output;
  try {
    // ImageFeatureExtractionPipeline uses the pool option; pooling/normalize
    // are not supported options for this pipeline.
    output = await withTimeout(
      extractor(imageInput, { pool: true }),
      90000,
      "DINOv2画像特徴抽出が90秒でタイムアウトしました。"
    );
  } catch (pooledError) {
    try {
      output = await withTimeout(
        extractor(imageInput),
        90000,
        "DINOv2画像特徴抽出（raw）が90秒でタイムアウトしました。"
      );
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

function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function findCommonsThumbnail(query) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", origin: "*",
    generator: "search", gsrsearch: query, gsrnamespace: "6", gsrlimit: "8",
    prop: "imageinfo", iiprop: "url", iiurlwidth: "480"
  }).toString();
  const response = await fetchWithTimeout(url, { mode: "cors" });
  if (!response.ok) throw new Error("Wikimedia Commons検索エラー (HTTP " + response.status + ")。");
  const json = await response.json();
  const pages = json?.query?.pages || [];
  const imagePage = pages.find((page) => page.imageinfo?.[0]?.thumburl || page.imageinfo?.[0]?.url);
  const imageInfo = imagePage?.imageinfo?.[0];
  const imageUrl = imageInfo?.thumburl || imageInfo?.url;
  if (!imageUrl) throw new Error("公開参照画像が見つかりませんでした。");
  return { url: imageUrl, title: imagePage.title || query };
}

async function fetchAsObjectUrl(url) {
  const response = await fetchWithTimeout(url, { mode: "cors" }, 30000);
  if (!response.ok) throw new Error("参照画像の取得に失敗しました (HTTP " + response.status + ")。");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("参照データが画像形式ではありません。");
  return URL.createObjectURL(blob);
}

export async function compareAgainstPublicLandmarks(file, landmarks, onProgress = () => {}) {
  if (!(file instanceof Blob)) throw new TypeError("比較する写真を選択してください。");
  if (!Array.isArray(landmarks) || landmarks.length === 0) throw new Error("比較できる公開ランドマークが登録されていません。");

  const extractor = await loadDinoModel(onProgress);
  const sourceUrl = URL.createObjectURL(file);
  try {
    onProgress({ status: "analysis", message: "選択した写真の特徴を抽出中…" });
    const sourceVector = await extractImageVector(extractor, sourceUrl);
    const results = [];

    for (let i = 0; i < landmarks.length; i++) {
      const landmark = landmarks[i];
      onProgress({
        status: "matching", index: i + 1, count: landmarks.length,
        message: "公開参照画像を照合中… " + (i + 1) + " / " + landmarks.length
      });
      let objectUrl;
      try {
        const reference = await findCommonsThumbnail(landmark.query);
        objectUrl = await fetchAsObjectUrl(reference.url);
        const vector = await extractImageVector(extractor, objectUrl);
        const cosine = cosineSimilarity(sourceVector, vector);
        if (cosine < -1) throw new Error("AI類似度の計算に失敗しました。");
        results.push({
          ...landmark, imageUrl: reference.url, imageTitle: reference.title, cosine,
          similarity: Math.max(0, Math.min(100, Math.round(cosine * 100)))
        });
      } catch (error) {
        results.push({ ...landmark, error: error?.message || String(error), similarity: null });
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    }

    const ranked = results.filter((item) => Number.isFinite(item.similarity))
      .sort((a, b) => b.cosine - a.cosine);
    if (!ranked.length) {
      const reasons = results.map((item) => item.name + ": " + item.error).join(" / ");
      throw new Error("参照画像を1件も照合できませんでした。 " + reasons);
    }
    return ranked;
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}
