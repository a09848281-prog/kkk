const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_NORMALIZED_EDGE = 2048;
const MAX_SOURCE_PIXELS = 30_000_000;

const EXTENSION_FORMATS = {
  jpg: "jpeg", jpeg: "jpeg", jpe: "jpeg",
  png: "png", webp: "webp", avif: "avif",
  heic: "heic", heif: "heic", heics: "heic", heifs: "heic",
  tif: "tiff", tiff: "tiff",
  gif: "gif", bmp: "bmp", dib: "bmp", svg: "svg"
};

const MIME_FORMATS = {
  "image/jpeg": "jpeg", "image/jpg": "jpeg",
  "image/png": "png", "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic", "image/heif": "heic",
  "image/heic-sequence": "heic", "image/heif-sequence": "heic",
  "image/tiff": "tiff", "image/x-tiff": "tiff",
  "image/gif": "gif", "image/bmp": "bmp", "image/x-ms-bmp": "bmp",
  "image/svg+xml": "svg"
};

let heicConverterPromise;
let tiffDecoderPromise;
let avifDecoderPromise;

function ascii(bytes, start, length) {
  return Array.from(bytes.slice(start, start + length), (value) => String.fromCharCode(value)).join("");
}

function detectSignature(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) return "png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6))) return "gif";
  if (bytes.length >= 2 && ascii(bytes, 0, 2) === "BM") return "bmp";
  if (bytes.length >= 4 && (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a)
  )) return "tiff";

  if (bytes.length >= 16 && ascii(bytes, 4, 4) === "ftyp") {
    const brands = [];
    for (let offset = 8; offset + 4 <= Math.min(bytes.length, 64); offset += 4) {
      brands.push(ascii(bytes, offset, 4));
    }
    if (brands.some((brand) => ["avif", "avis"].includes(brand))) return "avif";
    if (brands.some((brand) => ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "mif1", "msf1"].includes(brand))) {
      return "heic";
    }
  }
  return null;
}

export async function identifyImageFile(file) {
  if (!(file instanceof Blob)) throw new TypeError("画像ファイルが正しくありません。");
  if (file.size < 1) throw new Error("選択したファイルは空です。");
  if (file.size > MAX_FILE_BYTES) throw new Error("安全のため、30 MB以下の画像を選択してください。");

  const header = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const signatureFormat = detectSignature(header);
  const declaredMime = String(file.type || "").trim().toLowerCase();
  const extension = String(file.name || "").split(".").pop()?.toLowerCase() || "";
  const extensionFormat = EXTENSION_FORMATS[extension] || null;
  const mimeFormat = MIME_FORMATS[declaredMime] || null;

  // The binary signature wins over the filename and browser-provided MIME type.
  const format = signatureFormat || mimeFormat || extensionFormat
    || (declaredMime.startsWith("image/") ? "browser-native" : null);
  if (!format) {
    throw new Error("画像形式を判定できません。ファイルの拡張子と内容が画像か確認してください。");
  }

  const detectedBy = signatureFormat ? "ファイル内容"
    : mimeFormat ? "MIMEタイプ"
      : extensionFormat ? "拡張子"
        : "ブラウザ判定";
  const mismatch = Boolean(signatureFormat && (
    (mimeFormat && mimeFormat !== signatureFormat)
    || (extensionFormat && extensionFormat !== signatureFormat)
  ));

  return {
    format,
    extension: extension || "不明",
    declaredMime: declaredMime || "未設定",
    detectedBy,
    mismatch
  };
}

function withTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), milliseconds);
    })
  ]).finally(() => clearTimeout(timer));
}

async function loadClassicScript(sources, globalName, timeoutMs = 45_000) {
  if (window[globalName]) return window[globalName];
  let lastError;
  for (const source of sources) {
    try {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          script.onload = null;
          script.onerror = null;
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          script.remove();
          reject(new Error("画像変換ライブラリの取得がタイムアウトしました: " + new URL(source).host));
        }, timeoutMs);
        script.src = source;
        script.async = true;
        script.crossOrigin = "anonymous";
        script.onload = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        };
        script.onerror = () => {
          if (settled) return;
          settled = true;
          cleanup();
          script.remove();
          reject(new Error("変換ライブラリを取得できません: " + new URL(source).host));
        };
        document.head.append(script);
      });
      if (window[globalName]) return window[globalName];
      lastError = new Error("ライブラリは読み込まれましたが " + globalName + " が見つかりません。");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("画像変換ライブラリを読み込めませんでした。");
}

