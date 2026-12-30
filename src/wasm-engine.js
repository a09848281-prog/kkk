const MAX_ANALYSIS_EDGE = 1280;
const OPEN_CV_MODULE_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@5.0.0-release.1/+esm",
  "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.12.0-release.1/+esm",
  "https://esm.sh/@techstark/opencv-js@5.0.0-release.1?bundle"
];
const OPEN_CV_CLASSIC_SOURCES = [
  "https://docs.opencv.org/4.12.0/opencv.js",
  "https://docs.opencv.org/4.10.0/opencv.js",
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
  let bitmapError;
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) return bitmap;
      bitmap.close?.();
      throw new Error("createImageBitmap returned an empty image.");
    } catch (error) {
      bitmapError = error;
    }
  }

  // Safari / Android browser fallback: decode the local Blob through an
  // HTMLImageElement, never through a remote URL or fetch(blob:...).
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.onload = null;
        img.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error("画像の読み込みが30秒でタイムアウトしました。")), 30000);
      img.onload = () => finish();
      img.onerror = () => finish(new Error("ブラウザがこの画像形式をデコードできません。"));
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) {
      throw new Error("画像の幅または高さが0です。");
    }
    return {
      image: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close() { URL.revokeObjectURL(url); }
    };
  } catch (imageError) {
    URL.revokeObjectURL(url);
    throw new Error(
      "画像をデコードできませんでした。JPEG / PNG / WebPへ変換して再試行してください。 "
      + "createImageBitmap: " + (bitmapError?.message || "非対応")
      + " / HTMLImageElement: " + (imageError?.message || String(imageError))
    );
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

async function unwrapOpenCvModule(moduleValue) {
  let candidate = moduleValue?.default ?? moduleValue?.cv ?? moduleValue;
  if (candidate && typeof candidate.then === "function") {
    candidate = await withTimeout(candidate, 90000, "OpenCV WASMモジュールの初期化がタイムアウトしました。");
  }
  if (hasOrbApi(candidate)) return candidate;

  const nested = candidate?.default ?? candidate?.cv;
  if (hasOrbApi(nested)) return nested;

  if (candidate && typeof candidate.onRuntimeInitialized === "function") {
    await withTimeout(new Promise((resolve) => {
      const prior = candidate.onRuntimeInitialized;
      candidate.onRuntimeInitialized = function (...args) {
        try { prior.apply(this, args); } catch { /* do not interrupt initialization */ }
        resolve();
      };
    }), 90000, "OpenCV WASMランタイムの起動がタイムアウトしました。");
    if (hasOrbApi(candidate)) return candidate;
  }

  throw new Error("OpenCVモジュールは読み込めましたが、Mat / ORB API が見つかりません。");
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
    })
  ]).finally(() => window.clearTimeout(timer));
}

async function loadOpenCvModuleSource(source, onProgress) {
  onProgress("OpenCV ES module取得中: " + new URL(source).host);
  const imported = await withTimeout(import(source), 30000,
    "OpenCV ES moduleの取得が30秒でタイムアウトしました: " + new URL(source).host);
  const cv = await unwrapOpenCvModule(imported);
  onProgress("OpenCV ES moduleのWASM初期化完了");
  return cv;
}

