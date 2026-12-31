import { makeFastBriefFallback } from "./wasm-engine.js?v=0.22.0";
import { fetchJsonWithRetry, fetchBlobWithRetry } from "./network.js?v=0.22.0";
import {
  loadGeoClipModels,
  extractGeoClipImageEmbedding,
  loadDinoVprModel,
  extractDinoVprAnalysis,
  matchDinoPatchFeatures,
  cosineSimilarity
} from "./landmark-engine.js?v=0.22.0";
import { sampleTerrainProfiles } from "./terrain-engine.js?v=0.22.0";

const TESSERACT_URLS = [
  "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.esm.min.js",
  "https://esm.sh/tesseract.js@6.0.1?bundle"
];
const TESSERACT_WORKER = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js";
const TESSERACT_CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0";
const TESSERACT_LANG = "https://tessdata.projectnaptha.com/4.0.0";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];
let tesseractModulePromise;

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })
  ]).finally(() => clearTimeout(timer));
}

async function loadTesseract() {
  if (tesseractModulePromise) return tesseractModulePromise;
  tesseractModulePromise = (async () => {
    const errors = [];
    for (const url of TESSERACT_URLS) {
      try {
        const module = await withTimeout(import(url), 30000, "OCRライブラリ取得が30秒でタイムアウトしました。");
        const createWorker = module.createWorker || module.default?.createWorker;
        if (typeof createWorker !== "function") throw new Error("createWorker APIがありません。");
        return createWorker;
      } catch (error) {
        errors.push(new URL(url).host + ": " + (error?.message || String(error)));
      }
    }
    throw new Error("OCRエンジンを取得できません: " + errors.join(" / "));
  })().catch((error) => {
    tesseractModulePromise = null;
    throw error;
  });
  return tesseractModulePromise;
}


export async function preloadSceneRecognitionResources(onProgress = () => {}) {
  const createWorker = await loadTesseract();
  let worker;
  try {
    onProgress({ status: "preload-ocr", message: "日本語・英語OCRデータを取得中（初回のみ）…" });
    worker = await withTimeout(createWorker("eng+jpn", 1, {
      workerPath: TESSERACT_WORKER,
      corePath: TESSERACT_CORE,
      langPath: TESSERACT_LANG,
      cachePath: "nova-geo-tesseract-v0.22.0",
      cacheMethod: "write",
      logger: (info) => {
        if (info?.status) onProgress({
          status: "preload-ocr-progress",
          message: "OCRデータ取得: " + info.status,
          progress: Number.isFinite(info.progress) ? info.progress * 100 : null
        });
      }
    }), 300000, "日本語・英語OCRデータの取得が5分でタイムアウトしました。");
    return { languages: ["eng", "jpn"], cached: true };
  } finally {
    try { await worker?.terminate?.(); } catch { /* preserve the original error */ }
  }
}

export function extractOcrSearchPhrases(text, limit = 6) {
  const safeLines = [];
  const phrases = [];
  for (const line of String(text || "").split(/[\r\n]+/)) {
    const value = line.normalize("NFKC").replace(/\s+/g, " ").trim();
    const contactLike = /(?:\b(?:tel|phone|fax|email|e-mail|postal|address)\b|電話|住所|郵便|メール|〒|@)/i.test(value);
    const containsPhoneOrPostcode = /(?:\+?\d[\d\s().-]{7,}\d|\b\d{3}[- ]?\d{4}\b)/.test(value);
    if (contactLike || containsPhoneOrPostcode) continue;
    if (value) safeLines.push(value);
    if (value.length >= 3 && value.length <= 70 && !phrases.includes(value)) phrases.push(value);
  }
  const clean = safeLines.join(" ").normalize("NFKC")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = clean.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,}|[A-Za-z][A-Za-z0-9'-]{2,}/gu) || [];
  for (const token of tokens) {
    if (!phrases.some((phrase) => phrase.includes(token))) phrases.push(token);
  }
  return phrases.slice(0, Math.max(1, Math.min(10, limit)));
}

export function measureImageTextSignal(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return { usable: false, reason: "画像なし", standardDeviation: 0, edgeDensity: 0 };
  const sample = document.createElement("canvas");
  sample.width = 96;
  sample.height = 96;
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) return { usable: true, reason: "Canvas検査不可", standardDeviation: 0, edgeDensity: 1 };
  context.drawImage(canvas, 0, 0, 96, 96);
  const pixels = context.getImageData(0, 0, 96, 96).data;
  const gray = new Uint8Array(96 * 96);
  let sum = 0;
  for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
    const y = Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]);
    gray[p] = y;
    sum += y;
  }
  const mean = sum / gray.length;
  let variance = 0, edges = 0, samples = 0;
  for (let y = 1; y < 95; y++) {
    for (let x = 1; x < 95; x++) {
      const index = y * 96 + x;
      const deltaX = Math.abs(gray[index + 1] - gray[index - 1]);
      const deltaY = Math.abs(gray[index + 96] - gray[index - 96]);
      if (deltaX + deltaY > 54) edges++;
      samples++;
    }
  }
  for (const value of gray) variance += (value - mean) ** 2;
  const standardDeviation = Math.sqrt(variance / gray.length);
  const edgeDensity = edges / Math.max(1, samples);
  return {
    usable: standardDeviation >= 7.5 && edgeDensity >= 0.008,
    reason: standardDeviation < 7.5 && edgeDensity < 0.008 ? "ほぼ単色・低情報画像" : "画像情報あり",
    standardDeviation: Number(standardDeviation.toFixed(2)),
    edgeDensity: Number(edgeDensity.toFixed(4))
  };
}

function cleanOcrToken(value) {
  return String(value || "").normalize("NFKC")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/[\u0000-\u001f]/g, "")
    .trim();
}

export function filterOcrWords(words, minimumConfidence = 65) {
  const accepted = [];
  const seen = new Set();
  for (const word of Array.isArray(words) ? words : []) {
    const text = cleanOcrToken(word?.text);
    const confidence = Number(word?.confidence);
    if (!text || !Number.isFinite(confidence) || confidence < minimumConfidence) continue;
    if (/^(.)\1{3,}$/u.test(text) || /^[\p{P}\p{S}\d]+$/u.test(text)) continue;
    const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    if (japanese ? [...text].length < 2 : text.length < 3) continue;
    const key = text.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    accepted.push({ text, confidence: Math.round(confidence) });
  }
  return accepted;
}