async function loadHeicConverter() {
  if (!heicConverterPromise) {
    heicConverterPromise = loadClassicScript([
      "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js",
      "https://unpkg.com/heic2any@0.0.4/dist/heic2any.min.js"
    ], "heic2any").catch((error) => {
      heicConverterPromise = null;
      throw error;
    });
  }
  return heicConverterPromise;
}

async function loadTiffDecoder() {
  if (!tiffDecoderPromise) {
    tiffDecoderPromise = loadClassicScript([
      "https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.min.js",
      "https://unpkg.com/utif@3.1.0/UTIF.min.js"
    ], "UTIF").catch((error) => {
      tiffDecoderPromise = null;
      throw error;
    });
  }
  return tiffDecoderPromise;
}

async function loadAvifDecoder() {
  if (!avifDecoderPromise) {
    avifDecoderPromise = (async () => {
      let lastError;
      for (const source of [
        "https://esm.sh/@jsquash/avif@2.1.1?bundle",
        "https://cdn.jsdelivr.net/npm/@jsquash/avif@2.1.1/+esm"
      ]) {
        try {
          const module = await withTimeout(import(source), 90_000, "AVIF変換WASMの取得がタイムアウトしました。");
          const decode = module.decode || module.default?.decode || module.default;
          if (typeof decode === "function") return decode;
          throw new Error("AVIFデコーダーのdecode関数が見つかりません。");
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error("AVIF変換WASMを読み込めませんでした。");
    })().catch((error) => {
      avifDecoderPromise = null;
      throw error;
    });
  }
  return avifDecoderPromise;
}

async function createBitmapWithTimeout(blob, timeoutMs = 45_000) {
  let timedOut = false;
  const decodePromise = Promise.resolve()
    .then(() => createImageBitmap(blob, { imageOrientation: "from-image" }))
    .then((bitmap) => {
      // createImageBitmap cannot be aborted. Close a bitmap that resolves after
      // the caller has already timed out instead of leaking its decoded pixels.
      if (timedOut) {
        bitmap.close?.();
        return null;
      }
      return bitmap;
    });
  try {
    return await withTimeout(decodePromise, timeoutMs,
      "ブラウザ画像デコードが45秒でタイムアウトしました。");
  } catch (error) {
    timedOut = true;
    throw error;
  }
}

async function decodeWithBrowser(blob) {
  let bitmapError;
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createBitmapWithTimeout(blob, 45_000);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          method: "ブラウザ標準デコーダー",
          close: () => bitmap.close?.()
        };
      }
      bitmap.close?.();
      bitmapError = new Error("デコード後の画像サイズが0です。");
    } catch (error) {
      bitmapError = error;
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    await withTimeout(new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("HTMLImageElementが画像をデコードできません。"));
      image.src = objectUrl;
    }), 45_000, "HTML画像デコードが45秒でタイムアウトしました。");
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("デコード後の画像サイズが0です。");
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      method: "HTMLImageElement",
      close: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw new Error("ブラウザ標準デコード失敗: "
      + (bitmapError?.message || "createImageBitmap非対応") + " / "
      + (error?.message || String(error)));
  }
}

function validateDimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("画像の幅・高さを読み取れません。");
  }
  if (width * height > MAX_SOURCE_PIXELS) {
    throw new Error("画像が大きすぎます（3,000万画素を超えています）。端末で縮小してから再試行してください。");
  }
}

