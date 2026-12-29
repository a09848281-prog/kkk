let extractorPromise;
const TRANSFORMERS_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1",
  "https://esm.sh/@huggingface/transformers@3.8.1?bundle",
  "https://unpkg.com/@huggingface/transformers@3.8.1"
];
const MODEL_ID = "Xenova/dinov2-base";
const MAX_REFERENCE_IMAGES = 2;
const VECTOR_CACHE = new Map();

export async function loadLandmarks() {
  const response = await fetch(new URL("../data/landmarks.json?v=0.4.0", import.meta.url), { cache: "no-cache" });
  if (!response.ok) throw new Error("公開ランドマーク一覧を読み込めませんでした (HTTP " + response.status + ")。");
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error("公開ランドマークデータの形式が正しくありません。");
  return items.filter((item) => item && typeof item.id === "string"
    && typeof item.name === "string" && typeof item.region === "string"
    && Number.isFinite(item.lat) && Number.isFinite(item.lon)
    && item.lat >= -90 && item.lat <= 90 && item.lon >= -180 && item.lon <= 180
    && typeof item.query === "string" && item.query.length > 0);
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
  throw new Error("AIランタイムの取得に失敗しました。CDNへの接続・コンテンツブロッカー・通信制限を確認してください。 " + errors.join(" | "));
}

function installResilientFetch(env) {
  if (typeof globalThis.fetch !== "function") return;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  env.fetch = async (input, options = {}) => {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await nativeFetch(input, options);
        if (response.ok || (response.status < 500 && response.status !== 429)) return response;
        lastError = new Error("モデル配信サーバーがHTTP " + response.status + "を返しました。");
        try { await response.body?.cancel(); } catch { /* ignore */ }
      } catch (error) {
        lastError = error;
      }
      if (options.signal?.aborted) throw new Error("モデル取得がキャンセルされました。");
      if (attempt < 2) await delay(500 * (attempt + 1));
    }
    throw new Error("モデルファイルの取得に3回失敗しました: " + (lastError?.message || String(lastError)));
  };
}

export async function loadDinoModel(onProgress = () => {}) {
  if (extractorPromise) return extractorPromise;

  extractorPromise = (async () => {
    onProgress({ status: "runtime", message: "Transformers.js 3.8.1を読み込み中…" });
    const { pipeline, env } = await importTransformers();
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    env.useWasmCache = true;
    if (env.backends?.onnx?.wasm) {
      env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(4, Number(navigator.hardwareConcurrency) || 2));
    }
    installResilientFetch(env);

    const strategies = [];
    if (typeof navigator !== "undefined" && navigator.gpu
      && typeof navigator.gpu.requestAdapter === "function") {
      const adapter = await withTimeout(
        navigator.gpu.requestAdapter(),
        8000,
        "WebGPUアダプターの確認がタイムアウトしました。"
      ).catch(() => null);
      if (adapter) strategies.push({ device: "webgpu", dtype: "fp16", label: "WebGPU FP16 約173MB" });
    }
    strategies.push(
      { device: "wasm", dtype: "q8", label: "WASM Q8 約91MB" },
      { device: "wasm", dtype: "q4", label: "WASM Q4 約56MB" }
    );

    const failures = [];
    for (const strategy of strategies) {
      try {
        onProgress({
          status: "runtime",
          message: "DINOv2-base / " + strategy.label + " を準備中…"
        });
        const extractor = await withTimeout(
          pipeline("image-feature-extraction", MODEL_ID, {
            device: strategy.device,
            dtype: strategy.dtype,
            progress_callback: (info) => onProgress(toProgressInfo(info))
          }),
          300000,
          "DINOv2-base " + strategy.label + " の取得・初期化が5分でタイムアウトしました。"
        );
        extractor.novaModelInfo = strategy;
        onProgress({
          status: "ready",
          message: "DINOv2-base / " + strategy.label + " の読み込みが完了しました。"
        });
        return extractor;
      } catch (error) {
        failures.push(strategy.label + ": " + (error?.message || String(error)));
        onProgress({
          status: "runtime",
          message: strategy.label + "で失敗。次の実行方式へ切り替えます…"
        });
      }
    }
    throw new Error("DINOv2-baseを初期化できませんでした。 " + failures.join(" | "));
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

  // DINOv2-base returns 768 channels. For raw [1, tokens, hidden], use CLS.
  let length = data.length;
  if (dims.length >= 2 && dims[0] === 1 && Number.isInteger(dims[dims.length - 1])) {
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
  if (!(imageInput instanceof Blob) && typeof imageInput !== "string"
    && !(typeof HTMLCanvasElement !== "undefined" && imageInput instanceof HTMLCanvasElement)
    && !(typeof OffscreenCanvas !== "undefined" && imageInput instanceof OffscreenCanvas)) {
    throw new TypeError("AI特徴抽出には画像BlobまたはCanvasを渡してください。");
  }

  let output;
  try {
    // Pass Blob/Canvas directly. Do not pass blob: URLs that require another fetch().
    output = await withTimeout(
      extractor(imageInput, { pool: true }),
      120000,
      "DINOv2画像特徴抽出が120秒でタイムアウトしました。"
    );
  } catch (pooledError) {
    try {
      output = await withTimeout(
        extractor(imageInput),
        120000,
        "DINOv2画像特徴抽出（raw）が120秒でタイムアウトしました。"
      );
    } catch (rawError) {
      throw new Error("画像のAI特徴抽出に失敗しました。画像をブラウザで表示できる形式か、通信が安定しているか確認してください。pool: "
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

function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

async function fetchRetry(url, options = {}, timeoutMs = 30000) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetchWithTimeout(url, options, timeoutMs);
      if (response.ok) return response;
      lastError = new Error("HTTP " + response.status);
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      lastError = error;
    }
    if (attempt < 2) await delay(400 * (attempt + 1));
  }
  throw new Error("公開参照データの取得に失敗しました: " + (lastError?.message || String(lastError)));
}

export async function findCommonsImages(query, limit = MAX_REFERENCE_IMAGES) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", origin: "*",
    generator: "search", gsrsearch: query, gsrnamespace: "6", gsrlimit: "10",
    prop: "imageinfo", iiprop: "url", iiurlwidth: "640"
  }).toString();

  const response = await fetchRetry(url, { mode: "cors" });
  const json = await response.json();
  const pages = json?.query?.pages || [];
  const seen = new Set();
  const images = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    const imageUrl = info?.thumburl || info?.url;
    if (!imageUrl || seen.has(imageUrl)) continue;
    seen.add(imageUrl);
    images.push({ url: imageUrl, title: page.title || query });
    if (images.length >= Math.max(1, Math.min(3, limit))) break;
  }
  if (!images.length) throw new Error("公開参照画像が見つかりませんでした。");
  return images;
}

