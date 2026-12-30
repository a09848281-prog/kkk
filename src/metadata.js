const EXIFR_URL = "https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.esm.mjs";

const FIELDS = [
  ["撮影日時", ["DateTimeOriginal", "CreateDate", "DateTimeDigitized"]],
  ["撮影日時のタイムゾーン", ["OffsetTimeOriginal"]],
  ["メーカー", ["Make"]],
  ["カメラ機種", ["Model"]],
  ["レンズメーカー", ["LensMake"]],
  ["レンズ", ["LensModel"]],
  ["画像ソフト", ["Software"]],
  ["画像幅", ["ImageWidth", "ExifImageWidth"]],
  ["画像高さ", ["ImageHeight", "ExifImageHeight"]],
  ["向き", ["Orientation"]],
  ["ISO感度", ["ISO", "PhotographicSensitivity"]],
  ["絞り", ["FNumber"]],
  ["露出時間", ["ExposureTime"]],
  ["シャッター速度", ["ShutterSpeedValue"]],
  ["露出補正", ["ExposureCompensation"]],
  ["露出プログラム", ["ExposureProgram"]],
  ["測光方式", ["MeteringMode"]],
  ["フラッシュ", ["Flash"]],
  ["焦点距離", ["FocalLength"]],
  ["35mm換算焦点距離", ["FocalLengthIn35mmFormat"]],
  ["ホワイトバランス", ["WhiteBalance"]],
  ["色空間", ["ColorSpace"]],
  ["撮影者", ["Artist", "Creator"]],
  ["著作権", ["Copyright"]],
  ["画像説明", ["ImageDescription", "Description"]],
  ["GPS高度", ["GPSAltitude"]],
  ["GPS方位", ["GPSImgDirection"]],
  ["GPS位置精度", ["GPSHPositioningError"]],
  ["GPS日時", ["GPSDateStamp", "GPSTimeStamp"]]
];

function withTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), milliseconds);
    })
  ]).finally(() => clearTimeout(timer));
}

function firstValue(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function formatValue(value, label) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "—" : value.toLocaleString();
  if (ArrayBuffer.isView(value)) value = Array.from(value).slice(0, 24);
  if (Array.isArray(value)) return value.slice(0, 24).map((item) => formatValue(item, label)).join(", ").slice(0, 240);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "—";
    if (label === "絞り") return "f/" + value.toFixed(1);
    if (label === "露出時間") {
      if (value > 0 && value < 1) {
        const denominator = Math.round(1 / value);
        if (denominator > 1 && Math.abs(1 / value - denominator) < 0.08) return "1/" + denominator + " 秒";
      }
      return value + " 秒";
    }
    if (label.includes("焦点距離")) return value + " mm";
    if (label === "GPS高度") return value.toFixed(1) + " m";
    if (label === "GPS方位") return value.toFixed(1) + "°";
    if (label === "GPS位置精度") return value.toFixed(1) + " m";
    return Number.isInteger(value) ? String(value) : value.toFixed(3);
  }
  if (typeof value === "object") {
    if ("numerator" in value && "denominator" in value) {
      return value.denominator ? value.numerator + "/" + value.denominator : String(value.numerator);
    }
    try { return JSON.stringify(value).slice(0, 240); } catch { return String(value).slice(0, 240); }
  }
  return String(value).replace(/[\u0000-\u001f]/g, " ").slice(0, 240);
}

function isValidCoordinate(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

export async function preloadMetadataLibrary() {
  const sources = [
    EXIFR_URL,
    "https://unpkg.com/exifr@7.1.3/dist/full.esm.mjs"
  ];
  const errors = [];
  for (const source of sources) {
    try {
      const module = await withTimeout(import(source), 30000,
        "EXIFライブラリの取得が30秒でタイムアウトしました。");
      if (!(module.default || module)) throw new Error("EXIFライブラリが空です。");
      return { loaded: true, source: new URL(source).host };
    } catch (error) {
      errors.push(new URL(source).host + ": " + (error?.message || String(error)));
    }
  }
  throw new Error("EXIFライブラリを事前取得できませんでした: " + errors.join(" / "));
}

export async function parsePhotoMetadata(file) {
  let module;
  let importError;
  for (const source of [
    EXIFR_URL,
    "https://unpkg.com/exifr@7.1.3/dist/full.esm.mjs"
  ]) {
    try {
      module = await withTimeout(import(source), 30_000,
        "EXIFライブラリの取得が30秒でタイムアウトしました。");
      break;
    } catch (error) {
      importError = error;
    }
  }
  if (!module) throw new Error("EXIF解析ライブラリを取得できませんでした: " + (importError?.message || "CDN error"));
  const exifr = module.default || module;
  const [parsed, gps] = await Promise.all([
    withTimeout(Promise.resolve().then(() => exifr.parse(file, true)), 20_000,
      "EXIFタグ解析が20秒でタイムアウトしました。").catch(() => undefined),
    withTimeout(Promise.resolve().then(() => exifr.gps(file)), 20_000,
      "GPSタグ解析が20秒でタイムアウトしました。").catch(() => undefined)
  ]);
  const source = parsed && typeof parsed === "object" ? parsed : {};
  const rows = [];

  const knownKeys = new Set(FIELDS.flatMap(([, aliases]) => aliases));
  for (const [label, aliases] of FIELDS) {
    const value = firstValue(source, aliases);
    if (value !== undefined) rows.push({ label, value: formatValue(value, label) });
  }

  const hiddenLocationKeys = new Set([
    "GPSLatitude", "GPSLongitude", "latitude", "longitude",
    "GPSLatitudeRef", "GPSLongitudeRef",
    "SerialNumber", "BodySerialNumber", "LensSerialNumber",
    "CameraSerialNumber", "InternalSerialNumber"
  ]);
  let extraCount = 0;
  for (const [key, value] of Object.entries(source)) {
    const isPreciseGpsField = /latitude|longitude|gpsposition|gpscoordinate/i.test(key);
    const isDeviceSerial = /serialnumber/i.test(key);
    if (knownKeys.has(key) || hiddenLocationKeys.has(key) || isPreciseGpsField || isDeviceSerial
      || value === undefined || value === null) continue;
    if (extraCount >= 36) break;
    rows.push({ label: "その他: " + key, value: formatValue(value, key) });
    extraCount++;
  }

  const latitude = Number(gps?.latitude ?? source.latitude ?? source.GPSLatitude);
  const longitude = Number(gps?.longitude ?? source.longitude ?? source.GPSLongitude);
  const gpsPresent = isValidCoordinate(latitude, longitude);

  if (gpsPresent) {
    const altitudeValue = source.GPSAltitude;
    const altitudeRef = source.GPSAltitudeRef;
    const altitude = Number(altitudeValue);
    const altitudeMeters = Number.isFinite(altitude)
      ? (Number(altitudeRef) === 1 ? -altitude : altitude)
      : null;
    return {
      exifPresent: Object.keys(source).length > 0 || gpsPresent,
      tagCount: Object.keys(source).length,
      gpsPresent: true,
      gps: {
        latitude,
        longitude,
        altitude: altitudeMeters,
        direction: Number.isFinite(Number(source.GPSImgDirection)) ? Number(source.GPSImgDirection) : null,
        date: source.GPSDateStamp || null
      },
      rows
    };
  }

  return {
    exifPresent: Object.keys(source).length > 0,
    tagCount: Object.keys(source).length,
    gpsPresent: false,
    gps: null,
    rows
  };
}