function normalizeOcrComparisonText(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function createOcrContrastCanvas(source) {
  const width = Math.min(1800, Math.max(1, source.width));
  const height = Math.max(1, Math.round(source.height * width / source.width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("OCR補正Canvasを作成できません。");
  context.drawImage(source, 0, 0, width, height);
  const frame = context.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let index = 0, pixel = 0; index < frame.data.length; index += 4, pixel++) {
    const value = Math.round(0.299 * frame.data[index] + 0.587 * frame.data[index + 1] + 0.114 * frame.data[index + 2]);
    gray[pixel] = value;
    histogram[value]++;
  }

  // Otsu thresholding creates an independent high-contrast OCR view.
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i];
  let backgroundWeight = 0, backgroundSum = 0, bestVariance = -1, threshold = 127;
  for (let i = 0; i < 256; i++) {
    backgroundWeight += histogram[i];
    if (!backgroundWeight) continue;
    const foregroundWeight = total - backgroundWeight;
    if (!foregroundWeight) break;
    backgroundSum += i * histogram[i];
    const meanBackground = backgroundSum / backgroundWeight;
    const meanForeground = (sum - backgroundSum) / foregroundWeight;
    const betweenVariance = backgroundWeight * foregroundWeight
      * (meanBackground - meanForeground) ** 2;
    if (betweenVariance > bestVariance) {
      bestVariance = betweenVariance;
      threshold = i;
    }
  }

  const output = context.createImageData(width, height);
  for (let pixel = 0; pixel < gray.length; pixel++) {
    const value = gray[pixel] >= threshold ? 255 : 0;
    const offset = pixel * 4;
    output.data[offset] = value;
    output.data[offset + 1] = value;
    output.data[offset + 2] = value;
    output.data[offset + 3] = 255;
  }
  context.putImageData(output, 0, 0);
  return canvas;
}

export function consensusOcrWords(originalWords, contrastWords, minimumConfidence = 75) {
  const first = filterOcrWords(originalWords, minimumConfidence);
  const second = filterOcrWords(contrastWords, minimumConfidence);
  const firstText = normalizeOcrComparisonText(first.map((word) => word.text).join(" "));
  const secondText = normalizeOcrComparisonText(second.map((word) => word.text).join(" "));
  const agreed = new Map();
  for (const word of [...first, ...second]) {
    const token = normalizeOcrComparisonText(word.text);
    if (!token || token.length < 2) continue;
    if (!firstText.includes(token) || !secondText.includes(token)) continue;
    const current = agreed.get(token);
    if (!current || word.confidence > current.confidence) agreed.set(token, word);
  }
  return [...agreed.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 40);
}

export async function recognizeSceneText(canvas, onProgress = () => {}, options = {}) {
  if (!canvas || !canvas.width || !canvas.height) throw new Error("OCR対象の画像がありません。");
  const fastMode = options.fastMode === true;
  const signal = measureImageTextSignal(canvas);
  if (!signal.usable) {
    onProgress({ status: "ocr-empty", message: "画像に文字を読み取れる輪郭がほとんどないため、誤読防止でOCRを省略しました。" });
    return {
      text: "", confidence: null, phrases: [], words: [],
      rejectedWordCount: 0, skipped: true, agreement: 0, signal
    };
  }

  onProgress({
    status: "ocr",
    message: fastMode ? "OCRを1回だけ実行して場所の手掛かりを抽出中…" : "元画像とコントラスト補正版の2回で文字を検証中…"
  });
  const loadTimeout = fastMode ? 2200 : 30000;
  const createWorker = await withTimeout(loadTesseract(), loadTimeout,
    "OCRライブラリの準備が時間上限に到達しました。");
  let worker;
  try {
    const workerTimeout = fastMode ? 3200 : 240000;
    worker = await withTimeout(createWorker("eng+jpn", 1, {
      workerPath: TESSERACT_WORKER,
      corePath: TESSERACT_CORE,
      langPath: TESSERACT_LANG,
      cachePath: "nova-geo-tesseract-v0.22.0",
      cacheMethod: "write",
      logger: (info) => {
        if (info?.status) onProgress({
          status: "ocr-progress",
          message: fastMode ? "OCR: " + info.status : "OCR二重確認: " + info.status,
          progress: Number.isFinite(info.progress) ? info.progress * (fastMode ? 100 : 50) : null
        });
      }
    }), workerTimeout, "日本語・英語OCRモデルの準備が時間上限に到達しました。");

    await worker.setParameters?.({
      tessedit_pageseg_mode: "11",
      preserve_interword_spaces: "1"
    });

    const originalResult = await withTimeout(worker.recognize(canvas),
      fastMode ? 3000 : 180000,
      fastMode ? "高速OCRが時間上限に到達しました。" : "元画像の文字認識が3分でタイムアウトしました。");

    let accepted;
    let contrastResult = null;
    if (fastMode) {
      // One pass is sufficient for clue extraction in the 20-second prediction path.
      accepted = filterOcrWords(originalResult?.data?.words || [], 75).slice(0, 40);
    } else {
      const contrastCanvas = createOcrContrastCanvas(canvas);
      onProgress({ status: "ocr-progress", message: "2回目: コントラスト補正画像で同じ文字か照合中…", progress: 50 });
      contrastResult = await withTimeout(worker.recognize(contrastCanvas), 180000,
        "補正画像の文字認識が3分でタイムアウトしました。");
      accepted = consensusOcrWords(
        originalResult?.data?.words || [],
        contrastResult?.data?.words || [],
        75
      );
    }
    const meanConfidence = accepted.length
      ? accepted.reduce((total, word) => total + word.confidence, 0) / accepted.length
      : null;
    const text = meanConfidence !== null && meanConfidence >= 75
      ? accepted.map((word) => word.text).join(" ").trim()
      : "";
    const phrases = text ? extractOcrSearchPhrases(text, fastMode ? 3 : 5) : [];

    return {
      text,
      confidence: meanConfidence === null ? null : Number(meanConfidence.toFixed(1)),
      engineConfidence: Number.isFinite(originalResult?.data?.confidence)
        ? originalResult.data.confidence : null,
      phrases,
      words: accepted,
      rejectedWordCount: Math.max(0,
        (originalResult?.data?.words?.length || 0)
          + (contrastResult?.data?.words?.length || 0)
          - accepted.length * (fastMode ? 1 : 2)),
      skipped: false,
      fastMode,
      agreement: fastMode ? 0 : accepted.length,
      signal
    };
  } finally {
    try { await worker?.terminate?.(); } catch { /* worker shutdown is best-effort */ }
  }
}
async function fetchJson(url, timeoutMs = 25000, options = {}) {
  return fetchJsonWithRetry(url, {
    mode: "cors", headers: { Accept: "application/json" }
  }, {
    attempts: options.attempts ?? 3,
    timeoutMs,
    baseDelayMs: options.baseDelayMs ?? 450,
    maxDelayMs: options.maxDelayMs ?? 2400
  });
}

function metadataValue(metadata, key) {
  const value = metadata?.[key]?.value;
  return value === undefined || value === null ? "" : String(value).replace(/<[^>]*>/g, "").trim();
}

function readImageMetadata(info, key) {
  const item = Array.isArray(info?.metadata)
    ? info.metadata.find((entry) => entry?.name === key || entry?.tag === key)
    : null;
  if (item?.value !== undefined && item?.value !== null) return item.value;
  return metadataValue(info?.extmetadata, key);
}

export function parseOptionalCoordinate(value, min, max, reference = "") {
  if (value === undefined || value === null || value === "") return null;
  if (Array.isArray(value)) {
    const parts = value.map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      value = parts[0] + parts[1] / 60 + parts[2] / 3600;
    } else if (parts.length === 1) {
      value = parts[0];
    }
  }
  const source = String(value).replace(/<[^>]*>/g, "").trim();
  const values = source.match(/[+-]?\d+(?:\.\d+)?/g) || [];
  if (!values.length) return null;
  let number = Number(values[0]);
  if (values.length >= 2 && values.length <= 3
    && /[°'′"″:]|\b(?:deg|degree)\b/i.test(source)) {
    const degrees = Math.abs(Number(values[0]));
    const minutes = Math.abs(Number(values[1]));
    const seconds = values.length === 3 ? Math.abs(Number(values[2])) : 0;
    number = degrees + minutes / 60 + seconds / 3600;
    if (Number(values[0]) < 0) number *= -1;
  }
  const hemisphere = (String(reference) + " " + source).match(/[SW]/i)?.[0]?.toUpperCase();
  if (hemisphere === "S" || hemisphere === "W") number = -Math.abs(number);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return number;
}

export async function searchCommonsImages(ocrText, geoCandidates = [], onProgress = () => {}, landmarkQueries = [], options = {}) {
  const phrases = extractOcrSearchPhrases(ocrText, 5);
  const landmarkTerms = (Array.isArray(landmarkQueries) ? landmarkQueries : [landmarkQueries])
    .map((value) => String(value || "").normalize("NFKC").trim())
    .filter((value) => value.length >= 2 && value.length <= 120);
  for (const item of geoCandidates.slice(0, 4)) {
    if (item?.name && !/^(?:座標候補|日本国内候補)/.test(item.name) && !phrases.includes(item.name)) phrases.push(item.name);
  }
  // Named landmarks are searched first so a blank sky/building photo can still
  // retrieve known public reference photographs even when OCR finds no text.
  const queries = [...new Set([...landmarkTerms, ...phrases])].slice(0, options.fastMode ? 2 : 5);
  if (!queries.length) return [];
  const pages = new Map();
  const failures = [];
  await Promise.all(queries.map(async (query) => {
    onProgress({ status: "commons", message: "Wikimedia Commonsで文字・名所名に一致する公開画像を検索中: " + query });
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      generator: "search",
      gsrsearch: query,
      gsrnamespace: "6",
      gsrlimit: options.fastMode ? "4" : "6",
      prop: "imageinfo",
      iiprop: "url|extmetadata|metadata",
      iiurlwidth: "640",
      origin: "*"
    });
    try {
      const data = await fetchJson(COMMONS_API + "?" + params.toString(),
        options.fastMode ? 3500 : 30000,
        { attempts: options.fastMode ? 1 : 3 });
      for (const page of Object.values(data?.query?.pages || {})) {
        const info = page?.imageinfo?.[0];
        if (!info?.thumburl || !String(info.thumburl).startsWith("https://")) continue;
        const metadata = info.extmetadata || {};
        const lat = parseOptionalCoordinate(readImageMetadata(info, "GPSLatitude"), -90, 90,
          readImageMetadata(info, "GPSLatitudeRef"));
        const lon = parseOptionalCoordinate(readImageMetadata(info, "GPSLongitude"), -180, 180,
          readImageMetadata(info, "GPSLongitudeRef"));
        const item = {
          id: String(page.pageid),
          title: String(page.title || "Commons image"),
          pageUrl: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(String(page.title || "").replace(/ /g, "_")),
          thumbUrl: info.thumburl,
          description: metadataValue(metadata, "ImageDescription").slice(0, 240),
          artist: metadataValue(metadata, "Artist").slice(0, 140),
          license: metadataValue(metadata, "LicenseShortName").slice(0, 60),
          latitude: lat,
          longitude: lon,
          query
        };
        pages.set(item.id, item);
      }
    } catch (error) {
      failures.push(query + ": " + (error?.message || String(error)));
    }
  }));
  const results = [...pages.values()].slice(0, options.fastMode ? 4 : 12);
  if (!results.length && failures.length) {
    onProgress({ status: "commons-warning", message: "Commons検索を利用できませんでした: " + failures.join(" / ") });
  }
  return results;
}

