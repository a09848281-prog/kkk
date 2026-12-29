const MAX_ANALYSIS_EDGE = 1600;
const OPEN_CV_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@5.0.0-release.1/dist/opencv.js",
  "https://unpkg.com/@techstark/opencv-js@5.0.0-release.1/dist/opencv.js",
  "https://docs.opencv.org/5.0.0/opencv.js"
];

let openCvPromise;

export async function analyzeImageFile(file) {
  if (!(file instanceof Blob)) throw new TypeError("画像ファイルが正しくありません。");
  const bitmap = await createBitmap(file);
  try {
    const longestEdge = Math.max(bitmap.width, bitmap.height);
    if (!longestEdge) throw new Error("画像の幅または高さが0です。");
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
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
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
    throw new Error("ブラウザがこの画像形式を画素解析できません: " + (error?.message || error));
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

function hasOrbApi(cv) {
  return !!cv && !!cv.Mat && !!cv.KeyPointVector && (
    typeof cv.ORB_create === "function"
    || typeof cv.ORB?.create === "function"
    || typeof cv.ORB === "function"
  );
}

function getCvCandidate(moduleObject) {
  return window.cv || globalThis.cv || moduleObject?.cv || moduleObject;
}

function loadOpenCvFromSource(source, onProgress) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timerId = 0;
    let pollId = 0;
    const previousModule = window.Module;
    const moduleObject = previousModule && typeof previousModule === "object"
      ? previousModule
      : {};
    const previousReady = moduleObject.onRuntimeInitialized;
    const previousAbort = moduleObject.onAbort;
    const script = document.createElement("script");

    const cleanup = (restoreModule) => {
      window.clearTimeout(timerId);
      window.clearInterval(pollId);
      script.onerror = null;
      script.onload = null;
      if (restoreModule && window.Module === moduleObject) {
        if (previousModule === undefined) delete window.Module;
        else window.Module = previousModule;
      }
      if (restoreModule) script.remove();
    };

    const finish = (error, cv) => {
      if (settled) return;
      settled = true;
      cleanup(!!error);
      if (error) reject(error);
      else resolve(cv);
    };

    const tryReady = () => {
      const candidate = getCvCandidate(moduleObject);
      if (hasOrbApi(candidate)) finish(null, candidate);
      else if (candidate && typeof candidate.then === "function") {
        candidate.then((resolved) => {
          if (hasOrbApi(resolved)) finish(null, resolved);
        }).catch((error) => finish(error));
      }
    };

    moduleObject.onRuntimeInitialized = function (...args) {
      try { previousReady?.apply(this, args); } catch { /* preserve application readiness */ }
      tryReady();
      onProgress("OpenCV.jsのWASM初期化通知を受信しました。");
    };
    moduleObject.onAbort = function (reason) {
      try { previousAbort?.call(this, reason); } catch { /* ignore previous callback errors */ }
      finish(new Error("OpenCV WASMが中断されました: " + String(reason || "unknown")));
    };

    window.Module = moduleObject;
    script.async = false;
    script.type = "text/javascript";
    script.src = source;
    script.onload = () => {
      onProgress("OpenCV.jsスクリプト取得完了。WASMの起動を待っています…");
      tryReady();
    };
    script.onerror = () => finish(new Error("OpenCVスクリプトの取得に失敗しました: " + new URL(source).host));

    timerId = window.setTimeout(() => {
      finish(new Error("OpenCV WASM初期化が90秒でタイムアウトしました: " + new URL(source).host));
    }, 90000);

    pollId = window.setInterval(tryReady, 150);
    onProgress("OpenCV.js取得中: " + new URL(source).host);
    document.head.append(script);
  });
}

async function loadOpenCV(onProgress = () => {}) {
  const current = getCvCandidate(window.Module);
  if (hasOrbApi(current)) return current;
  if (openCvPromise) return openCvPromise;

  openCvPromise = (async () => {
    const failures = [];
    for (const source of OPEN_CV_SOURCES) {
      try {
        const cv = await loadOpenCvFromSource(source, onProgress);
        if (!hasOrbApi(cv)) throw new Error("OpenCVが起動しましたがORB APIが見つかりません。");
        onProgress("OpenCV.js / WASM / ORB の初期化完了");
        return cv;
      } catch (error) {
        failures.push(error?.message || String(error));
        onProgress("この配信元を利用できません。次を試します…");
      }
    }
    throw new Error("OpenCV.jsを3つの配信元から読み込めませんでした。詳細: " + failures.join(" | "));
  })().catch((error) => {
    openCvPromise = null;
    throw error;
  });
  return openCvPromise;
}