async function loadOpenCvClassicSource(source, onProgress) {
  onProgress("OpenCV classic build取得中: " + new URL(source).host);
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const priorModule = window.Module;
  const moduleObject = priorModule && typeof priorModule === "object" ? priorModule : {};
  const previousReady = moduleObject.onRuntimeInitialized;
  const previousAbort = moduleObject.onAbort;
  let settled = false;
  const finish = (error, value) => {
    if (settled) return;
    settled = true;
    if (error) rejectReady(error);
    else resolveReady(value);
  };

  moduleObject.onRuntimeInitialized = function (...args) {
    try { previousReady?.apply(this, args); } catch { /* ignore previous callback error */ }
    const candidate = getCvCandidate(moduleObject);
    if (hasOrbApi(candidate)) finish(null, candidate);
    else if (candidate && typeof candidate.then === "function") {
      candidate.then((cv) => finish(null, cv)).catch((error) => finish(error));
    }
    onProgress("OpenCV WASMランタイム初期化通知を受信しました。");
  };
  moduleObject.onAbort = function (reason) {
    try { previousAbort?.call(this, reason); } catch { /* ignore previous callback error */ }
    finish(new Error("OpenCV WASMが中断されました: " + String(reason || "unknown")));
  };
  window.Module = moduleObject;

  const script = document.createElement("script");
  script.async = false;
  script.src = source;
  const loaded = new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () => reject(new Error("OpenCV classic buildの取得に失敗しました。"));
    document.head.append(script);
  });

  try {
    await withTimeout(loaded, 60000, "OpenCV classic buildのダウンロードがタイムアウトしました。");
    const globalCandidate = getCvCandidate(moduleObject);
    if (hasOrbApi(globalCandidate)) return globalCandidate;
    if (globalCandidate && typeof globalCandidate.then === "function") {
      const resolvedGlobal = await withTimeout(globalCandidate, 90000, "OpenCV WASMの起動がタイムアウトしました。");
      if (!hasOrbApi(resolvedGlobal)) throw new Error("OpenCV WASMは起動しましたがORB APIがありません。");
      return resolvedGlobal;
    }
    const resolved = await withTimeout(ready, 90000, "OpenCV WASM初期化通知を受信できませんでした。");
    if (!hasOrbApi(resolved)) throw new Error("OpenCV classic buildからORB APIを取得できません。");
    return resolved;
  } finally {
    script.onload = null;
    script.onerror = null;
    if (window.Module === moduleObject) {
      if (priorModule === undefined) delete window.Module;
      else window.Module = priorModule;
    }
    // Do not remove an initialized script: its runtime owns global WASM symbols.
    if (!settled && document.head.contains(script)) script.remove();
  }
}

async function loadOpenCV(onProgress = () => {}) {
  const current = window.cv || globalThis.cv;
  if (hasOrbApi(current)) return current;
  if (openCvPromise) return openCvPromise;

  openCvPromise = (async () => {
    const failures = [];
    for (const source of OPEN_CV_MODULE_SOURCES) {
      try {
        return await loadOpenCvModuleSource(source, onProgress);
      } catch (error) {
        failures.push(source + ": " + (error?.message || String(error)));
      }
    }

    for (const source of OPEN_CV_CLASSIC_SOURCES) {
      try {
        return await loadOpenCvClassicSource(source, onProgress);
      } catch (error) {
        failures.push(source + ": " + (error?.message || String(error)));
      }
    }

    throw new Error("OpenCV.jsのESMとclassic buildをすべて試しましたが初期化できませんでした。 " + failures.join(" | "));
  })().catch((error) => {
    openCvPromise = null;
    throw error;
  });
  return openCvPromise;
}

function createBriefPattern() {
  let seed = 0x6d2b79f5;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const points = [];
  while (points.length < 512) {
    const x = Math.round(next() * 14 - 7);
    const y = Math.round(next() * 14 - 7);
    if (x * x + y * y > 49) continue;
    points.push([x, y]);
  }
  return points;
}

const BRIEF_PATTERN = createBriefPattern();