async function fetchImageBlob(url) {
  const response = await fetchRetry(url, { mode: "cors" }, 45000);
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("参照データが画像形式ではありません。");
  if (blob.size > 20 * 1024 * 1024) throw new Error("参照画像が大きすぎます（20MB超）。");
  return blob;
}

async function vectorForReference(extractor, reference) {
  if (VECTOR_CACHE.has(reference.url)) return VECTOR_CACHE.get(reference.url);
  const promise = (async () => {
    const blob = await fetchImageBlob(reference.url);
    return extractImageVector(extractor, blob);
  })();
  VECTOR_CACHE.set(reference.url, promise);
  try {
    return await promise;
  } catch (error) {
    VECTOR_CACHE.delete(reference.url);
    throw error;
  }
}

export async function compareAgainstPublicLandmarks(file, landmarks, onProgress = () => {}) {
  if (!(file instanceof Blob)) throw new TypeError("比較する写真を選択してください。");
  if (!Array.isArray(landmarks) || landmarks.length === 0) {
    throw new Error("比較できる公開ランドマークが登録されていません。");
  }

  const extractor = await loadDinoModel(onProgress);
  onProgress({ status: "analysis", message: "選択した写真の特徴をDINOv2-baseで抽出中…" });
  const sourceVector = await extractImageVector(extractor, file);
  const results = [];

  for (let i = 0; i < landmarks.length; i++) {
    const landmark = landmarks[i];
    onProgress({
      status: "matching",
      index: i + 1,
      count: landmarks.length,
      message: "複数の公開参照画像を照合中… " + (i + 1) + " / " + landmarks.length
    });

    try {
      const references = await findCommonsImages(landmark.query, MAX_REFERENCE_IMAGES);
      const scores = [];
      const failures = [];
      for (const reference of references) {
        try {
          const vector = await vectorForReference(extractor, reference);
          const cosine = cosineSimilarity(sourceVector, vector);
          if (cosine < -1) throw new Error("AI類似度の計算に失敗しました。");
          scores.push({ ...reference, cosine });
        } catch (error) {
          failures.push(error?.message || String(error));
        }
      }
      if (!scores.length) throw new Error(failures.join(" / ") || "照合可能な参照画像がありません。");

      scores.sort((a, b) => b.cosine - a.cosine);
      const best = scores[0].cosine;
      const second = scores.length > 1 ? scores[1].cosine : best;
      const combined = scores.length > 1 ? best * 0.7 + second * 0.3 : best;
      results.push({
        ...landmark,
        imageUrl: scores[0].url,
        imageTitle: scores[0].title,
        cosine: combined,
        bestCosine: best,
        evidenceCount: scores.length,
        similarity: Math.max(0, Math.min(100, Math.round(combined * 100))),
        evidence: scores.map((entry) => ({ title: entry.title, cosine: entry.cosine }))
      });
    } catch (error) {
      results.push({
        ...landmark,
        error: error?.message || String(error),
        similarity: null
      });
    }
  }

  const ranked = results.filter((item) => Number.isFinite(item.similarity))
    .sort((a, b) => b.cosine - a.cosine);
  if (!ranked.length) {
    const reasons = results.map((item) => item.name + ": " + item.error).join(" / ");
    throw new Error("参照画像を1件も照合できませんでした。 " + reasons);
  }
  return ranked;
}