function hammingDistance(a, offsetA, b, offsetB, length) {
  let distance = 0;
  for (let i = 0; i < length; i++) {
    let value = a[offsetA + i] ^ b[offsetB + i];
    value = value - ((value >>> 1) & 0x55);
    value = (value & 0x33) + ((value >>> 2) & 0x33);
    distance += (value + (value >>> 4)) & 0x0f;
  }
  return distance;
}

export function matchBinaryDescriptors(query, reference) {
  const a = query?.descriptors;
  const b = reference?.descriptors;
  const rowsA = Number(query?.descriptorRows) || 0;
  const rowsB = Number(reference?.descriptorRows) || 0;
  const columns = Math.min(Number(query?.descriptorColumns) || 0, Number(reference?.descriptorColumns) || 0);
  if (!a?.length || !b?.length || rowsA < 2 || rowsB < 2 || columns !== 32) {
    return { matches: 0, rawMatches: 0, similarity: 0, mutual: true, geometricInliers: 0, geometricConsistency: 0 };
  }

  const reverseBestDistance = new Uint16Array(rowsB);
  const reverseBestIndex = new Int32Array(rowsB);
  reverseBestDistance.fill(257);
  reverseBestIndex.fill(-1);
  for (let j = 0; j < rowsB; j++) {
    const offsetB = j * columns;
    for (let i = 0; i < rowsA; i++) {
      const distance = hammingDistance(a, i * columns, b, offsetB, columns);
      if (distance < reverseBestDistance[j]) {
        reverseBestDistance[j] = distance;
        reverseBestIndex[j] = i;
      }
    }
  }

  const maxDistance = 76;
  const pairs = [];
  for (let i = 0; i < rowsA; i++) {
    const offsetA = i * columns;
    let best = 257, second = 257, bestIndex = -1;
    for (let j = 0; j < rowsB; j++) {
      const distance = hammingDistance(a, offsetA, b, j * columns, columns);
      if (distance < best) {
        second = best; best = distance; bestIndex = j;
      } else if (distance < second) second = distance;
    }
    if (bestIndex >= 0 && best <= maxDistance && best < second * 0.72
      && reverseBestIndex[bestIndex] === i && reverseBestDistance[bestIndex] === best) {
      pairs.push({ queryIndex: i, referenceIndex: bestIndex });
    }
  }

  const queryPoints = Array.isArray(query?.keypointPositions) ? query.keypointPositions : [];
  const referencePoints = Array.isArray(reference?.keypointPositions) ? reference.keypointPositions : [];
  let geometricInliers = pairs.length;
  let geometricConsistency = null;
  if (queryPoints.length >= rowsA && referencePoints.length >= rowsB && pairs.length >= 3) {
    const dx = [], dy = [];
    for (const pair of pairs) {
      const q = queryPoints[pair.queryIndex], r = referencePoints[pair.referenceIndex];
      if (!Number.isFinite(q?.x) || !Number.isFinite(q?.y)
        || !Number.isFinite(r?.x) || !Number.isFinite(r?.y)) continue;
      dx.push(q.x - r.x);
      dy.push(q.y - r.y);
    }
    const median = (values) => {
      if (!values.length) return 0;
      const sorted = [...values].sort((x, y) => x - y);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const centerX = median(dx), centerY = median(dy);
    const tolerance = 0.16;
    let inliers = 0;
    for (const pair of pairs) {
      const q = queryPoints[pair.queryIndex], r = referencePoints[pair.referenceIndex];
      if (!Number.isFinite(q?.x) || !Number.isFinite(q?.y)
        || !Number.isFinite(r?.x) || !Number.isFinite(r?.y)) continue;
      if (Math.hypot((q.x - r.x) - centerX, (q.y - r.y) - centerY) <= tolerance) inliers++;
    }
    geometricInliers = inliers;
    geometricConsistency = Number((inliers / Math.max(1, pairs.length)).toFixed(3));
  }

  return {
    matches: geometricInliers,
    rawMatches: pairs.length,
    similarity: Number((geometricInliers / Math.max(1, Math.min(rowsA, rowsB)) * 100).toFixed(2)),
    mutual: true,
    geometricInliers,
    geometricConsistency
  };
}
async function canvasFromRemoteImage(url) {
  const blob = await fetchBlobWithRetry(url, { mode: "cors" }, {
    attempts: 3, timeoutMs: 20000, baseDelayMs: 400, maxDelayMs: 1800
  });
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("比較用Canvasを初期化できません。");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close?.();
  }
}

