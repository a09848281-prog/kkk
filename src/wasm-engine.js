const MAX_ANALYSIS_EDGE = 1600;
const OPEN_CV_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@5.0.0-release.1/dist/opencv.js",
  "https://unpkg.com/@techstark/opencv-js@5.0.0-release.1/dist/opencv.js",
  "https://docs.opencv.org/4.x/opencv.js"
];

let openCvPromise;

export async function analyzeImageFile(file) {
  const bitmap = await createBitmap(file);
  try {
    const longestEdge = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, MAX_ANALYSIS_EDGE / longestEdge);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvasを初期化できませんでした。");
    ctx.drawImage(bitmap.image || bitmap, 0, 0, width, height);

    const pixels = ctx.getImageData(0, 0, width, height);
    const { edgeDensity, colorDiversity, brightness } = calculateVisualMetrics(pixels);
    return {
      width: bitmap.width,
      height: bitmap.height,
      analysisWidth: width,
      analysisHeight: height,
      edgeDensity,
      colorDiversity,
      brightness,
      canvas
    };
  } finally {
    bitmap.close?.();
  }
}

async function createBitmap(file) {
  if ("createImageBitmap" in window) return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return {
      image: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close() { URL.revokeObjectURL(url); }
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function calculateVisualMetrics(imageData) {
  const { data, width, height } = imageData;
  const pixelCount = width * height;
  const colorBins = new Set();
  const gray = new Uint8Array(pixelCount);
  let brightnessSum = 0;
  let edgeCount = 0;

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const luminance = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    gray[p] = luminance;
    brightnessSum += luminance;
    colorBins.add((r >> 4) << 8 | (g >> 4) << 4 | (b >> 4));
  }

  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const p = y * width + x;
      const gx = -gray[p - width - 1] - 2 * gray[p - 1] - gray[p + width - 1]
        + gray[p - width + 1] + 2 * gray[p + 1] + gray[p + width + 1];
      const gy = -gray[p - width - 1] - 2 * gray[p - width] - gray[p - width + 1]
        + gray[p + width - 1] + 2 * gray[p + width] + gray[p + width + 1];
      if (Math.hypot(gx, gy) > 180) edgeCount++;
    }
  }

  const sampledPixels = Math.max(1, Math.ceil((width - 2) / 2) * Math.ceil((height - 2) / 2));
  return {
    edgeDensity: Number(Math.min(100, edgeCount / sampledPixels * 100).toFixed(1)),
    colorDiversity: Number(Math.min(100, colorBins.size / 4096 * 100).toFixed(1)),
    brightness: Number((brightnessSum / Math.max(1, pixelCount) / 255 * 100).toFixed(1))
  };
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function hasOrbApi(cv) {
  return !!cv && !!cv.Mat && (
    typeof cv.ORB_create === "function"
    || typeof cv.ORB?.create === "function"
    || typeof cv.ORB === "function"
  );
}

function withTimeout(promise, timeoutMs, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => window.setTimeout(() => reject(new Error(message)), timeoutMs))
  ]);
}

async function waitForOpenCvRuntime(timeoutMs = 75000) {
  const started = Date.now();
  let candidate;

  while (Date.now() - started < timeoutMs) {
    candidate = window.cv || globalThis.cv;
    if (candidate && typeof candidate.then === "function") {
      candidate = await withTimeout(candidate, Math.max(1000, timeoutMs - (Date.now() - started)),
        "OpenCVのWASM初期化がタイムアウトしました。");
      if (hasOrbApi(candidate)) return candidate;
    } else if (hasOrbApi(candidate)) {
      return candidate;
    }
    await sleep(120);
  }

  throw new Error("OpenCV.jsは読み込まれましたが、WASMランタイムが初期化されませんでした。");
}

async function loadOpenCvFromSource(source) {
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = source;
    script.onload = resolve;
    script.onerror = () => reject(new Error("スクリプト取得に失敗: " + new URL(source).host));
    document.head.append(script);
  });
  return waitForOpenCvRuntime();
}

async function loadOpenCV(onProgress = () => {}) {
  const current = window.cv || globalThis.cv;
  if (hasOrbApi(current)) return current;
  if (openCvPromise) return openCvPromise;

  openCvPromise = (async () => {
    const failures = [];
    for (let index = 0; index < OPEN_CV_SOURCES.length; index++) {
      const source = OPEN_CV_SOURCES[index];
      onProgress("OpenCV.js取得中 (" + (index + 1) + "/" + OPEN_CV_SOURCES.length + "): " + new URL(source).host);
      try {
        const cv = await loadOpenCvFromSource(source);
        onProgress("OpenCV.js / WASM 初期化完了");
        return cv;
      } catch (error) {
        failures.push(error.message || String(error));
      }
    }
    throw new Error("OpenCV.jsを読み込めませんでした。3つの配信元を試しました。詳細: " + failures.join(" / "));
  })().catch((error) => {
    openCvPromise = null;
    throw error;
  });
  return openCvPromise;
}

export async function runOrbDetection(canvas, onProgress = () => {}) {
  const cv = await loadOpenCV(onProgress);
  let src, gray, mask, keypoints, descriptors, orb;
  try {
    onProgress("画像をOpenCVの行列へ変換中…");
    src = cv.imread(canvas);
    gray = new cv.Mat();
    mask = new cv.Mat();
    keypoints = new cv.KeyPointVector();
    descriptors = new cv.Mat();
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);

    if (typeof cv.ORB_create === "function") {
      orb = cv.ORB_create(2500);
    } else if (typeof cv.ORB?.create === "function") {
      orb = cv.ORB.create(2500);
    } else if (typeof cv.ORB === "function") {
      orb = new cv.ORB(2500);
    } else {
      throw new Error("このOpenCVビルドにORB APIがありません。");
    }
    onProgress("ORB特徴点を検出中…");
    orb.detectAndCompute(gray, mask, keypoints, descriptors);

    return {
      keypoints: keypoints.size(),
      descriptorRows: descriptors.rows,
      descriptorColumns: descriptors.cols,
      imageWidth: canvas.width,
      imageHeight: canvas.height,
      engine: "OpenCV.js / WASM CPU"
    };
  } finally {
    src?.delete();
    gray?.delete();
    mask?.delete();
    keypoints?.delete();
    descriptors?.delete();
    orb?.delete();
  }
}