function makeFastBriefFallback(canvas, maxPoints = 800) {
  if (!canvas || !canvas.width || !canvas.height) throw new Error("特徴点解析用画像が空です。");
  const maxEdge = 720;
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

  if (width < 20 || height < 20) {
    return {
      keypoints: 0, descriptorRows: 0, descriptorColumns: 32,
      descriptors: new Uint8Array(0), keypointPositions: [], imageWidth: width, imageHeight: height,
      engine: "FAST + oriented BRIEF / JavaScript fallback", fallback: true
    };
  }

  const ringX = new Int8Array([0,1,2,3,3,3,2,1,0,-1,-2,-3,-3,-3,-2,-1]);
  const ringY = new Int8Array([-3,-3,-2,-1,0,1,2,3,3,3,2,1,0,-1,-2,-3]);
  const candidates = [];
  const threshold = 22;
  const rowStride = width;

  // FAST-9 contiguous bright/dark arc detector. A doubled ring handles wrap-around.
  for (let y = 8; y < height - 8; y += 1) {
    const row = y * rowStride;
    for (let x = 8; x < width - 8; x += 1) {
      const center = gray[row + x];
      let arcBright = 0, arcDark = 0;
      let bestScore = 0;
      let cornerFound = false;
      for (let i = 0; i < 24; i++) {
        const ringIndex = i & 15;
        const delta = gray[(y + ringY[ringIndex]) * rowStride + x + ringX[ringIndex]] - center;

        if (delta > threshold) {
          arcBright++;
          if (arcBright >= 9) { bestScore = Math.max(bestScore, delta); cornerFound = true; }
        } else {
          arcBright = 0;
        }

        if (delta < -threshold) {
          arcDark++;
          if (arcDark >= 9) { bestScore = Math.max(bestScore, -delta); cornerFound = true; }
        } else {
          arcDark = 0;
        }
        if (cornerFound) break;
      }

      if (cornerFound) candidates.push({ x, y, score: bestScore });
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
    if (selected.length >= Math.max(1, Math.min(1500, maxPoints))) break;
  }

  const radius = 7;
  for (const point of selected) {
    let m10 = 0, m01 = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const value = gray[(point.y + dy) * rowStride + point.x + dx];
        m10 += dx * value;
        m01 += dy * value;
      }
    }
    point.angle = Math.atan2(m01, m10);
  }

  // 256-bit oriented BRIEF descriptors (32 bytes per keypoint).
  const descriptors = new Uint8Array(selected.length * 32);
  for (let i = 0; i < selected.length; i++) {
    const point = selected[i];
    const c = Math.cos(point.angle);
    const s = Math.sin(point.angle);
    const base = i * 32;
    for (let bit = 0; bit < 256; bit++) {
      const [ax, ay] = BRIEF_PATTERN[bit * 2];
      const [bx, by] = BRIEF_PATTERN[bit * 2 + 1];
      const x1 = point.x + Math.round(ax * c - ay * s);
      const y1 = point.y + Math.round(ax * s + ay * c);
      const x2 = point.x + Math.round(bx * c - by * s);
      const y2 = point.y + Math.round(bx * s + by * c);
      if (gray[y1 * rowStride + x1] < gray[y2 * rowStride + x2]) {
        descriptors[base + (bit >> 3)] |= 1 << (bit & 7);
      }
    }
  }

  return {
    keypoints: selected.length,
    descriptorRows: selected.length,
    descriptorColumns: 32,
    descriptors,
    keypointPositions: selected.map((point) => ({ x: point.x / width, y: point.y / height })),
    imageWidth: width,
    imageHeight: height,
    engine: "FAST-9 + oriented BRIEF-256 / JavaScript fallback",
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
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Canvasの2Dコンテキストを取得できません。");
      const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
      // OpenCV.js recommends matFromImageData for the canvas->Mat path.
      // It bypasses a second image decode step that can fail on mobile browsers.
      src = typeof cv.matFromImageData === "function"
        ? cv.matFromImageData(imageData)
        : cv.imread(canvas);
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
    try {
      const fallback = makeFastBriefFallback(canvas, 1200);
      return { ...fallback, warning: error?.message || String(error) };
    } catch (fallbackError) {
      throw new Error("OpenCV ORBとJavaScript FAST+BRIEFの両方に失敗しました。OpenCV: "
        + (error?.message || String(error)) + " / FAST+BRIEF: "
        + (fallbackError?.message || String(fallbackError)));
    }
  }
}

export { makeFastBriefFallback };