export async function rankCommonsVisualMatches(queryCanvas, references, onProgress = () => {}, options = {}) {
  if (!queryCanvas || !Array.isArray(references) || !references.length) return references || [];
  onProgress({ status: "visual-search", message: "FAST+BRIEF・DINOv2局所パッチを使って公開参照画像を照合中…" });
  const query = makeFastBriefFallback(queryCanvas, 320);
  let dinoModel = null, dinoQuery = null;
  if (options.useDino !== false) {
    try {
      dinoModel = await loadDinoVprModel((info) => {
        if (info?.message) onProgress({ status: "visual-search", message: info.message });
      });
      dinoQuery = await extractDinoVprAnalysis(dinoModel, queryCanvas);
    } catch (error) {
      onProgress({ status: "visual-search-warning", message: "DINOv2の参照画像比較は利用できません。FAST+BRIEFで続行します: " + (error?.message || String(error)) });
    }
  }

  const ranked = [];
  for (let index = 0; index < references.length; index++) {
    const item = references[index];
    try {
      const canvas = await canvasFromRemoteImage(item.thumbUrl);
      const reference = makeFastBriefFallback(canvas, 320);
      const score = matchBinaryDescriptors(query, reference);
      let dinoImageSimilarity = null, dinoPatch = null;
      if (dinoModel && dinoQuery) {
        try {
          const referenceDino = await extractDinoVprAnalysis(dinoModel, canvas);
          dinoImageSimilarity = cosineSimilarity(dinoQuery.embedding, referenceDino.embedding);
          if (dinoQuery.patches && referenceDino.patches) {
            dinoPatch = matchDinoPatchFeatures(dinoQuery.patches, referenceDino.patches);
          }
        } catch (error) {
          item.dinoError = error?.message || String(error);
        }
      }
      ranked.push({
        ...item,
        visualMatches: score.matches,
        visualRawMatches: score.rawMatches,
        visualSimilarity: score.similarity,
        visualGeometricConsistency: score.geometricConsistency,
        dinoImageSimilarity,
        dinoPatch
      });
    } catch (error) {
      ranked.push({ ...item, visualMatches: null, visualSimilarity: null,
        visualError: error?.message || String(error) });
    }
    onProgress({
      status: "visual-search-progress",
      message: "公開画像の局所特徴を照合中… " + (index + 1) + " / " + references.length
    });
  }
  return ranked.sort((a, b) =>
    ((b.dinoPatch?.inliers ?? -1) - (a.dinoPatch?.inliers ?? -1))
    || ((b.dinoImageSimilarity ?? -1) - (a.dinoImageSimilarity ?? -1))
    || ((b.visualMatches ?? -1) - (a.visualMatches ?? -1))
  );
}
function haversineKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function normalizeText(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function summarizeOsmFeatures(elements, candidate, ocrText = "") {
  const words = extractOcrSearchPhrases(ocrText, 12).map(normalizeText).filter((word) => word.length >= 2);
  const seen = new Set();
  const nearby = [];
  for (const element of elements || []) {
    const key = element.type + "/" + element.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const tags = element.tags || {};
    const lat = Number(element.lat ?? element.center?.lat);
    const lon = Number(element.lon ?? element.center?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const distanceKm = haversineKm(candidate.lat, candidate.lon, lat, lon);
    if (distanceKm > 0.75) continue;
    const name = String(tags.name || tags["name:ja"] || tags.brand || tags.operator || "").trim();
    const searchable = normalizeText([name, tags["name:en"], tags["addr:place"], tags["addr:city"]].join(" "));
    const matches = words.filter((word) => searchable.includes(word)).slice(0, 4);
    const kind = tags.highway ? "道路"
      : tags.building ? "建物"
      : tags.waterway || tags.natural === "water" || tags.landuse === "reservoir" ? "水辺"
      : tags.natural === "peak" || tags.natural === "ridge" || tags.natural === "saddle" ? "山・地形"
      : tags.tourism || tags.historic ? "名所"
      : tags.amenity ? "施設"
      : tags.natural ? "自然地形"
      : "地図要素";
    nearby.push({
      id: key, name: name || kind, kind,
      distanceKm,
      matches,
      tags: {
        highway: tags.highway || "",
        building: tags.building || "",
        natural: tags.natural || "",
        waterway: tags.waterway || "",
        tourism: tags.tourism || "",
        historic: tags.historic || ""
      }
    });
  }
  nearby.sort((a, b) => (b.matches.length - a.matches.length) || (a.distanceKm - b.distanceKm));
  const count = (kind) => nearby.filter((item) => item.kind === kind).length;
  return {
    total: nearby.length,
    roads: count("道路"),
    buildings: count("建物"),
    water: count("水辺"),
    terrain: nearby.filter((item) => item.kind === "山・地形" || item.kind === "自然地形").length,
    landmarks: count("名所") + count("施設"),
    textMatches: nearby.filter((item) => item.matches.length).slice(0, 8),
    nearest: nearby.slice(0, 12)
  };
}

export async function inspectCandidateMaps(candidates, ocrText = "", onProgress = () => {}, options = {}) {
  const points = (candidates || []).filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon))
    .slice(0, options.fastMode ? 1 : 3);
  if (!points.length) return [];
  const clauses = [];
  for (const point of points) {
    const lat = point.lat.toFixed(5), lon = point.lon.toFixed(5);
    clauses.push(
      `nwr(around:750,${lat},${lon})["name"];`,
      `nwr(around:750,${lat},${lon})["highway"];`,
      `nwr(around:750,${lat},${lon})["building"];`,
      `nwr(around:750,${lat},${lon})["natural"];`,
      `nwr(around:750,${lat},${lon})["waterway"];`,
      `nwr(around:750,${lat},${lon})["tourism"];`,
      `nwr(around:750,${lat},${lon})["historic"];`
    );
  }
  const query = "[out:json][timeout:25];(" + clauses.join("") + ");out center tags 500;";
  const failures = [];
  for (const endpoint of (options.fastMode ? OVERPASS_ENDPOINTS.slice(0, 1) : OVERPASS_ENDPOINTS)) {
    try {
      onProgress({ status: "osm", message: "OpenStreetMapで候補周辺の道路・建物・水辺・地形を照合中…" });
      const data = await fetchJsonWithRetry(endpoint, {
        method: "POST",
        mode: "cors",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" },
        body: "data=" + encodeURIComponent(query)
      }, { attempts: options.fastMode ? 1 : 2, timeoutMs: options.fastMode ? 3500 : 32000, baseDelayMs: 700, maxDelayMs: 2500 });
      const elements = Array.isArray(data?.elements) ? data.elements : [];
      return points.map((candidate, index) => ({
        candidateId: candidate.id,
        rank: index + 1,
        center: { lat: candidate.lat, lon: candidate.lon },
        ...summarizeOsmFeatures(elements, candidate, ocrText)
      }));
    } catch (error) {
      failures.push(new URL(endpoint).host + ": " + (error?.message || String(error)));
    }
  }
  onProgress({ status: "osm-warning", message: "地図照合APIを利用できません: " + failures.join(" / ") });
  return points.map((candidate, index) => ({
    candidateId: candidate.id, rank: index + 1, total: 0, roads: 0,
    buildings: 0, water: 0, terrain: 0, landmarks: 0, textMatches: [], nearest: [],
    warning: failures.join(" / ")
  }));
}


const KARTAVIEW_PHOTO_API = "https://api.kartaview.org/2.0/photo/";

function streetPhotoItems(payload) {
  const result = payload?.result?.data ?? payload?.data ?? payload?.result?.photos ?? [];
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.data)) return result.data;
  return [];
}

function toHttpsImageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    url.protocol = "https:";
    return url.href;
  } catch {
    return "";
  }
}

export function parseKartaViewPhotos(payload, candidate, limit = 8) {
  const items = streetPhotoItems(payload);
  const results = [];
  const seen = new Set();
  for (const entry of items) {
    const photo = entry?.data && typeof entry.data === "object"
      ? { ...entry, ...entry.data } : entry;
    const id = String(photo?.id ?? photo?.photoId ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const latitude = Number(photo.lat ?? photo.latitude ?? photo.matchLat);
    const longitude = Number(photo.lng ?? photo.lon ?? photo.longitude ?? photo.matchLng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < 20 || latitude > 45.8 || longitude < 122 || longitude > 154.5) continue;

    const visibility = String(photo.visibility || "").toLowerCase();
    const status = String(photo.status || "").toLowerCase();
    const processing = String(photo.autoImgProcessingStatus || "").toLowerCase();
    const processingResult = String(photo.autoImgProcessingResult || "").toLowerCase();
    if (visibility && visibility !== "public") continue;
    if (status && !["active", "available"].includes(status)) continue;
    if (processing && processing !== "finished") continue;
    if (processingResult === "blurred") continue;

    const imageUrl = toHttpsImageUrl(photo.fileurlProc || photo.fileurl || photo.fileUrl
      || photo.fileurlTh || photo.fileurlLTh || photo.thumbnailUrl);
    const thumbUrl = toHttpsImageUrl(photo.fileurlLTh || photo.fileurlTh || photo.thumbnailUrl
      || photo.fileurlProc || photo.fileurl || photo.fileUrl);
    if (!imageUrl || !thumbUrl) continue;

    const distanceKm = haversineKm(candidate.lat, candidate.lon, latitude, longitude);
    if (distanceKm > 0.8) continue;
    results.push({
      id,
      source: "KartaView",
      candidateId: candidate.id,
      candidateRank: candidate.geoRank || null,
      latitude,
      longitude,
      distanceMeters: Math.round(distanceKm * 1000),
      heading: Number.isFinite(Number(photo.heading)) ? Number(photo.heading) : null,
      shotDate: String(photo.shotDate || photo.dateAdded || photo.dateProcessed || ""),
      sequenceId: String(photo.sequenceId || photo.sequence?.id || ""),
      sequenceIndex: Number.isFinite(Number(photo.sequenceIndex)) ? Number(photo.sequenceIndex) : null,
      imageUrl,
      thumbUrl,
      pageUrl: "https://api.kartaview.org/2.0/photo/" + encodeURIComponent(id),
      visualMatches: null,
      visualSimilarity: null,
      visualError: ""
    });
  }
  return results.sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, Math.max(1, limit));
}