function canvasFromPixels(width, height, pixels, channels = 4) {
  validateDimensions(width, height);
  if (channels !== 3 && channels !== 4) throw new Error("変換後の画素チャンネル数が不正です。");
  if (!pixels || pixels.length !== width * height * channels) {
    throw new Error("変換後の画素データが不完全です。");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("変換用Canvasを作成できません。");

  const rgba = context.createImageData(width, height);
  if (channels === 4) {
    rgba.data.set(pixels);
  } else {
    for (let src = 0, dst = 0; src < pixels.length; src += 3, dst += 4) {
      rgba.data[dst] = pixels[src];
      rgba.data[dst + 1] = pixels[src + 1];
      rgba.data[dst + 2] = pixels[src + 2];
      rgba.data[dst + 3] = 255;
    }
  }
  context.putImageData(rgba, 0, 0);
  return canvas;
}

async function decodeHeic(file) {
  const convert = await loadHeicConverter();
  const result = await withTimeout(convert({
    blob: file,
    toType: "image/jpeg",
    quality: 0.94
  }), 120_000, "HEICからJPEGへの変換が2分でタイムアウトしました。");
  const blob = Array.isArray(result) ? result[0] : result;
  if (!(blob instanceof Blob) || blob.size < 1) throw new Error("HEIC変換結果が空です。");
  const decoded = await decodeWithBrowser(blob);
  return { ...decoded, method: "heic2any → JPEG", convertedBlob: blob };
}

async function decodeTiff(file) {
  const UTIF = await loadTiffDecoder();
  const buffer = await file.arrayBuffer();
  const ifds = UTIF.decode(buffer);
  if (!Array.isArray(ifds) || !ifds.length) throw new Error("TIFFの画像ページがありません。");
  const ifd = ifds[0];
  UTIF.decodeImage(buffer, ifd);
  const pixels = UTIF.toRGBA8(ifd);
  const width = Number(ifd.width || ifd.t256);
  const height = Number(ifd.height || ifd.t257);
  const canvas = canvasFromPixels(width, height, pixels, 4);
  return { source: canvas, width, height, method: "UTIF.js 3.1.0 / TIFF→RGBA", close() {} };
}

async function decodeAvif(file) {
  const decode = await loadAvifDecoder();
  const decoded = await withTimeout(decode(await file.arrayBuffer()), 120_000,
    "AVIFから画素データへの変換が2分でタイムアウトしました。");
  const width = Number(decoded?.width);
  const height = Number(decoded?.height);
  const pixels = decoded?.data;
  const channels = pixels?.length === width * height * 4 ? 4
    : pixels?.length === width * height * 3 ? 3 : 0;
  if (!channels) throw new Error("AVIFデコーダーの画素データ形式が不正です。");
  const canvas = canvasFromPixels(width, height, pixels, channels);
  return { source: canvas, width, height, method: "libavif WASM / AVIF→RGBA", close() {} };
}

function canvasToJpeg(canvas, quality = 0.94) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob && blob.size) resolve(blob);
      else reject(new Error("JPEG変換結果を作成できませんでした。"));
    }, "image/jpeg", quality);
  });
}

export async function normalizeImageFile(file, onProgress = () => {}) {
  const info = await identifyImageFile(file);
  onProgress("画像形式を判定: " + info.format.toUpperCase() + "（" + info.detectedBy + "）");

  let decoded;
  const failures = [];
  try {
    decoded = await decodeWithBrowser(file);
  } catch (error) {
    failures.push(error?.message || String(error));
    if (info.format === "heic") {
      onProgress("HEIC専用変換エンジンでJPEGへ変換中…");
      decoded = await decodeHeic(file);
    } else if (info.format === "tiff") {
      onProgress("TIFF専用デコーダーでRGBAへ変換中…");
      decoded = await decodeTiff(file);
    } else if (info.format === "avif") {
      onProgress("AVIF専用WASMデコーダーでRGBAへ変換中…");
      decoded = await decodeAvif(file);
    } else {
      throw new Error("この画像をブラウザで開けませんでした。形式: " + info.format.toUpperCase()
        + " / " + failures.join(" / ")
        + "。JPEG・PNG・WebPに変換して再試行してください。");
    }
  }

  try {
    validateDimensions(decoded.width, decoded.height);
    const scale = Math.min(1, MAX_NORMALIZED_EDGE / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) throw new Error("JPEG標準化Canvasを初期化できません。");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(decoded.source, 0, 0, width, height);

    onProgress("画素データをJPEGへ標準化中…");
    const blob = await canvasToJpeg(canvas);
    return {
      blob,
      format: info.format,
      extension: info.extension,
      declaredMime: info.declaredMime,
      detectedBy: info.detectedBy,
      mismatch: info.mismatch,
      sourceWidth: decoded.width,
      sourceHeight: decoded.height,
      width,
      height,
      outputMime: "image/jpeg",
      method: decoded.method,
      converted: true
    };
  } finally {
    decoded.close?.();
  }
}
