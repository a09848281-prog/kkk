let extractorPromise;

export async function loadLandmarks() {
  const response = await fetch(new URL("../data/landmarks.json", import.meta.url));
  if (!response.ok) throw new Error("公開ランドマーク一覧を読み込めませんでした。");
  return response.json();
}

export async function loadDinoModel(onProgress = () => {}) {
  if (extractorPromise) return extractorPromise;
  extractorPromise = (async () => {
    onProgress("Transformers.jsを読み込み中…");
    const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2");
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    env.backends.onnx.wasm.numThreads = 1;
    onProgress("DINOv2-smallの量子化ONNXモデルを準備中…");
    const extractor = await pipeline(
      "image-feature-extraction",
      "Xenova/dinov2-small",
      { device: "wasm", dtype: "q8" }
    );
    onProgress("WASM AIモデルの準備が完了しました。");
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
    action: "query", format: "json", formatversion: "2", origin: "*",
    generator: "search", gsrsearch: query, gsrnamespace: "6", gsrlimit: "8",
    prop: "imageinfo", iiprop: "url", iiurlwidth: "480"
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
    onProgress("アップロード写真の特徴を抽出中…");
    const sourceVector = await extractVector(extractor, sourceUrl);
    const results = [];
    for (let i = 0; i < landmarks.length; i++) {
      const landmark = landmarks[i];
      onProgress("公開参照画像を照合中… " + (i + 1) + " / " + landmarks.length);
      let objectUrl;
      try {
        const reference = await findCommonsThumbnail(landmark.query);
        objectUrl = await fetchAsObjectUrl(reference.url);
        const vector = await extractVector(extractor, objectUrl);
        const cosine = cosineSimilarity(sourceVector, vector);
        results.push({
          ...landmark, imageUrl: reference.url, imageTitle: reference.title, cosine,
          similarity: Math.max(0, Math.min(100, Math.round((cosine + 1) * 50)))
        });
      } catch (error) {
        results.push({ ...landmark, error: error.message, similarity: null });
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    }
    return results.filter((item) => Number.isFinite(item.similarity))
      .sort((a, b) => b.cosine - a.cosine);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}