export async function searchKartaViewImages(candidates, onProgress = () => {}, options = {}) {
  const points = (candidates || []).filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon))
    .slice(0, options.fastMode ? 2 : 8);
  if (!points.length) return [];
  const responses = [];
  // Keep public API requests in small batches for mobile-network stability.
  for (let batchStart = 0; batchStart < points.length; batchStart += 2) {
    const batch = await Promise.all(points.slice(batchStart, batchStart + 2).map(async (candidate, localIndex) => {
    const index = batchStart + localIndex;
    const params = new URLSearchParams({
      lat: candidate.lat.toFixed(6),
      lng: candidate.lon.toFixed(6),
      zoomLevel: "18",
      radius: "500",
      join: "sequence",
      orderBy: "id",
      orderDirection: "desc"
    });
    onProgress({
      status: "streetview",
      message: "KartaView公開道路画像を候補 #" + (index + 1) + " 周辺で検索中…"
    });
    try {
      const payload = await fetchJson(KARTAVIEW_PHOTO_API + "?" + params.toString(),
        options.fastMode ? 3000 : 18000, { attempts: options.fastMode ? 1 : 3 });
      return parseKartaViewPhotos(payload, candidate, options.fastMode ? 3 : 6);
    } catch (error) {
      onProgress({
        status: "streetview-warning",
        message: "KartaView候補 #" + (index + 1) + " は取得できませんでした: " + (error?.message || String(error))
      });
      return [];
    }
    }));
    responses.push(...batch);
  }
  const merged = new Map();
  for (const item of responses.flat()) {
    const current = merged.get(item.id);
    if (!current || item.distanceMeters < current.distanceMeters) merged.set(item.id, item);
  }
  return [...merged.values()].sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, 8);
}

export async function rankKartaViewMatches(queryCanvas, photos, onProgress = () => {}, options = {}) {
  if (!queryCanvas || !Array.isArray(photos) || !photos.length) return photos || [];
  const queryDescriptors = makeFastBriefFallback(queryCanvas, 320);
  let geoModels = null, geoQueryVector = null;
  let dinoModel = null, dinoQuery = null;
  const useDino = options.useDino !== false;

  if (!options.fastMode) {
    try {
      geoModels = await loadGeoClipModels();
      geoQueryVector = await extractGeoClipImageEmbedding(geoModels, queryCanvas);
    } catch (error) {
      onProgress({ status: "streetview-warning", message: "GeoCLIP画像埋め込み比較は利用できません: " + (error?.message || String(error)) });
    }
  }
  if (useDino && !options.fastMode) {
    try {
      dinoModel = await loadDinoVprModel((info) => {
        if (info?.message) onProgress({ status: "streetview", message: info.message });
      });
      dinoQuery = await extractDinoVprAnalysis(dinoModel, queryCanvas);
    } catch (error) {
      onProgress({ status: "streetview-warning", message: "DINOv2画像・局所パッチ比較は利用できません: " + (error?.message || String(error)) });
    }
  }

  const ranked = [];
  const photoLimit = options.fastMode ? Math.min(2, photos.length) : photos.length;
  for (let index = 0; index < photoLimit; index++) {
    const photo = photos[index];
    try {
      let comparisonCanvas;
      try {
        comparisonCanvas = await canvasFromRemoteImage(photo.imageUrl);
      } catch (primaryError) {
        if (!photo.thumbUrl || photo.thumbUrl === photo.imageUrl) throw primaryError;
        comparisonCanvas = await canvasFromRemoteImage(photo.thumbUrl);
      }

      const referenceDescriptors = makeFastBriefFallback(comparisonCanvas, 320);
      const localScore = matchBinaryDescriptors(queryDescriptors, referenceDescriptors);
      let geoclipImageSimilarity = null;
      let dinoImageSimilarity = null;
      let dinoPatch = null;
      const embeddingErrors = [];

      if (geoModels && geoQueryVector) {
        try {
          const referenceVector = await extractGeoClipImageEmbedding(geoModels, comparisonCanvas);
          geoclipImageSimilarity = cosineSimilarity(geoQueryVector, referenceVector);
        } catch (error) {
          embeddingErrors.push("GeoCLIP: " + (error?.message || String(error)));
        }
      }
      if (dinoModel && dinoQuery) {
        try {
          const referenceDino = await extractDinoVprAnalysis(dinoModel, comparisonCanvas);
          dinoImageSimilarity = cosineSimilarity(dinoQuery.embedding, referenceDino.embedding);
          if (dinoQuery.patches && referenceDino.patches) {
            dinoPatch = matchDinoPatchFeatures(dinoQuery.patches, referenceDino.patches);
          }
        } catch (error) {
          embeddingErrors.push("DINOv2: " + (error?.message || String(error)));
        }
      }

      ranked.push({
        ...photo,
        visualMatches: localScore.matches,
        visualRawMatches: localScore.rawMatches,
        visualSimilarity: localScore.similarity,
        visualGeometricConsistency: localScore.geometricConsistency,
        geoclipImageSimilarity,
        dinoImageSimilarity,
        dinoPatch,
        embeddingError: embeddingErrors.join(" / ")
      });
    } catch (error) {
      ranked.push({
        ...photo,
        visualMatches: null,
        visualSimilarity: null,
        visualGeometricConsistency: null,
        geoclipImageSimilarity: null,
        dinoImageSimilarity: null,
        dinoPatch: null,
        visualError: error?.message || String(error)
      });
    }
    onProgress({
      status: "streetview",
      message: "公開道路画像をFAST+BRIEF幾何照合＋GeoCLIP＋DINOv2局所照合中… " + (index + 1) + " / " + photos.length
    });
    await Promise.resolve();
  }
  return ranked.sort((a, b) =>
    ((b.dinoPatch?.inliers ?? -1) - (a.dinoPatch?.inliers ?? -1))
      || ((b.dinoImageSimilarity ?? -1) - (a.dinoImageSimilarity ?? -1))
      || ((b.geoclipImageSimilarity ?? -1) - (a.geoclipImageSimilarity ?? -1))
      || ((b.visualMatches ?? -1) - (a.visualMatches ?? -1))
      || a.distanceMeters - b.distanceMeters
  );
}