function makeFastBriefFallback(canvas, maxPoints = 1200) {
  const maxEdge = 960;
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const width = Math.max(1, Math.round(canvas.width * scale));
  const height = Math.max(1, Math.round(canvas.height * scale));
  const sample = document.createElement("canvas");
  sample.width = width;
  sample.height = height;
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("JavaScript特徴点解析用Canvasを作成できません。");
  ctx.drawImage(canvas, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }

  const ring = [
    [0,-3],[1,-3],[2,-2],[3,-1],[3,0],[3,1],[2,2],[1,3],
    [0,3],[-1,3],[-2,2],[-3,1],[-3,0],[-3,-1],[-2,-2],[-1,-3]
  ];
  const candidates = [];
  const threshold = 22;
  const rowStride = width;

  for (let y = 8; y < height - 8; y++) {
    for (let x = 8; x < width - 8; x++) {
      const center = gray[y * rowStride + x];
      const values = ring.map(([dx, dy]) => gray[(y + dy) * rowStride + x + dx]);
      let best = 0;
      for (let start = 0; start < 16; start++) {
        let bright = 0, dark = 0, score = 0;
        for (let step = 0; step < 9; step++) {
          const delta = values[(start + step) & 15] - center;
          if (delta > threshold) { bright++; score += delta; }
          else if (delta < -threshold) { dark++; score -= delta; }
          else break;
        }
        if (bright === 9 || dark === 9) best = Math.max(best, score);
      }
      if (best > 0) candidates.push({ x, y, score: best });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selected = [];
  const occupied = new Uint8Array(width * height);
  for (const point of candidates) {
    let near = false;
    for (let dy = -4; dy <= 4 && !near; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const xx = point.x + dx, yy = point.y + dy;
        if (xx >= 0 && yy >= 0 && xx < width && yy < height && occupied[yy * width + xx]) {
          near = true;
          break;
        }
      }
    }
    if (near) continue;
    selected.push(point);
    occupied[point.y * width + point.x] = 1;
    if (selected.length >= maxPoints) break;
  }

  // Compute an intensity-centroid orientation for each FAST point.
  // The point count is a resilient browser fallback, not a claim that OpenCV ran.
  for (const point of selected) {
    let m10 = 0, m01 = 0;
    for (let dy = -7; dy <= 7; dy++) {
      for (let dx = -7; dx <= 7; dx++) {
        if (dx * dx + dy * dy > 49) continue;
        const value = gray[(point.y + dy) * rowStride + point.x + dx];
        m10 += dx * value;
        m01 += dy * value;
      }
    }
    point.angle = Math.atan2(m01, m10);
  }

  return {
    keypoints: selected.length,
    descriptorRows: selected.length,
    descriptorColumns: 32,
    imageWidth: width,
    imageHeight: height,
    engine: "FAST + oriented BRIEF / JavaScript fallback",
    fallback: true
  };
}

export async function runOrbDetection(canvas, onProgress = () => {}) {
  if (!canvas || !canvas.width || !canvas.height) throw new Error("ORB解析用の画像がありません。");

  try {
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

      if (typeof cv.ORB?.create === "function") {
        orb = cv.ORB.create(2500);
      } else if (typeof cv.ORB_create === "function") {
        orb = cv.ORB_create(2500);
      } else if (typeof cv.ORB === "function") {
        orb = new cv.ORB(2500);
      } else {
        throw new Error("このOpenCVビルドではORB.createが利用できません。");
      }

      onProgress("ORB特徴点を検出中…");
      orb.detectAndCompute(gray, mask, keypoints, descriptors);
      return {
        keypoints: keypoints.size(),
        descriptorRows: descriptors.rows,
        descriptorColumns: descriptors.cols,
        imageWidth: canvas.width,
        imageHeight: canvas.height,
        engine: "OpenCV.js 5.0 / WASM CPU",
        fallback: false
      };
    } finally {
      src?.delete();
      gray?.delete();
      mask?.delete();
      keypoints?.delete();
      descriptors?.delete();
      orb?.delete();
    }
  } catch (error) {
    onProgress("OpenCVを利用できないためJavaScriptのFAST + BRIEFへ切り替えます…");
    const fallback = makeFastBriefFallback(canvas);
    return { ...fallback, warning: error?.message || String(error) };
  }
}

export { makeFastBriefFallback };
