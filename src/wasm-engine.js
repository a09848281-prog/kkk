const MAX_ANALYSIS_EDGE = 1100;

export async function analyzeImageFile(file) {
  const bitmap = await createBitmap(file);
  try {
    const scale = Math.min(1, MAX_ANALYSIS_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvasを初期化できませんでした。");
    ctx.drawImage(bitmap.image || bitmap, 0, 0, width, height);

    const pixels = ctx.getImageData(0, 0, width, height);
    const { edgeDensity, colorDiversity } = calculateVisualMetrics(pixels);
    const exif = await inspectExif(file);

    return { width: bitmap.width, height: bitmap.height, edgeDensity, colorDiversity,
      exifPresent: exif.present, gpsPresent: exif.gpsPresent, canvas };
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
  const total = width * height;
  const colorBins = new Set();
  let edgeCount = 0;
  const gray = new Uint8Array(total);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    gray[p] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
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
    colorDiversity: Number(Math.min(100, colorBins.size / 4096 * 100).toFixed(1))
  };
}

async function inspectExif(file) {
  if (!file || !/^image\/jpeg$/i.test(file.type)) return { present: false, gpsPresent: false };
  const buffer = await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer();
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) return { present: false, gpsPresent: false };

  let offset = 2;
  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2, false);
    if (length < 2 || offset + 2 + length > view.byteLength) break;
    if (marker === 0xe1 && length >= 10) {
      const start = offset + 4;
      const isExif = view.getUint8(start) === 0x45 && view.getUint8(start + 1) === 0x78
        && view.getUint8(start + 2) === 0x69 && view.getUint8(start + 3) === 0x66
        && view.getUint8(start + 4) === 0 && view.getUint8(start + 5) === 0;
      if (isExif) {
        const tiff = start + 6;
        if (tiff + 8 > view.byteLength) return { present: true, gpsPresent: false };
        const byteOrder = view.getUint16(tiff, false);
        const little = byteOrder === 0x4949;
        if (!little && byteOrder !== 0x4d4d) return { present: true, gpsPresent: false };
        const read16 = (p) => view.getUint16(p, little);
        const read32 = (p) => view.getUint32(p, little);
        const ifd0 = tiff + read32(tiff + 4);
        if (ifd0 + 2 > view.byteLength) return { present: true, gpsPresent: false };
        const count = read16(ifd0);
        for (let i = 0; i < count; i++) {
          const entry = ifd0 + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          if (read16(entry) === 0x8825) return { present: true, gpsPresent: true };
        }
        return { present: true, gpsPresent: false };
      }
    }
    offset += 2 + length;
  }
  return { present: false, gpsPresent: false };
}

let openCvPromise;

async function loadOpenCV() {
  if (window.cv?.Mat && window.cv?.ORB_create) return window.cv;
  if (openCvPromise) return openCvPromise;
  openCvPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://docs.opencv.org/4.x/opencv.js";
    const started = Date.now();
    let promiseHandled = false;
    const timer = window.setInterval(() => {
      const cv = window.cv;
      if (cv?.Mat && cv?.ORB_create) {
        window.clearInterval(timer);
        resolve(cv);
      } else if (cv instanceof Promise && !promiseHandled) {
        promiseHandled = true;
        cv.then((runtime) => {
          const ready = runtime?.Mat ? runtime : window.cv;
          if (ready?.Mat && ready?.ORB_create) {
            window.cv = ready;
            window.clearInterval(timer);
            resolve(ready);
          }
        }).catch((error) => {
          window.clearInterval(timer);
          reject(error);
        });
      } else if (Date.now() - started > 45000) {
        window.clearInterval(timer);
        reject(new Error("OpenCV.jsのWASM初期化がタイムアウトしました。"));
      }
    }, 100);
    script.onerror = () => {
      window.clearInterval(timer);
      reject(new Error("OpenCV.jsを読み込めませんでした。ネットワークを確認してください。"));
    };
    document.head.append(script);
  }).catch((error) => {
    openCvPromise = null;
    throw error;
  });
  return openCvPromise;
}

export async function runOrbDetection(canvas) {
  const cv = await loadOpenCV();
  let src, gray, mask, keypoints, descriptors, orb;
  try {
    src = cv.imread(canvas);
    gray = new cv.Mat();
    mask = new cv.Mat();
    keypoints = new cv.KeyPointVector();
    descriptors = new cv.Mat();
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    orb = cv.ORB_create(1200);
    orb.detectAndCompute(gray, mask, keypoints, descriptors);
    return { keypoints: keypoints.size(), descriptorRows: descriptors.rows, engine: "OpenCV.js / WASM" };
  } finally {
    src?.delete(); gray?.delete(); mask?.delete();
    keypoints?.delete(); descriptors?.delete(); orb?.delete();
  }
}