export function fuseLocationEvidence(candidates, evidence = {}, regionalReport = null, landmarkRecognition = null) {
  const osmItems = Array.isArray(evidence.osm) ? evidence.osm : [];
  const commonsItems = Array.isArray(evidence.commons) ? evidence.commons : [];
  const streetItems = Array.isArray(evidence.streetView) ? evidence.streetView : [];
  const bestLandmark = landmarkRecognition?.bestJapanLandmark || null;
  const landmarkConfidence = bestLandmark?.confidenceLevel || "weak";
  const canUseLandmark = Boolean(bestLandmark && bestLandmark.winsOverall
    && ["strong", "medium"].includes(landmarkConfidence)
    && Number.isFinite(bestLandmark.lat) && Number.isFinite(bestLandmark.lon));
  const landmarkPointsFor = (latitude, longitude) => {
    if (!canUseLandmark) return { points: 0, distanceKm: null };
    const distanceKm = haversineKm(latitude, longitude, bestLandmark.lat, bestLandmark.lon);
    if (landmarkConfidence === "strong") {
      return {
        points: distanceKm <= 1.5 ? 96
          : distanceKm <= 5 ? 68
            : distanceKm <= 12 ? 28 : 0,
        distanceKm
      };
    }
    return {
      points: distanceKm <= 1.5 ? 58
        : distanceKm <= 5 ? 36
          : distanceKm <= 10 ? 12 : 0,
      distanceKm
    };
  };

  const ranked = (candidates || []).map((candidate, index) => {
    const osm = osmItems.find((item) => item.candidateId === candidate.id) || null;
    const mapNameMatches = Math.min(3, osm?.textMatches?.length || 0);
    const nearbyCommons = commonsItems.filter((item) => {
      const strongOrb = Number.isFinite(item.visualMatches) && item.visualMatches >= 4;
      const strongDino = Number.isFinite(item.dinoImageSimilarity) && item.dinoImageSimilarity >= 0.78
        && Number(item.dinoPatch?.inliers) >= 8 && Number(item.dinoPatch?.coverage) >= 0.2;
      if (!Number.isFinite(item.latitude) || !Number.isFinite(item.longitude) || (!strongOrb && !strongDino)) return false;
      return haversineKm(candidate.lat, candidate.lon, item.latitude, item.longitude) <= 3;
    });
    const geoGalleryRank = Number(candidate.geoRank) || index + 1;
    const baseRankPoints = Math.max(0, 11 - geoGalleryRank) * 2;
    const mapNamePoints = mapNameMatches * 6;
    const commonsGpsPoints = Math.min(2, nearbyCommons.length) * 10;
    const requireDino = evidence.streetViewDinoEnabled !== false;
    const streetVisualMatches = streetItems.filter((item) => {
      if (item.candidateId !== candidate.id
        || !Number.isFinite(item.geoclipImageSimilarity) || item.geoclipImageSimilarity < 0.84) return false;
      if (requireDino && (!Number.isFinite(item.dinoImageSimilarity) || item.dinoImageSimilarity < 0.78)) return false;
      const orbConsistent = Number(item.visualMatches) >= 4
        && (item.visualGeometricConsistency === null || item.visualGeometricConsistency === undefined
          || Number(item.visualGeometricConsistency) >= 0.45);
      const dinoConsistent = requireDino && Number(item.dinoPatch?.inliers) >= 8
        && Number(item.dinoPatch?.coverage) >= 0.2
        && Number(item.dinoPatch?.geometricConsistency) >= 0.45;
      return orbConsistent || dinoConsistent;
    }).length;
    const regionalMatches = (regionalReport?.strongReferenceMatches || [])
      .filter((item) => item.strongVisualMatch === true && item.candidateId === candidate.id);
    const regionalVisualMatches = regionalMatches.length;
    const landmarkMatch = landmarkPointsFor(candidate.lat, candidate.lon);
    const streetViewPoints = Math.min(2, streetVisualMatches) * 8;
    const regionalVisualPoints = Math.min(2, regionalVisualMatches) * 24;
    const combinedEvidencePoints = baseRankPoints + mapNamePoints + commonsGpsPoints
      + streetViewPoints + regionalVisualPoints + landmarkMatch.points;
    let evidenceStrength = "未検証 — AI類似度の順位のみ";
    if (regionalVisualMatches > 0) evidenceStrength = "公開道路写真で強い視覚一致";
    else if (landmarkMatch.points > 0) {
      evidenceStrength = bestLandmark.name + "のランドマーク認識と位置候補が近接";
    } else if (streetVisualMatches > 0) evidenceStrength = "候補周辺の公開写真と視覚一致";
    else if (mapNameMatches >= 2) evidenceStrength = "画像内の地名と地図名称が複数一致";
    else if (nearbyCommons.length > 0 && mapNameMatches > 0) evidenceStrength = "公開写真の位置情報と地名が一致";
    else if (mapNameMatches === 1) evidenceStrength = "地名の補助一致のみ — 位置は未確定";
    else if (nearbyCommons.length > 0) evidenceStrength = "公開写真の位置情報による補助一致 — 要確認";
    return {
      ...candidate,
      osmEvidence: osm,
      evidence: {
        baseGeoCLIPRank: geoGalleryRank,
        ocrMapNameMatches: mapNameMatches,
        geotaggedVisualMatches: nearbyCommons.length,
        regionalVisualMatches,
        landmarkName: landmarkMatch.points > 0 ? bestLandmark.name : "",
        landmarkRecognitionPoints: landmarkMatch.points,
        distanceToRecognizedLandmarkKm: landmarkMatch.distanceKm,
        landmarkConfidenceLevel: landmarkConfidence,
        baseRankPoints,
        mapNamePoints,
        commonsGpsPoints,
        streetVisualMatches,
        streetViewPoints,
        regionalVisualPoints,
        combinedEvidencePoints
      },
      evidenceStrength
    };
  });

  const strongReferences = Array.isArray(regionalReport?.strongReferenceMatches)
    ? regionalReport.strongReferenceMatches : [];
  const referenceCandidates = [];
  for (const reference of strongReferences) {
    const latitude = Number(reference.photoLat);
    const longitude = Number(reference.photoLon);
    if (reference.strongVisualMatch !== true
      || !Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < 20 || latitude > 45.8 || longitude < 122 || longitude > 154.5
      || !reference.candidateId) continue;
    const duplicate = referenceCandidates.some((candidate) =>
      haversineKm(candidate.lat, candidate.lon, latitude, longitude) < 0.08);
    if (duplicate) continue;
    const sourceId = String(reference.id || reference.intersectionId || referenceCandidates.length).slice(0, 80);
    const regionName = String(reference.regionName || "日本国内").slice(0, 100);
    const landmarkMatch = landmarkPointsFor(latitude, longitude);
    referenceCandidates.push({
      id: "karta-reference-" + sourceId,
      name: "公開道路写真の照合地点",
      municipality: regionName,
      region: regionName + " · KartaView公開写真",
      lat: latitude,
      lon: longitude,
      geoCandidate: true,
      referenceGps: true,
      referencePhotoId: sourceId,
      referencePageUrl: String(reference.pageUrl || ""),
      referenceImageUrl: String(reference.imageUrl || ""),
      referenceThumbUrl: String(reference.thumbUrl || ""),
      referenceDistanceMeters: Number.isFinite(reference.distanceMeters)
        ? Number(reference.distanceMeters) : null,
      referenceCandidateId: String(reference.candidateId),
      geoRank: 0,
      geoClipOriginalRank: null,
      evidence: {
        baseGeoCLIPRank: null,
        ocrMapNameMatches: 0,
        geotaggedVisualMatches: 0,
        regionalVisualMatches: 1,
        landmarkName: landmarkMatch.points > 0 ? bestLandmark.name : "",
        landmarkRecognitionPoints: landmarkMatch.points,
        distanceToRecognizedLandmarkKm: landmarkMatch.distanceKm,
        landmarkConfidenceLevel: landmarkConfidence,
        baseRankPoints: 0,
        mapNamePoints: 0,
        commonsGpsPoints: 0,
        streetVisualMatches: 0,
        streetViewPoints: 0,
        regionalVisualPoints: 72,
        combinedEvidencePoints: 72 + landmarkMatch.points
      },
      evidenceStrength: "公開道路写真の強い視覚・幾何照合。GPSは参照写真の地点で、撮影位置と同一とは限りません。",
      scoreMeaning: "KartaView公開参照画像と視覚・幾何学的一致。GPSは参照写真の地点です。",
      source: "KartaView"
    });
    if (referenceCandidates.length >= 3) break;
  }
  ranked.push(...referenceCandidates);

  const normalizedRefText = (value) => String(value || "").normalize("NFKC")
    .toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const knownLandmarkTerms = [
    ...(bestLandmark ? [bestLandmark.name, bestLandmark.query, ...(bestLandmark.aliases || [])] : []),
    ...(Array.isArray(landmarkRecognition?.topJapanLandmarks)
      ? landmarkRecognition.topJapanLandmarks.slice(0, 5).flatMap((item) =>
          [item?.name, item?.query, ...(item?.aliases || [])]) : []),
    ...(Array.isArray(evidence?.landmarkQueries) ? evidence.landmarkQueries : [])
  ].map(normalizedRefText).filter((value) => value.length >= 2);
  const ocrTerms = extractOcrSearchPhrases(evidence?.ocr?.text || "", 10)
    .map(normalizedRefText).filter((value) => value.length >= 2);
  const commonsReferenceCandidates = [];
  const commonsSeen = new Set();
  for (const reference of commonsItems) {
    const latitude = Number(reference.latitude);
    const longitude = Number(reference.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < 20 || latitude > 45.8 || longitude < 122 || longitude > 154.5) continue;

    const titleText = normalizedRefText(reference.title);
    const descriptionText = normalizedRefText(reference.description);
    const queryText = normalizedRefText(reference.query);
    const searchable = titleText + descriptionText + queryText;
    const textMatchesLandmark = knownLandmarkTerms.length > 0
      && knownLandmarkTerms.some((term) => searchable.includes(term));
    const textMatchesOcr = ocrTerms.length > 0
      && ocrTerms.some((term) => searchable.includes(term));
    if (!textMatchesLandmark && !textMatchesOcr) continue;

    const orbConsistent = Number(reference.visualMatches) >= 8
      && Number(reference.visualGeometricConsistency) >= 0.55;
    const dinoConsistent = Number(reference.dinoImageSimilarity) >= 0.84
      && Number(reference.dinoPatch?.inliers) >= 12
      && Number(reference.dinoPatch?.coverage) >= 0.25
      && Number(reference.dinoPatch?.geometricConsistency) >= 0.5;
    if (!(orbConsistent || dinoConsistent)) continue;

    const key = String(reference.id || reference.pageUrl || reference.title || "");
    if (!key || commonsSeen.has(key)) continue;
    commonsSeen.add(key);
    if (commonsReferenceCandidates.some((item) =>
      haversineKm(item.lat, item.lon, latitude, longitude) < 0.08)) continue;

    const landmarkMatch = landmarkPointsFor(latitude, longitude);
    const sourceId = key.slice(0, 90);
    commonsReferenceCandidates.push({
      id: "commons-reference-" + sourceId,
      name: "公開参照画像の一致地点",
      municipality: bestLandmark?.region || "",
      region: "Wikimedia Commons · " + (reference.query || "公開参照画像"),
      lat: latitude,
      lon: longitude,
      geoCandidate: true,
      referenceGps: true,
      referenceSource: "Wikimedia Commons",
      referencePhotoId: sourceId,
      referencePageUrl: String(reference.pageUrl || ""),
      referenceImageUrl: String(reference.thumbUrl || ""),
      referenceThumbUrl: String(reference.thumbUrl || ""),
      referenceTitle: String(reference.title || ""),
      referenceLicense: String(reference.license || ""),
      referenceArtist: String(reference.artist || ""),
      referenceDistanceMeters: null,
      geoRank: 0,
      geoClipOriginalRank: null,
      evidence: {
        baseGeoCLIPRank: null,
        ocrMapNameMatches: textMatchesOcr ? 1 : 0,
        geotaggedVisualMatches: 0,
        regionalVisualMatches: 0,
        commonsVisualMatches: 1,
        landmarkName: landmarkMatch.points > 0 ? bestLandmark.name : "",
        landmarkRecognitionPoints: landmarkMatch.points,
        distanceToRecognizedLandmarkKm: landmarkMatch.distanceKm,
        landmarkConfidenceLevel: landmarkConfidence,
        baseRankPoints: 0,
        mapNamePoints: 0,
        commonsGpsPoints: 0,
        streetVisualMatches: 0,
        streetViewPoints: 0,
        regionalVisualPoints: 0,
        commonsReferenceVisualPoints: 74,
        combinedEvidencePoints: 74 + landmarkMatch.points
      },
      evidenceStrength: "Wikimedia Commonsの公開参照画像が画像特徴・幾何整合性で強く一致。GPSは参照画像のメタデータです。",
      locationNote: "この座標は照合したWikimedia Commons公開参照画像のGPSメタデータです。元画像の撮影位置そのものとは限らず、参照画像のGPS誤記・引き継ぎの可能性もあります。",
      scoreMeaning: "公開参照画像の局所特徴・幾何一致。座標は参照画像のメタデータです。",
      source: "Wikimedia Commons"
    });
    if (commonsReferenceCandidates.length >= 3) break;
  }
  ranked.push(...commonsReferenceCandidates);

  const exif = evidence?.exif || {};
  const exifLatitude = Number(exif.latitude);
  const exifLongitude = Number(exif.longitude);
  const exifGpsValid = exif.gpsPresent === true
    && Number.isFinite(exifLatitude) && Number.isFinite(exifLongitude)
    && exifLatitude >= 20 && exifLatitude <= 45.8
    && exifLongitude >= 122 && exifLongitude <= 154.5;
  if (exifGpsValid) {
    ranked.push({
      id: "photo-exif-gps",
      name: "写真のEXIF GPS位置",
      municipality: "",
      region: "写真ファイルのGPSメタデータ",
      lat: exifLatitude,
      lon: exifLongitude,
      geoCandidate: true,
      exifGps: true,
      exifAltitude: Number.isFinite(exif.altitude) ? Number(exif.altitude) : null,
      geoRank: 0,
      geoClipOriginalRank: null,
      evidence: {
        baseGeoCLIPRank: null,
        ocrMapNameMatches: 0,
        geotaggedVisualMatches: 0,
        regionalVisualMatches: 0,
        landmarkName: "",
        landmarkRecognitionPoints: 0,
        distanceToRecognizedLandmarkKm: null,
        landmarkConfidenceLevel: "",
        baseRankPoints: 0,
        mapNamePoints: 0,
        commonsGpsPoints: 0,
        streetVisualMatches: 0,
        streetViewPoints: 0,
        regionalVisualPoints: 0,
        exifGpsPoints: 250,
        combinedEvidencePoints: 250
      },
      evidenceStrength: "写真ファイル内に日本国内のEXIF GPS座標があります。",
      locationNote: "この座標は元画像のEXIF GPS記録です。編集・転載・再保存で別の場所のGPSが引き継がれている可能性はあります。",
      scoreMeaning: "元画像ファイルのGPSメタデータ。画像の内容からのAI推定ではありません。",
      source: "EXIF GPS"
    });
  }

  // When both independent landmark models agree, use the landmark as a
  // geographic prior. If no GeoCLIP point is nearby, keep the landmark anchor
  // explicit rather than silently choosing a distant unrelated city.
  if (canUseLandmark) {
    const anchor = landmarkPointsFor(bestLandmark.lat, bestLandmark.lon);
    const hasNearbyGeoCandidate = ranked.some((item) =>
      !item.referenceGps
      && haversineKm(item.lat, item.lon, bestLandmark.lat, bestLandmark.lon)
        <= (landmarkConfidence === "strong" ? 8 : 5));
    ranked.push({
      id: "landmark-anchor-" + String(bestLandmark.id),
      name: bestLandmark.name + "の基準地点",
      municipality: bestLandmark.region || "",
      region: bestLandmark.region || "日本国内ランドマーク",
      lat: Number(bestLandmark.lat),
      lon: Number(bestLandmark.lon),
      geoCandidate: true,
      landmarkAnchor: true,
      landmarkId: bestLandmark.id,
      landmarkConfidenceLevel: landmarkConfidence,
      referenceUrl: bestLandmark.sourceUrl || "",
      geoRank: 0,
      geoClipOriginalRank: null,
      evidence: {
        baseGeoCLIPRank: null,
        ocrMapNameMatches: 0,
        geotaggedVisualMatches: 0,
        regionalVisualMatches: 0,
        landmarkName: bestLandmark.name,
        landmarkRecognitionPoints: anchor.points,
        distanceToRecognizedLandmarkKm: 0,
        landmarkConfidenceLevel: landmarkConfidence,
        baseRankPoints: 0,
        mapNamePoints: 0,
        commonsGpsPoints: 0,
        streetVisualMatches: 0,
        streetViewPoints: 0,
        regionalVisualPoints: 0,
        combinedEvidencePoints: landmarkConfidence === "strong" ? 82 : 48
      },
      evidenceStrength: landmarkConfidence === "strong"
        ? "CLIP・SigLIPの独立一致によるランドマーク基準地点"
        : "CLIP・SigLIPの中程度一致によるランドマーク基準地点",
      locationNote: hasNearbyGeoCandidate
        ? "地図座標はランドマークの基準位置です。撮影位置は周辺のGeoCLIP候補と合わせて確認してください。"
        : "地図座標はランドマークそのものの基準位置です。画像の撮影者が立っていた位置を示すものではありません。",
      scoreMeaning: "ランドマーク認識の地理的基準点。撮影者の立ち位置ではありません。",
      source: "CLIP + SigLIP"
    });
  }

  ranked.sort((a, b) => b.evidence.combinedEvidencePoints - a.evidence.combinedEvidencePoints
    || (a.evidence.baseGeoCLIPRank ?? Number.MAX_SAFE_INTEGER)
      - (b.evidence.baseGeoCLIPRank ?? Number.MAX_SAFE_INTEGER));
  return ranked.map((candidate, index) => ({
    ...candidate,
    geoRank: index + 1,
    fusedRank: index + 1,
    geoClipOriginalRank: candidate.referenceGps || candidate.landmarkAnchor
      ? null : candidate.evidence.baseGeoCLIPRank
  }));
}

