let extractorPromise;

export async function loadLandmarks() {
  const response = await fetch(new URL("../data/landmarks.json?v=0.2.1", import.meta.url));
  if (!response.ok) throw new Error("公開ランドマーク一覧を読み込めませんでした。");
  return response.json();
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

export async function loadDinoModel(onProgress = () => {}) {
  if (extractorPromise) return extractorPromise;

  extractorPromise = (async () => {
    onProgress({ status: "runtime", message: "Transformers.js 3.8.1を読み込み中…" });
    const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1");
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    env.backends.onnx.wasm.numThreads = 1;

    onProgress({ status: "runtime", message: "DINOv2-small / ONNX WASM を準備中…" });
    const extractor = await pipeline(
      "image-feature-extraction",
      "Xenova/dinov2-small",
      {
        device: "wasm",
        dtype: "q8",
        progress_callback: (info) => onProgress(toProgressInfo(info))
      }
    );
    onProgress({ status: "ready", message: "DINOv2-smallの読み込みが完了しました。" });
    return extractor;
  })().catch((error) => {
    extractorPromise = null;
    throw error;
  });

  return extractorPromise;
}

async function extractVector(extractor, imageUrl) {
  const output = await extractor(imageUrl, { pooling: "mean", normalize: true });
  const values = output?.data ? Array.from(output.data) : [];
  if (!values.length || values.some((value) => !Number.isFinite(value))) {
    throw new Error("AI特徴ベクトルを取得できませんでした。");
  }
  return values;
}

function cosineSimilarity(a, b) {
  if (a.length !== b.length || !a.length) return -1;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return -1;
  return dot / Math.sqrt(normA * normB);
}

async function findCommonsThumbnail(query) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "6",
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url",
    iiurlwidth: "480"
  }).toString();

  const response = await fetch(url);
  if (!response.ok) throw new Error("Wikimedia Commonsの検索に失敗しました。");
  const json = await response.json();
  const pages = json?.query?.pages || [];
  const imagePage = pages.find((page) => page.imageinfo?.[0]?.thumburl);
  if (!imagePage) throw new Error("参照画像が見つかりませんでした。");
  return { url: imagePage.imageinfo[0].thumburl, title: imagePage.title };
}

async function fetchAsObjectUrl(url) {
  const response = await fetch(url, { mode: "cors" });
  if (!response.ok) throw new Error("参照画像を取得できませんでした。");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("参照データが画像ではありません。");
  return URL.createObjectURL(blob);
}

export async function compareAgainstPublicLandmarks(file, landmarks, onProgress = () => {}) {
  if (!file) throw new Error("比較する写真を選択してください。");
  const extractor = await loadDinoModel(onProgress);
  const sourceUrl = URL.createObjectURL(file);

  try {
    onProgress({ status: "analysis", message: "選択した写真の特徴を抽出中…" });
    const sourceVector = await extractVector(extractor, sourceUrl);
    const results = [];

    for (let i = 0; i < landmarks.length; i++) {
      const landmark = landmarks[i];
      onProgress({
        status: "matching",
        index: i + 1,
        count: landmarks.length,
        message: "公開参照画像を照合中… " + (i + 1) + " / " + landmarks.length
      });

      let objectUrl;
      try {
        const reference = await findCommonsThumbnail(landmark.query);
        objectUrl = await fetchAsObjectUrl(reference.url);
        const vector = await extractVector(extractor, objectUrl);
        const cosine = cosineSimilarity(sourceVector, vector);
        results.push({
          ...landmark,
          imageUrl: reference.url,
          imageTitle: reference.title,
          cosine,
          similarity: Math.max(0, Math.min(100, Math.round(cosine * 100)))
        });
      } catch (error) {
        results.push({ ...landmark, error: error.message, similarity: null });
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    }

    return results
      .filter((item) => Number.isFinite(item.similarity))
      .sort((a, b) => b.cosine - a.cosine);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}