export function selectSingleFinalLocation(candidates, evidence = {}, regionalReport = null, landmarkRecognition = null) {
  const ranked = fuseLocationEvidence(candidates, evidence, regionalReport, landmarkRecognition);
  const selected = ranked[0];
  if (!selected) return null;

  const itemEvidence = selected.evidence || {};
  const independentSignals = [
    Number.isFinite(itemEvidence.baseGeoCLIPRank),
    itemEvidence.ocrMapNameMatches >= 2,
    itemEvidence.geotaggedVisualMatches > 0,
    itemEvidence.streetVisualMatches > 0,
    itemEvidence.regionalVisualMatches > 0,
    itemEvidence.landmarkRecognitionPoints > 0
  ].filter(Boolean).length;

  const hasDirectEvidence = selected.exifGps === true
    || (selected.referenceGps === true
      && (itemEvidence.regionalVisualMatches > 0 || itemEvidence.commonsVisualMatches > 0))
    || selected.landmarkAnchor === true;
  if (!hasDirectEvidence && independentSignals < 2) {
    return {
      id: "unresolved",
      name: "撮影場所を特定できませんでした",
      lat: null,
      lon: null,
      isFinalResult: true,
      isFinalAnswer: true,
      isFinalSingleResult: true,
      finalRank: 1,
      unresolved: true,
      confidenceLevel: "低",
      confidenceLabel: "低 — 地理的な裏付けが不足",
      evidenceStrength: "GeoCLIPの類似度順位だけでは場所を決めません。ランドマーク・地名・公開参照画像など、独立した根拠が不足しています。",
      locationNote: "誤った場所を表示しないため、座標の確定を保留しました。屋外の広い範囲や建物・道路などの特徴がはっきり写った画像で再解析してください。",
      hiddenAlternativeCount: Math.max(0, ranked.length - 1),
      evidenceSummary: {
        geoClip: "候補順位のみ・未確認",
        exifGpsPresent: false,
        landmark: itemEvidence.landmarkName || "強い一致なし",
        ocr: itemEvidence.ocrMapNameMatches || 0,
        publicImages: (itemEvidence.geotaggedVisualMatches || 0)
          + (itemEvidence.streetVisualMatches || 0)
          + (itemEvidence.regionalVisualMatches || 0)
          + (itemEvidence.commonsVisualMatches || 0),
        mapRoads: Number(selected.osmEvidence?.roads) || 0,
        mapBuildings: Number(selected.osmEvidence?.buildings) || 0,
        terrain: Array.isArray(evidence.terrain)
          ? evidence.terrain.find((item) => item.candidateId === selected.id) || null : null,
        independentSignals
      }
    };
  }

  let confidenceLevel = "低";
  let confidenceLabel = "参考値 — AI類似度中心";
  if (selected.exifGps === true) {
    confidenceLevel = "高";
    confidenceLabel = "高 — 写真ファイルに日本国内のEXIF GPS記録あり";
  } else if (selected.referenceGps
    && (itemEvidence.regionalVisualMatches > 0 || itemEvidence.commonsVisualMatches > 0)) {
    confidenceLevel = "中";
    confidenceLabel = selected.referenceSource === "Wikimedia Commons"
      ? "中 — Commons公開参照画像の視覚・幾何一致"
      : "中 — 公開道路写真の視覚・幾何一致";
  } else if (selected.landmarkAnchor) {
    confidenceLevel = selected.landmarkConfidenceLevel === "strong" ? "中" : "低";
    confidenceLabel = confidenceLevel + " — ランドマークの基準位置";
  } else if (itemEvidence.landmarkRecognitionPoints >= 68 && independentSignals >= 2) {
    confidenceLevel = "中";
    confidenceLabel = "中 — ランドマーク認識と周辺情報が一致";
  } else if (independentSignals >= 2) {
    confidenceLevel = "中";
    confidenceLabel = "中 — 複数の独立した補助情報が一致";
  }

  return {
    ...selected,
    isFinalResult: true,
    finalRank: 1,
    hiddenAlternativeCount: Math.max(0, ranked.length - 1),
    confidenceLevel,
    confidenceLabel,
    evidenceSummary: {
      geoClip: Number.isFinite(selected.geoClipOriginalRank)
        ? "国内候補 #" + selected.geoClipOriginalRank
        : selected.landmarkAnchor ? "ランドマーク基準位置"
          : selected.exifGps ? "写真のEXIF GPS" : "参照地点",
      exifGpsPresent: selected.exifGps === true,
      landmark: itemEvidence.landmarkName
        ? itemEvidence.landmarkName + " · " + itemEvidence.landmarkConfidenceLevel
        : "強い一致なし",
      ocr: itemEvidence.ocrMapNameMatches || 0,
      publicImages: (itemEvidence.geotaggedVisualMatches || 0)
        + (itemEvidence.streetVisualMatches || 0)
        + (itemEvidence.regionalVisualMatches || 0)
        + (itemEvidence.commonsVisualMatches || 0),
      mapRoads: Number(selected.osmEvidence?.roads) || 0,
      mapBuildings: Number(selected.osmEvidence?.buildings) || 0,
      terrain: Array.isArray(evidence.terrain)
        ? evidence.terrain.find((item) => item.candidateId === selected.id) || null : null,
      independentSignals
    }
  };
}

export async function analyzeSceneEvidence(canvas, candidates, onProgress = () => {}, options = {}) {
  const fastMode = options.fastMode === true;
  const deadlineAt = Number.isFinite(options.deadlineAt) ? options.deadlineAt : Date.now() + 15000;
  const result = {
    streetViewDinoEnabled: !fastMode && options.useDinoVpr !== false,
    ocr: { text: "", confidence: null, phrases: [] },
    commons: [],
    osm: [],
    streetView: [],
    terrain: [],
    warnings: [],
    fastMode
  };
  const withinBudget = async (promise, perStageMs, label, fallback) => {
    const remaining = deadlineAt - Date.now();
    const timeout = Math.min(perStageMs, remaining);
    if (timeout <= 100) return fallback;
    try {
      return await withTimeout(promise, timeout, label + "が予測時間の上限に達しました。");
    } catch (error) {
      result.warnings.push(label + ": " + (error?.message || String(error)));
      return fallback;
    }
  };

  const streetSearchTask = withinBudget(
    searchKartaViewImages(candidates, onProgress, { fastMode }),
    fastMode ? 3600 : 30000,
    "KartaView検索",
    []
  );
  const terrainTask = fastMode
    ? withinBudget(sampleTerrainProfiles(candidates, onProgress, { fastMode: true }),
        1800, "標高照合", [])
    : sampleTerrainProfiles(candidates, onProgress).catch((error) => {
        result.warnings.push("国土地理院DEM: " + (error?.message || String(error)));
        onProgress({ status: "terrain-warning", message: "標高データは利用できません: " + (error?.message || String(error)) });
        return [];
      });

  result.ocr = options.skipOcr
    ? { text: "", confidence: null, phrases: [], words: [], skipped: true, agreement: 0,
        signal: null, warning: "OCRモデルが事前準備されていないため省略しました。" }
    : await withinBudget(
        recognizeSceneText(canvas, onProgress, { fastMode }),
        fastMode ? 7200 : 300000,
        "OCR",
        { text: "", confidence: null, phrases: [], words: [], skipped: true, agreement: 0 }
      );

  const bestLandmark = options.landmarkRecognition?.bestJapanLandmark;
  const rankedLandmarks = Array.isArray(options.landmarkRecognition?.topJapanLandmarks)
    ? options.landmarkRecognition.topJapanLandmarks.slice(0, fastMode ? 2 : 5) : [];
  const landmarkQueries = [...new Map([
    ...(bestLandmark ? [bestLandmark] : []),
    ...rankedLandmarks
  ].flatMap((item) => [item?.query, item?.name, ...(item?.aliases || []).slice(0, 3)])
    .map((value) => String(value || "").normalize("NFKC").trim())
    .filter((value) => value.length >= 2 && value.length <= 120)
    .map((value) => [value.toLocaleLowerCase(), value])).values()];
  result.landmarkQueries = landmarkQueries;

  const commonsTask = (async () => {
    const found = await searchCommonsImages(
      result.ocr.text, candidates, onProgress, landmarkQueries, { fastMode }
    );
    return rankCommonsVisualMatches(canvas, found.slice(0, fastMode ? 2 : 8), onProgress, {
      useDino: options.useDinoVpr !== false && !fastMode,
      fastMode
    });
  })();
  const osmTask = inspectCandidateMaps(candidates, result.ocr.text, onProgress, { fastMode });
  const [commons, osm] = await Promise.all([
    withinBudget(commonsTask, fastMode ? 4200 : 60000, "公開画像照合", []),
    withinBudget(osmTask, fastMode ? 4200 : 65000, "道路・建物地図照合", [])
  ]);
  result.commons = commons;
  result.osm = osm;

  const streetPhotos = await streetSearchTask;
  if (streetPhotos.length && Date.now() < deadlineAt - 250) {
    result.streetView = await withinBudget(
      rankKartaViewMatches(canvas, streetPhotos.slice(0, fastMode ? 2 : 8), onProgress, {
        useDino: options.useDinoVpr !== false && !fastMode,
        fastMode
      }),
      fastMode ? 2200 : 60000,
      "公開道路写真の視覚照合",
      []
    );
  }
  result.terrain = await terrainTask;
  if (Date.now() >= deadlineAt) {
    result.warnings.push("20秒以内の応答を優先し、未完了の追加照合は省略しました。");
  }
  return result;
}
