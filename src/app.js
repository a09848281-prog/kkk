import { analyzeImageFile, runOrbDetection } from "./wasm-engine.js?v=0.18.0";
import { normalizeImageFile } from "./image-normalizer.js?v=0.18.0";
import { parsePhotoMetadata, preloadMetadataLibrary } from "./metadata.js?v=0.18.0";
import { loadLandmarks, loadGeoClipModels, locateImageJapan, haversineDistanceKm, preloadAllModelsAndData } from "./landmark-engine.js?v=0.18.0";
import { analyzeSceneEvidence, fuseLocationEvidence, preloadSceneRecognitionResources } from "./osint-engine.js?v=0.18.0";
import { investigateJapanRegions, searchMunicipalStreetImages, attachRegionalStreetEvidence } from "./regional-engine.js?v=0.18.0";
import { recognizePublicLandmarks } from "./landmark-recognition.js?v=0.18.0";

const $ = (id) => document.getElementById(id);
const state = {
  file: null,
  imageFile: null,
  imageInfo: null,
  selectionToken: 0,
  previewUrl: null,
  analysis: null,
  metadata: null,
  gpsVisible: false,
  landmarks: [],
  geoReady: false,
  streetClipUsed: false,
  map: null,
  markerLayer: null,
  gpsMarkerLayer: null,
  candidateMarkers: new Map(),
  sceneEvidence: null,
  landmarkRecognition: null,
  regionalEvidence: null,
  predictionRunning: false,
  modelLoading: false,
  preloadRunning: false,
  preloaded: false
};

const runtimeStatus = $("runtimeStatus");
const fileInput = $("fileInput");
const analyzeButton = $("analyzeButton");
const orbButton = $("orbButton");
const loadDinoButton = $("loadDinoButton");
const compareButton = $("compareButton");
const preloadButton = $("preloadButton");
const candidateResults = $("candidateResults");
const progressWrap = $("progressWrap");
const progressBar = $("progressBar");
const progressText = $("progressText");
const progressBytes = $("progressBytes");

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.add("hidden"), 5200);
}

function setBusy(button, busy, busyText) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.label;
}

function setProgress(percent, message, detail = "") {
  progressWrap.classList.remove("hidden");
  const safePercent = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 2;
  progressBar.style.width = safePercent + "%";
  progressText.textContent = message;
  progressBytes.textContent = detail;
}

function yieldToBrowser() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => window.setTimeout(resolve, 0));
  });
}

function clearProgress() {
  progressWrap.classList.add("hidden");
  progressBar.style.width = "0%";
  progressText.textContent = "準備中…";
  progressBytes.textContent = "";
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function setMetric(id, value) {
  const node = $(id);
  if (node) node.textContent = value;
}

function resetMetadataPanel(message = "写真を選択して「画像をローカル解析」を押してください。") {
  state.metadata = null;
  state.gpsVisible = false;
  if (state.gpsMarkerLayer) state.gpsMarkerLayer.clearLayers();
  $("metadataState").textContent = message;
  $("metadataRows").replaceChildren();
  $("showExifGpsButton").disabled = true;
  $("showExifGpsButton").classList.add("hidden");
  $("showExifGpsButton").textContent = "EXIF GPSを地図に表示";
  $("gpsCoordinateText").textContent = "GPS座標は初期状態では非表示です。";
}

async function handleFile(file) {
  if (!file) return;
  const token = ++state.selectionToken;
  if (file.size > 30 * 1024 * 1024) {
    toast("安全のため、30 MB以下の画像を選択してください。");
    fileInput.value = "";
    return;
  }

  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.file = file; // Keep the original file only for local EXIF/XMP/IPTC parsing.
  state.imageFile = null; // Pixel analysis always uses the normalized JPEG Blob.
  state.imageInfo = null;
  state.previewUrl = null;
  state.analysis = null;
  resetMetadataPanel();
  resetSceneEvidence();
  updateMap([]);
  candidateResults.textContent = "画像形式を確認し、解析用JPEGに変換しています…";
  candidateResults.className = "candidate-list empty-state";
  $("photoPreview").removeAttribute("src");
  $("fileName").textContent = file.name || "選択した画像";
  $("fileMeta").textContent = "形式判定中 · JPEGへ標準化中…";
  $("previewWrap").classList.remove("hidden");
  $("dropzone").classList.add("hidden");
  analyzeButton.disabled = true;
  orbButton.disabled = true;
  loadDinoButton.disabled = true;
  compareButton.disabled = true;
  $("analysisState").textContent = "変換中";
  setMetric("dimensionMetric", "—");
  setMetric("sizeMetric", (file.size / (1024 * 1024)).toFixed(2));
  setMetric("edgeMetric", "—");
  setMetric("colorMetric", "—");
  setMetric("brightnessMetric", "—");
  setMetric("analysisResolution", "—");
  setMetric("formatMetric", "形式判定中…");
  setMetric("exifMetric", "未解析");
  setMetric("gpsMetric", "未解析");
  setMetric("opencvStatus", "未読込");
  setProgress(4, "画像ファイルの内容・拡張子・MIMEタイプを照合しています…");

  try {
    const normalized = await normalizeImageFile(file, (message) => {
      if (token !== state.selectionToken) return;
      $("fileMeta").textContent = message;
      setProgress(12, message);
    });
    if (token !== state.selectionToken) return;

    state.imageFile = normalized.blob;
    state.imageInfo = normalized;
    state.previewUrl = URL.createObjectURL(normalized.blob);
    $("photoPreview").src = state.previewUrl;
    $("fileName").textContent = file.name || "選択した画像";
    const sourceLabel = normalized.format.toUpperCase();
    const mismatchLabel = normalized.mismatch ? " · 拡張子/MIMEと実データが不一致" : "";
    $("fileMeta").textContent = formatBytes(file.size) + " · " + sourceLabel + " → JPEG"
      + " · " + normalized.width + "×" + normalized.height + " px"
      + " · " + normalized.method + mismatchLabel;
    $("previewWrap").classList.remove("hidden");
    $("dropzone").classList.add("hidden");

    analyzeButton.disabled = false;
    orbButton.disabled = false;
    loadDinoButton.disabled = false;
    compareButton.disabled = false;
    $("analysisState").textContent = "変換完了・未解析";
    setMetric("sizeMetric", (file.size / (1024 * 1024)).toFixed(2));
    setMetric("formatMetric", sourceLabel + " → JPEG（" + normalized.method + "）"
      + (normalized.mismatch ? " · 不一致検出" : ""));
    candidateResults.textContent = "画像をJPEGへ標準化しました。「日本国内で位置を推定」から解析を開始できます。";
    candidateResults.className = "candidate-list empty-state";
    setProgress(100, "画像の読み込み・JPEG標準化が完了しました。",
      sourceLabel + " → JPEG · " + normalized.width + "×" + normalized.height + " px · " + normalized.method);
    toast(sourceLabel + "画像を解析用JPEGへ変換しました。");
    window.setTimeout(clearProgress, 4500);
  } catch (error) {
    if (token !== state.selectionToken) return;
    state.file = null;
    state.imageFile = null;
    state.imageInfo = null;
    $("previewWrap").classList.add("hidden");
    $("dropzone").classList.remove("hidden");
    $("analysisState").textContent = "画像変換エラー";
    setMetric("formatMetric", "変換失敗");
    candidateResults.textContent = error.message || "画像形式の判定・変換に失敗しました。";
    candidateResults.className = "candidate-list empty-state";
    setProgress(0, "画像の読み込み・変換に失敗しました。", error.message || String(error));
    toast(error.message || "画像を変換できませんでした。");
  }
}

function renderMetadata(metadata) {
  state.metadata = metadata;
  const rows = $("metadataRows");
  rows.replaceChildren();

  if (metadata.parseError) {
    $("metadataState").textContent = "EXIF解析ライブラリを読み込めませんでした: " + metadata.parseError;
    return;
  }

  $("metadataState").textContent = metadata.exifPresent
    ? "メタデータを " + metadata.tagCount + " 項目読み取りました。すべて端末内で処理しています。"
    : "読み取れるEXIF / XMP / IPTC情報は見つかりませんでした。画像形式や共有アプリによっては削除されている場合があります。";

  metadata.rows.forEach((item) => {
    const cell = document.createElement("div");
    cell.className = "metadata-item";
    const label = document.createElement("span");
    label.textContent = item.label;
    const value = document.createElement("b");
    value.textContent = item.value;
    cell.append(label, value);
    rows.append(cell);
  });

  if (metadata.gpsPresent && metadata.gps) {
    $("gpsCoordinateText").textContent = "GPS情報あり。座標は非表示です。必要な場合だけボタンで地図に表示できます。";
    $("showExifGpsButton").disabled = false;
    $("showExifGpsButton").classList.remove("hidden");
    $("showExifGpsButton").textContent = "EXIF GPSを地図に表示";
  } else {
    $("gpsCoordinateText").textContent = "この写真にGPS座標は見つかりませんでした。";
    $("showExifGpsButton").disabled = true;
    $("showExifGpsButton").classList.add("hidden");
  }
}

async function ensureMetadataParsed() {
  if (state.metadata || !state.file) return state.metadata;
  const token = state.selectionToken;
  const selectedFile = state.file;
  try {
    const metadata = await parsePhotoMetadata(selectedFile);
    if (token !== state.selectionToken) return null;
    renderMetadata(metadata);
    setMetric("exifMetric", metadata.exifPresent ? metadata.tagCount + " 項目" : "なし");
    setMetric("gpsMetric", metadata.gpsPresent ? "あり（座標非表示）" : "なし");
  } catch (error) {
    if (token !== state.selectionToken) return null;
    renderMetadata({ parseError: error?.message || String(error) });
    setMetric("exifMetric", "解析エラー");
    setMetric("gpsMetric", "未確認");
  }
  return state.metadata;
}

async function runImageAnalysis() {
  if (!state.file || !state.imageFile) return;
  const token = state.selectionToken;
  const selectedFile = state.file;
  const selectedImage = state.imageFile;
  setBusy(analyzeButton, true, "解析中…");
  $("analysisState").textContent = "解析中";
  $("metadataState").textContent = "画像とメタデータを端末内で解析しています…";

  try {
    const [imageResult, metadataResult] = await Promise.all([
      analyzeImageFile(selectedImage).then((value) => ({ value })).catch((error) => ({ error })),
      parsePhotoMetadata(selectedFile).then((value) => ({ value })).catch((error) => ({ error }))
    ]);
    if (token !== state.selectionToken) return;

    const metadata = metadataResult.value || {
      parseError: metadataResult.error?.message || "メタデータ解析に失敗しました。"
    };
    renderMetadata(metadata);
    setMetric("exifMetric", metadata.parseError ? "解析エラー" : metadata.exifPresent ? metadata.tagCount + " 項目" : "なし");
    setMetric("gpsMetric", metadata.gpsPresent ? "あり（座標非表示）" : "なし");

    if (imageResult.value) {
      state.analysis = imageResult.value;
      const a = state.analysis;
      setMetric("dimensionMetric", a.width + " × " + a.height);
      setMetric("sizeMetric", (state.file.size / (1024 * 1024)).toFixed(2));
      setMetric("edgeMetric", a.edgeDensity.toFixed(1));
      setMetric("colorMetric", a.colorDiversity.toFixed(1));
      setMetric("brightnessMetric", a.brightness.toFixed(1) + " / 100");
      setMetric("analysisResolution", a.analysisWidth + " × " + a.analysisHeight + " px");
    } else {
      setMetric("dimensionMetric", "ブラウザ非対応");
      setMetric("sizeMetric", (state.file.size / (1024 * 1024)).toFixed(2));
      $("metadataState").textContent += " 画像プレビュー/Canvas解析はこのブラウザで未対応ですが、読み取れたメタデータは表示しています。";
    }

    $("analysisState").textContent = imageResult.value ? "完了" : "メタデータのみ";
    if (imageResult.value) toast("画像とメタデータのローカル解析が完了しました。");
    else toast("メタデータ解析は完了しました。画像の画素解析はこの形式に未対応です。");
  } catch (error) {
    if (token !== state.selectionToken) return;
    $("analysisState").textContent = "エラー";
    $("metadataState").textContent = "解析エラー: " + (error.message || "不明なエラー");
    toast(error.message || "画像解析に失敗しました。");
  } finally {
    if (token === state.selectionToken) setBusy(analyzeButton, false);
  }
}

async function runOrb() {
  if (!state.file || !state.imageFile) return;
  const token = state.selectionToken;
  const selectedImage = state.imageFile;
  setBusy(orbButton, true, "OpenCV取得中…");
  setMetric("opencvStatus", "OpenCV / WASM取得中");
  setProgress(2, "OpenCV.jsのWASMエンジンを読み込んでいます…");
  try {
    let analysis = state.analysis;
    if (!analysis) analysis = await analyzeImageFile(selectedImage);
    if (token !== state.selectionToken) return;
    state.analysis = analysis;
    const result = await runOrbDetection(analysis.canvas, (message) => {
      if (token !== state.selectionToken) return;
      if (message.startsWith("OpenCV")) setProgress(8, message);
      else if (message.includes("初期化完了")) setProgress(55, message);
      else if (message.includes("変換中")) setProgress(68, message);
      else if (message.includes("検出中")) setProgress(82, message);
      else if (message.includes("代替")) setProgress(85, message);
      setMetric("opencvStatus", message);
    });
    if (token !== state.selectionToken) return;
    if (result.fallback) {
      setProgress(100, "代替エンジンで特徴点解析が完了しました。",
        "OpenCV: " + (result.warning || "利用不可") + " · BRIEF descriptor: " + formatBytes(result.descriptors?.byteLength || 0));
      setMetric("opencvStatus", "JS代替 " + result.keypoints.toLocaleString() + " 点");
      toast("OpenCVが利用できなかったため、JavaScript FAST + BRIEFで " + result.keypoints.toLocaleString() + " 点を検出しました。");
    } else {
      setProgress(100, "OpenCV ORB特徴点解析が完了しました。",
        result.descriptorRows + " × " + result.descriptorColumns + " descriptor");
      setMetric("opencvStatus", "OpenCV " + result.keypoints.toLocaleString() + " 点");
      toast("OpenCV ORB特徴点: " + result.keypoints.toLocaleString() + "点を検出しました。");
    }
    window.setTimeout(clearProgress, 5000);
  } catch (error) {
    if (token !== state.selectionToken) return;
    setMetric("opencvStatus", "解析エラー");
    setProgress(0, "ORB解析に失敗しました。画素変換と代替エンジンの詳細:");
    progressBytes.textContent = error.message || String(error);
    toast(error.message || "OpenCV解析に失敗しました。");
  } finally {
    if (token === state.selectionToken) setBusy(orbButton, false);
  }
}

function handleModelProgress(info) {
  if (typeof info === "string") {
    setProgress(3, info);
    return;
  }

  if (info.status === "progress_total" && Number.isFinite(info.progress)) {
    const detail = formatBytes(info.loaded) + " / " + formatBytes(info.total);
    setProgress(info.progress, "AIモデル全体をダウンロード中… " + info.progress.toFixed(1) + "%", detail);
    return;
  }

  if (info.status === "progress" && Number.isFinite(info.progress)) {
    const detail = formatBytes(info.loaded) + (Number.isFinite(info.total) ? " / " + formatBytes(info.total) : "");
    const file = info.file ? " · " + info.file : "";
    setProgress(info.progress, "AIモデル取得中 " + info.progress.toFixed(1) + "%" + file, detail);
    return;
  }

  if (info.status === "download" || info.status === "initiate") {
    setProgress(2, "ダウンロードを開始: " + (info.file || info.name || "モデルファイル"));
    return;
  }

  if (info.status === "ready") {
    setProgress(100, info.message || "AIモデルの準備が完了しました。");
    return;
  }

  if (info.message) setProgress(3, info.message);
}

async function preloadMapLibraries() {
  const urls = [
    "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js",
    "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css",
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
  ];
  if (!("caches" in window)) return { cached: 0, total: urls.length };
  const cache = await caches.open("nova-geo-map-v0.18.0");
  let cached = 0;
  for (const url of urls) {
    try {
      const existing = await cache.match(url);
      if (existing) { cached++; continue; }
      const response = await fetch(url, { mode: "cors", cache: "force-cache" });
      if (!response.ok || response.type === "opaque") continue;
      await cache.put(url, response.clone());
      cached++;
    } catch {
      // Map library fallbacks are optional; core AI preparation can continue.
    }
  }
  return { cached, total: urls.length };
}

async function prepareOfflineResources() {
  if (state.preloadRunning || state.predictionRunning) return;
  state.preloadRunning = true;
  setBusy(preloadButton, true, "一括取得中…");
  setBusy(loadDinoButton, true, "準備中…");
  const status = $("preloadStatus");
  const maxBytes = 1024 * 1024 * 1024;
  let storageBefore = 0;
  try {
    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      storageBefore = Number(estimate.usage) || 0;
      const free = Number(estimate.quota) - storageBefore;
      if (Number.isFinite(free) && free > 0 && free < 460 * 1024 * 1024) {
        if (status) status.textContent = "このブラウザの空き容量が少なめです。不要なサイトデータを整理すると安定します。";
      }
    }
    let persistent = false;
    try { persistent = await navigator.storage?.persist?.() || false; } catch { /* optional browser permission */ }
    setProgress(2, "① オフライン用AI・地理データの取得を開始…", "保存上限の目安: 1 GB · 大容量モデルは順番に取得してメモリを節約します。");
    const assets = await preloadAllModelsAndData((info) => {
      if (info.status === "preload" && Number.isFinite(info.progress)) {
        setProgress(4 + info.progress * 0.68, "AIデータ: " + (info.message || info.stage || "取得中"));
      } else if (info.file || info.loaded !== undefined) {
        const detail = formatBytes(info.loaded || 0) + (Number.isFinite(info.total) ? " / " + formatBytes(info.total) : "");
        setProgress(6, "AIモデル取得: " + (info.file || info.preloadStage || "準備中"), detail);
      }
    });
    await preloadSceneRecognitionResources((info) => {
      setProgress(76, info.message || "OCRデータを保存中…");
    });
    await preloadMetadataLibrary();
    const mapAssets = await preloadMapLibraries();
    setProgress(94, "アプリ本体・地図表示ライブラリ・日本国内データを確認中…",
      "Leaflet " + mapAssets.cached + " / " + mapAssets.total + " ファイルをキャッシュしました。");
    try {
      const registration = await navigator.serviceWorker?.getRegistration?.();
      await registration?.update?.();
    } catch { /* static shell may still be cached */ }
    const estimateAfter = await navigator.storage?.estimate?.().catch?.(() => null);
    const storageUsed = Number(estimateAfter?.usage) || storageBefore;
    const addedBytes = Math.max(0, storageUsed - storageBefore);
    if (addedBytes > maxBytes) {
      throw new Error("このアプリの初回保存量が1 GBの上限を超えました。ブラウザの保存領域を確認してください。");
    }
    try { localStorage.setItem("nova-geo-preloaded-v0.18.0", "1"); } catch { /* marker is optional */ }
    state.preloaded = true;
    state.geoReady = false;
    setMetric("dinoStatus", "初回ダウンロード済み · 必要時に展開");
    const cachedCoordinates = Number(assets.coordinateCacheStats?.total) || 0;
    const nationwideGridCount = Number(assets.nationwideGridEntries) || 0;
    if (status) status.textContent = "準備完了 · AIモデル約" + assets.modelWeightsEstimateMB
      + " MB + OCR・地理データ + 全国GPS座標特徴 " + cachedCoordinates.toLocaleString()
      + "件（うち全国格子 " + nationwideGridCount.toLocaleString()
      + "地点）。ブラウザ保存領域 " + (persistent ? "永続化許可あり" : "ブラウザ設定に依存") + "。";
    setProgress(100, "初回ダウンロード完了。次回からAIモデルは端末内キャッシュを利用します。",
      "モデル重み概算 " + assets.modelWeightsEstimateMB + " MB · GPSギャラリー "
      + assets.galleryEntries.toLocaleString() + "点 · 全国格子 "
      + nationwideGridCount.toLocaleString() + "地点 · 座標特徴 "
      + cachedCoordinates.toLocaleString() + "件を保存 · OCR 日本語/英語 · "
      + formatBytes(addedBytes) + " 保存");
    toast("初回AI・地理データの準備が完了しました。");
  } catch (error) {
    const message = error?.message || String(error);
    if (status) status.textContent = "準備に失敗: " + message;
    setProgress(0, "初回ダウンロードに失敗しました。", message);
    toast("一括ダウンロードエラー: " + message);
  } finally {
    state.preloadRunning = false;
    setBusy(preloadButton, false);
    setBusy(loadDinoButton, false);
  }
}

async function loadAiModel() {
  setBusy(loadDinoButton, true, "GeoCLIP取得中…");
  setMetric("dinoStatus", "取得中");
  setProgress(2, "GeoCLIPの2モデルを準備中…", "BnB4画像モデル＋UINT8座標モデル、重み合計は約190 MBです（初回のみ取得）。");
  try {
    await loadGeoClipModels(handleModelProgress);
    state.geoReady = true;
    setMetric("dinoStatus", "準備完了");
    setProgress(100, "GeoCLIP / BnB4 + UINT8 / WASM 準備完了", "画像モデル＋GPSモデル。GPSギャラリーは位置推定時に取得します。");
    toast("GeoCLIP日本国内位置推定モデルを読み込みました。");
    window.setTimeout(clearProgress, 3500);
  } catch (error) {
    state.geoReady = false;
    setMetric("dinoStatus", "取得エラー");
    setProgress(0, "GeoCLIPモデルの取得・初期化に失敗しました。", error.message || String(error));
    toast("GeoCLIPの読込に失敗: " + (error.message || "不明なエラー"));
  } finally {
    setBusy(loadDinoButton, false);
  }
}

function resetSceneEvidence() {
  const status = $("sceneEvidenceStatus");
  if (status) status.textContent = "位置推定後にOCR・公開画像・地図データを照合します。";
  const ocr = $("ocrResult");
  if (ocr) ocr.textContent = "未解析";
  const commons = $("commonsMatches");
  if (commons) commons.replaceChildren();
  const osm = $("mapEvidence");
  if (osm) osm.replaceChildren();
  const street = $("streetViewMatches");
  if (street) street.replaceChildren();
  const terrain = $("terrainEvidence");
  if (terrain) terrain.replaceChildren();
  const regionalStatus = $("regionalStatus");
  if (regionalStatus) regionalStatus.textContent = "位置候補の市区町村を判定後、道路・交差点・公共施設を調査します。";
  for (const id of ["regionalSummary", "regionalIntersections", "regionalBuildings", "regionalReferences", "regionalStrongMatches"]) {
    const node = $(id);
    if (node) node.replaceChildren();
  }
  const landmarkStatus = $("landmarkRecognitionStatus");
  if (landmarkStatus) landmarkStatus.textContent = "位置推定後に実行";
  const landmarkSummary = $("landmarkRecognitionSummary");
  if (landmarkSummary) landmarkSummary.textContent = "写真・イラストの説明文でランドマークを照合します。";
  const landmarkResults = $("landmarkRecognitionResults");
  if (landmarkResults) landmarkResults.replaceChildren();
  state.landmarkRecognition = null;
  state.regionalEvidence = null;
}

function renderSceneEvidence(evidence) {
  if (!evidence) return;
  const ocr = $("ocrResult");
  const text = String(evidence.ocr?.text || "").trim();
  const phrases = evidence.ocr?.phrases || [];
  if (ocr) ocr.textContent = text
    ? text.slice(0, 1600) + (text.length > 1600 ? "…" : "")
    : evidence.ocr?.skipped
      ? "誤読防止のためOCRを省略しました。画像内に読み取れる輪郭がほとんどありません。"
      : "信頼度65/100以上の文字は確認できませんでした。低信頼の誤読は検索に使用していません。";

  const status = $("sceneEvidenceStatus");
  if (status) {
    const parts = [];
    parts.push("OCR " + (text ? "完了・信頼度 " + (evidence.ocr?.confidence ?? "—") : evidence.ocr?.skipped ? "画像情報不足で省略" : "信頼できる文字なし"));
    parts.push("Commons " + (evidence.commons?.length || 0) + "件");
    parts.push("OpenStreetMap " + (evidence.osm?.length || 0) + "候補照合");
    parts.push("KartaView " + (evidence.streetView?.length || 0) + "枚");
    parts.push("国土地理院DEM " + (evidence.terrain?.filter((item) => Number.isFinite(item.centerElevation)).length || 0) + "候補");
    if (evidence.exif?.gpsPresent) {
      parts.unshift("EXIF GPSあり（GeoCLIP元1位との差 " + evidence.exif.nearestDistanceKm.toFixed(1) + " km、座標非表示）");
    } else {
      parts.unshift(state.metadata?.parseError ? "EXIF解析不可" : "EXIF GPS未検出");
    }
    status.textContent = parts.join(" · ") + (evidence.warnings?.length ? " · 一部機能は利用不可" : " · 完了");
  }

  const commons = $("commonsMatches");
  commons.replaceChildren();
  if (!evidence.commons?.length) {
    commons.textContent = "文字や名所名に一致する公開参照画像は見つかりませんでした。";
  } else {
    evidence.commons.forEach((item) => {
      const card = document.createElement("article");
      card.className = "reference-card";
      const link = document.createElement("a");
      link.href = item.pageUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = "Wikimedia Commonsの原本ページを開く";
      const image = document.createElement("img");
      image.src = item.thumbUrl;
      image.alt = item.title;
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      link.append(image);
      const info = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = item.title;
      const detail = document.createElement("small");
      const matchText = Number.isFinite(item.visualMatches)
        ? "FAST+BRIEF一致 " + item.visualMatches + "件 · 類似度指標 " + item.visualSimilarity + "%"
        : "文字検索一致（画像比較不可）";
      const dinoText = Number.isFinite(item.dinoImageSimilarity)
        ? " · DINOv2 " + item.dinoImageSimilarity.toFixed(3)
          + (Number.isFinite(item.dinoPatch?.inliers) ? " / 局所対応 " + item.dinoPatch.inliers + "点" : "")
        : "";
      const geometryText = Number.isFinite(item.visualGeometricConsistency)
        ? " · 幾何整合 " + Math.round(item.visualGeometricConsistency * 100) + "%"
        : "";
      detail.textContent = matchText + dinoText + geometryText + (item.license ? " · " + item.license : "");
      info.append(title, detail);
      if (item.artist) {
        const artist = document.createElement("small");
        artist.textContent = "作者: " + item.artist;
        info.append(artist);
      }
      if (Number.isFinite(item.latitude) && Number.isFinite(item.longitude)) {
        const gps = document.createElement("small");
        gps.textContent = "公開画像のGPSメタデータ: " + item.latitude.toFixed(5) + ", " + item.longitude.toFixed(5);
        info.append(gps);
      }
      card.append(link, info);
      commons.append(card);
    });
  }

  const osm = $("mapEvidence");
  osm.replaceChildren();
  if (!evidence.osm?.length) {
    osm.textContent = "地図の周辺特徴データは取得できませんでした。";
  } else {
    evidence.osm.forEach((item) => {
      const card = document.createElement("article");
      card.className = "evidence-row";
      const title = document.createElement("b");
      title.textContent = "日本国内候補 #" + item.rank + " 周辺";
      const detail = document.createElement("span");
      detail.textContent = [
        "道路 " + item.roads,
        "建物 " + item.buildings,
        "水辺 " + item.water,
        "山・地形 " + item.terrain,
        "名所・施設 " + item.landmarks
      ].join(" / ");
      card.append(title, detail);
      if (item.textMatches?.length) {
        const matches = document.createElement("small");
        matches.textContent = "OCR文字と地図名が一致: " + item.textMatches.map((x) => x.name).join("、");
        card.append(matches);
      }
      if (item.nearest?.length) {
        const nearest = document.createElement("small");
        nearest.textContent = "周辺の地図要素: " + item.nearest.slice(0, 5)
          .map((x) => x.name + " (" + Math.round(x.distanceKm * 1000) + "m)").join("、");
        card.append(nearest);
      }
      if (item.warning) {
        const warning = document.createElement("small");
        warning.textContent = "API情報: " + item.warning;
        card.append(warning);
      }
      osm.append(card);
    });
  }

  const terrain = $("terrainEvidence");
  terrain.replaceChildren();
  if (!evidence.terrain?.length) {
    terrain.textContent = "国土地理院の標高データは取得できませんでした。通信またはデータ範囲を確認してください。";
  } else {
    evidence.terrain.forEach((item) => {
      const card = document.createElement("article");
      card.className = "evidence-row";
      const title = document.createElement("b");
      title.textContent = "日本国内候補 #" + item.rank + " · 標高プロファイル";
      const detail = document.createElement("span");
      const center = Number.isFinite(item.centerElevation) ? item.centerElevation.toFixed(1) + " m" : "未取得";
      const relief = Number.isFinite(item.reliefMeters) ? item.reliefMeters.toFixed(1) + " m" : "—";
      detail.textContent = "中心標高 " + center + " · 周辺約220 mの標高差 " + relief;
      card.append(title, detail);
      if (item.source) {
        const source = document.createElement("small");
        source.textContent = "DEMソース: " + item.source;
        card.append(source);
      }
      const samples = document.createElement("small");
      samples.textContent = (item.samples || []).map((sample) =>
        sample.label + ": " + (Number.isFinite(sample.elevation) ? sample.elevation.toFixed(1) + " m" : "欠測")
      ).join(" / ");
      card.append(samples);
      if (item.warning) {
        const warning = document.createElement("small");
        warning.textContent = item.warning;
        card.append(warning);
      }
      terrain.append(card);
    });
  }

  const street = $("streetViewMatches");
  street.replaceChildren();
  if (!evidence.streetView?.length) {
    street.textContent = "候補周辺に公開KartaView道路画像がないか、API・画像へのアクセスが制限されています。道路画像の登録が少ない地域では表示されません。";
  } else {
    evidence.streetView.forEach((item) => {
      const card = document.createElement("article");
      card.className = "reference-card";
      const link = document.createElement("a");
      link.href = item.pageUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = "KartaView公開画像のメタデータを開く";
      const image = document.createElement("img");
      image.src = item.thumbUrl;
      image.alt = "KartaView 公開道路画像";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      link.append(image);

      const info = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = "KartaView · 候補 #" + (item.candidateRank || "—") + " 周辺";
      const detail = document.createElement("small");
      const details = ["距離 " + item.distanceMeters + " m"];
      if (item.shotDate) details.push("撮影 " + item.shotDate.slice(0, 10));
      if (Number.isFinite(item.heading)) details.push("向き " + Math.round(item.heading) + "°");
      detail.textContent = details.join(" · ");
      info.append(title, detail);

      const match = document.createElement("small");
      const matchParts = [];
      if (Number.isFinite(item.visualMatches)) {
        matchParts.push("ORB特徴点一致 " + item.visualMatches + "件");
      }
      if (Number.isFinite(item.geoclipImageSimilarity)) {
        matchParts.push("GeoCLIP cosine " + item.geoclipImageSimilarity.toFixed(3));
      }
      if (Number.isFinite(item.dinoImageSimilarity)) {
        matchParts.push("DINOv2 global " + item.dinoImageSimilarity.toFixed(3));
      }
      if (Number.isFinite(item.dinoPatch?.inliers)) {
        matchParts.push("DINO局所対応 " + item.dinoPatch.inliers + "点");
        matchParts.push("局所カバー率 " + Math.round((item.dinoPatch.coverage || 0) * 100) + "%");
      }
      if (Number.isFinite(item.visualGeometricConsistency)) {
        matchParts.push("FAST/BRIEF幾何整合 " + Math.round(item.visualGeometricConsistency * 100) + "%");
      }
      if (matchParts.length) matchParts.push("類似度は確率ではありません");
      if (matchParts.length) {
        match.textContent = matchParts.join(" · ");
      } else {
        match.textContent = item.visualError || item.embeddingError
          ? "画像比較エラー: " + (item.visualError || item.embeddingError)
          : "画像の特徴比較結果なし";
      }
      info.append(match);
      card.append(link, info);
      street.append(card);
    });
  }
}

function renderPublicLandmarkRecognition(report) {
  const status = $("landmarkRecognitionStatus");
  const summary = $("landmarkRecognitionSummary");
  const resultsNode = $("landmarkRecognitionResults");
  if (!status || !summary || !resultsNode) return;
  summary.replaceChildren();
  resultsNode.replaceChildren();

  if (!report || report.status === "error") {
    status.textContent = "認識モデルを利用できません";
    summary.textContent = report?.warnings?.join(" ") || "CLIPの取得または推論に失敗しました。GeoCLIP候補はそのまま有効です。";
    return;
  }
  if (report.status === "no-catalog" || !report.topJapanLandmarks?.length) {
    status.textContent = "国内候補なし";
    summary.textContent = report.warnings?.join(" ") || "日本国内のランドマーク候補を認識できませんでした。";
    return;
  }

  status.textContent = "独立認識完了 · 写真／イラスト2方式";
  const best = report.bestJapanLandmark;
  const summaryText = document.createElement("p");
  summaryText.textContent = [
    "国内ランドマーク候補 " + report.topJapanLandmarks.length + "件",
    "比較ラベル " + (report.scoredLabelCount || "—") + "件",
    "写真・イラスト両方式で上位一致 " + (best?.crossPromptAgreement ? "あり" : "なし"),
    "全比較クラス中の最上位 " + (best?.winsOverall ? "はい" : "いいえ"),
    best ? "国内候補 " + best.name : ""
  ].filter(Boolean).join(" · ");
  summary.append(summaryText);

  for (const item of report.topJapanLandmarks) {
    const card = document.createElement("article");
    card.className = "landmark-recognition-card";
    const title = document.createElement("b");
    title.textContent = item.rank + ". " + item.name;
    const details = document.createElement("small");
    const scoreParts = [
      "CLIP相対スコア " + (item.score * 100).toFixed(1),
      item.winningStyle === "illustration" ? "イラスト説明文が優勢" : "写真説明文が優勢",
      Number.isFinite(item.photographScore) ? "写真 " + (item.photographScore * 100).toFixed(1) : "",
      Number.isFinite(item.illustrationScore) ? "イラスト " + (item.illustrationScore * 100).toFixed(1) : "",
      item.crossPromptAgreement ? "両方式で上位" : ""
    ].filter(Boolean);
    details.textContent = scoreParts.join(" · ");

    const mapLink = document.createElement("a");
    mapLink.href = "https://www.openstreetmap.org/?mlat=" + encodeURIComponent(item.lat)
      + "&mlon=" + encodeURIComponent(item.lon) + "#map=17/" + item.lat + "/" + item.lon;
    mapLink.target = "_blank";
    mapLink.rel = "noopener noreferrer";
    mapLink.textContent = "ランドマークの基準位置を地図で確認";

    card.append(title, details, mapLink);
    if (item.sourceUrl) {
      const sourceLink = document.createElement("a");
      sourceLink.href = item.sourceUrl;
      sourceLink.target = "_blank";
      sourceLink.rel = "noopener noreferrer";
      sourceLink.textContent = "ランドマーク情報の参照元";
      card.append(sourceLink);
    }
    if (item.requiresReview) {
      const caution = document.createElement("small");
      caution.textContent = item.winsOverall
        ? "写真・イラスト両方での上位一致が弱いため要確認です。"
        : "海外ランドマークまたは一般物体クラスが上位です。国内候補は断定できません。";
      card.append(caution);
    }
    resultsNode.append(card);
  }

  if (report.topOutsideOrGeneric?.length) {
    const comparison = document.createElement("p");
    comparison.className = "landmark-recognition-note";
    comparison.textContent = "海外ランドマーク・一般的な構造物の比較候補: "
      + report.topOutsideOrGeneric.slice(0, 3).map((item) => item.name).join(" / ");
    resultsNode.append(comparison);
  }
  const note = document.createElement("p");
  note.className = "landmark-recognition-note";
  note.textContent = report.note || "CLIPスコアは確率や測位誤差ではありません。";
  resultsNode.append(note);
}

function renderRegionalInvestigation(report) {
  const status = $("regionalStatus");
  const summary = $("regionalSummary");
  const intersectionsNode = $("regionalIntersections");
  const buildingsNode = $("regionalBuildings");
  const referencesNode = $("regionalReferences");
  const strongMatchesNode = $("regionalStrongMatches");
  if (!status || !summary || !intersectionsNode || !buildingsNode || !referencesNode || !strongMatchesNode) return;

  summary.replaceChildren();
  intersectionsNode.replaceChildren();
  buildingsNode.replaceChildren();
  referencesNode.replaceChildren();
  strongMatchesNode.replaceChildren();

  if (!report || !Array.isArray(report.regions) || !report.regions.length) {
    status.textContent = report?.warnings?.[0] || "市区町村データを取得できませんでした。";
    summary.textContent = "市区町村の追加調査結果はありません。GeoCLIPの候補は保持されています。";
    return;
  }

  const totals = report.summary || {};
  status.textContent = report.status === "complete"
    ? "地域データ取得完了（網羅性は保証されません）"
    : "一部データのみ取得・候補範囲に制限あり";
  const summaryText = document.createElement("p");
  summaryText.textContent = [
    "市区町村候補 " + (totals.municipalities || report.regions.length) + "件",
    "道路 " + (totals.roads || 0) + "件",
    "交差点 " + (totals.intersections || 0) + "件",
    "建物形状データ " + (totals.buildings || 0) + "件",
    "公共施設等 " + (totals.pois || 0) + "件"
  ].join(" · ");
  summary.append(summaryText);

  for (const region of report.regions) {
    const regionCard = document.createElement("article");
    regionCard.className = "regional-region";
    const heading = document.createElement("b");
    heading.textContent = region.displayName || [region.prefecture, region.municipality].filter(Boolean).join(" ");
    const detail = document.createElement("small");
    detail.textContent = region.coverage + " · 参照元: " + region.source
      + " · 候補地点 " + (region.queriedSeedCount || 1) + "点"
      + (region.areaQuerySucceeded ? " · 行政区域境界検索" : " · 周辺範囲検索")
      + (region.features?.truncated ? " · 取得上限到達" : "");
    regionCard.append(heading, detail);
    summary.append(regionCard);
  }

  const intersections = report.regions.flatMap((region) =>
    (region.features?.intersections || []).map((item) => ({ ...item, regionName: region.displayName }))
  ).slice(0, 500);
  if (!intersections.length) {
    intersectionsNode.textContent = "取得範囲内にOSM交差点候補がありません。OSM未登録・取得範囲外の可能性があります。";
  } else {
    for (const item of intersections) {
      const card = document.createElement("article");
      card.className = "regional-item";
      const title = document.createElement("b");
      title.textContent = (item.regionName || "候補地域") + " · " + (item.roadArms || item.roadCount) + "方向の道路接続";
      const detail = document.createElement("small");
      detail.textContent = [
        item.roadNames?.length ? "道路名: " + item.roadNames.join(" / ") : "道路名なし",
        item.trafficSignal ? "信号あり" : "",
        item.crossing ? "横断・歩行者交差点タグあり" : "",
        item.stopControl ? "一時停止等タグあり" : "",
        "座標 " + item.lat.toFixed(5) + ", " + item.lon.toFixed(5)
      ].filter(Boolean).join(" · ");
      card.append(title, detail);
      const link = document.createElement("a");
      link.href = "https://www.openstreetmap.org/?mlat=" + encodeURIComponent(item.lat)
        + "&mlon=" + encodeURIComponent(item.lon) + "#map=19/" + item.lat + "/" + item.lon;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "OpenStreetMapで公開道路地点を確認";
      card.append(link);
      if (item.streetReferences?.length) {
        const refs = document.createElement("small");
        refs.textContent = "近傍の道路参照画像: " + item.streetReferences.length + "件";
        card.append(refs);
      }
      intersectionsNode.append(card);
    }
  }

  if ((report.summary?.intersections || 0) > intersections.length) {
    const note = document.createElement("p");
    note.className = "regional-note";
    note.textContent = "交差点候補 " + report.summary.intersections
      + "件を抽出しました。画面には上位 " + intersections.length + "件を表示しています。"
      + (report.summary.truncated ? " 取得上限に到達した可能性があります。" : "");
    intersectionsNode.append(note);
  }

  const buildingRows = report.regions.map((region) => ({
    region,
    count: region.features?.counts?.buildings || 0,
    types: Object.entries(region.features?.buildingTypeCounts || {}),
    colours: Object.entries(region.features?.buildingColourCounts || {})
  }));
  for (const row of buildingRows) {
    const card = document.createElement("article");
    card.className = "regional-item";
    const title = document.createElement("b");
    title.textContent = (row.region.displayName || "候補地域") + " · 建物形状の集計";
    const detail = document.createElement("small");
    detail.textContent = "建物タグ " + row.count + "件"
      + (row.types.length ? " · 分類 " + row.types.slice(0, 8).map(([type, count]) => type + " " + count).join(" / ") : "")
      + (row.colours.length ? " · 登録色 " + row.colours.slice(0, 6).map(([colour, count]) => colour + " " + count).join(" / ") : "")
      + " · 色や高さはOSMにタグがある場合のみ確認可能"
      + (row.region.features?.buildingDetailsTruncated ? " · 詳細一覧は上限で省略" : "");
    card.append(title, detail);
    buildingsNode.append(card);
  }
  const privacyNote = document.createElement("p");
  privacyNote.className = "regional-note";
  privacyNote.textContent = "住宅一軒ごとの住所・所有者・個人宅候補は表示しません。建物データは地域の建物密度・形状傾向の集計に使います。OSM未登録の建物や色は検出できません。";
  buildingsNode.append(privacyNote);

  const referenceBudget = document.createElement("p");
  referenceBudget.className = "regional-note";
  referenceBudget.textContent = "交差点候補から公開道路画像を最大 "
    + (report.streetImageSearchTargets || 0) + " 地点で検索し、取得画像 "
    + (report.streetImagePhotos || 0) + " 枚を比較しました。公開画像の有無・API制限により未調査地点があります。";
  referencesNode.append(referenceBudget);
  const refs = report.streetReferences || [];
  if (!refs.length) {
    const empty = document.createElement("p");
    empty.className = "regional-note";
    empty.textContent = "取得した交差点候補に近接する公開道路参照画像はありません。撮影画像がある地域でも、提供範囲・撮影方向・CORS制限により一致画像が得られない場合があります。";
    referencesNode.append(empty);
  } else {
    for (const item of refs.slice(0, 30)) {
      const card = document.createElement("article");
      card.className = "regional-reference";
      const link = document.createElement("a");
      link.href = item.pageUrl || item.imageUrl || "#";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "KartaView参照画像を確認";
      const detail = document.createElement("small");
      detail.textContent = "交差点まで " + item.distanceMeters + "m"
        + (Number.isFinite(item.visualMatches) ? " · FAST/BRIEF一致 " + item.visualMatches : "")
        + (Number.isFinite(item.dinoImageSimilarity) ? " · DINOv2 " + item.dinoImageSimilarity.toFixed(3) : "")
        + " · 類似度は位置確率ではありません";
      card.append(link, detail);
      referencesNode.append(card);
    }
  }

  const strongMatches = report.strongReferenceMatches || [];
  if (!strongMatches.length) {
    strongMatchesNode.textContent = "GeoCLIP類似度・局所特徴・幾何整合性の複数条件を満たす公開画像一致はありません。これは不一致の証明ではなく、参照画像不足や撮影方向の違いでも起こります。";
  } else {
    for (const item of strongMatches.slice(0, 20)) {
      const card = document.createElement("article");
      card.className = "regional-reference";
      const title = document.createElement("b");
      title.textContent = item.regionName + " · 強い視覚一致";
      const photoLink = document.createElement("a");
      photoLink.href = item.pageUrl || item.imageUrl || "#";
      photoLink.target = "_blank";
      photoLink.rel = "noopener noreferrer";
      photoLink.textContent = "照合したKartaView画像を開く";
      const mapLink = document.createElement("a");
      mapLink.href = "https://www.openstreetmap.org/?mlat=" + encodeURIComponent(item.intersectionLat)
        + "&mlon=" + encodeURIComponent(item.intersectionLon) + "#map=19/"
        + item.intersectionLat + "/" + item.intersectionLon;
      mapLink.target = "_blank";
      mapLink.rel = "noopener noreferrer";
      mapLink.textContent = "対応する公開交差点を地図で確認";
      const detail = document.createElement("small");
      detail.textContent = [
        "交差点まで " + item.distanceMeters + "m",
        Number.isFinite(item.geoclipImageSimilarity) ? "GeoCLIP画像類似度 " + item.geoclipImageSimilarity.toFixed(3) : "",
        Number.isFinite(item.dinoImageSimilarity) ? "DINOv2 " + item.dinoImageSimilarity.toFixed(3) : "",
        Number.isFinite(item.dinoPatch?.inliers) ? "パッチ内点 " + item.dinoPatch.inliers : "",
        Number.isFinite(item.visualMatches) ? "FAST/BRIEF一致 " + item.visualMatches : "",
        item.matchMethods?.join(" + ") || ""
      ].filter(Boolean).join(" · ") + " · 確率・測位精度ではなく、追加確認すべき視覚一致です。";
      card.append(title, photoLink, mapLink, detail);
      strongMatchesNode.append(card);
    }
  }

  if (report.warnings?.length) {
    const warning = document.createElement("p");
    warning.className = "regional-note";
    warning.textContent = [...new Set(report.warnings)].join(" ");
    summary.append(warning);
  }
}

function renderCandidates(results) {
  candidateResults.replaceChildren();
  candidateResults.className = "candidate-list";
  if (!Array.isArray(results) || !results.length) {
    candidateResults.textContent = "位置候補が返されませんでした。別の写真で再試行してください。";
    candidateResults.className = "candidate-list empty-state";
    return;
  }

  const summary = document.createElement("p");
  summary.className = "candidate-summary";
  const isInitialList = results.every((item) => !item.evidence);
  const referenceCount = results.filter((item) => item.referenceGps).length;
  summary.textContent = isInitialList
    ? "初期AI候補 " + results.length + "件を先に表示しています。まだGeoCLIPの類似度順位です。追加の地図・道路写真・地名照合後に順位を更新します。"
    : "最終候補 " + results.length + "件。GPS付き公開参照写真 " + referenceCount
      + "件。『未検証』はAI類似度だけで、撮影地点を確認できていない状態です。地図番号と候補番号は対応しています。";
  candidateResults.append(summary);

  results.forEach((item, index) => {
    const row = document.createElement("article");
    row.className = "candidate";
    row.tabIndex = 0;
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", (index + 1) + "位の位置候補。カードを選ぶと地図で表示します。");

    const preview = document.createElement("div");
    preview.className = "candidate-placeholder";
    if (item.referenceGps && isHttpsUrl(item.referenceThumbUrl)) {
      const image = document.createElement("img");
      image.src = item.referenceThumbUrl;
      image.alt = "";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => {
        preview.replaceChildren();
        preview.textContent = String(index + 1);
        preview.classList.remove("has-image");
      }, { once: true });
      preview.classList.add("has-image");
      preview.append(image);
    } else {
      preview.textContent = String(index + 1);
    }

    const info = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = (index + 1) + ". " + (item.municipality || item.name || "日本国内候補");
    const detail = document.createElement("small");
    const mapEvidence = item.osmEvidence;
    const corroboration = mapEvidence
      ? "周辺 " + (mapEvidence.roads || 0) + "道路 / " + (mapEvidence.buildings || 0) + "建物"
        + (mapEvidence.textMatches?.length ? " · OCR地名一致 " + mapEvidence.textMatches.length : "")
      : "";
    detail.textContent = [
      item.region,
      Number(item.lat).toFixed(5) + ", " + Number(item.lon).toFixed(5),
      item.referenceGps ? "参照写真のGPS座標（撮影地の確定値ではありません）" : "",
      corroboration
    ].filter(Boolean).join(" · ");

    const verification = document.createElement("small");
    verification.className = "candidate-confidence";
    verification.textContent = item.evidenceStrength || "未検証 — AI類似度の順位のみ";
    info.append(title, detail, verification);
    const referenceUrl = item.referenceGps ? trustedKartaViewUrl(item.referencePageUrl) : "";
    if (referenceUrl) {
      const referenceLink = document.createElement("a");
      referenceLink.href = referenceUrl;
      referenceLink.target = "_blank";
      referenceLink.rel = "noopener noreferrer";
      referenceLink.textContent = "KartaViewで参照写真を見る ↗";
      referenceLink.addEventListener("click", (event) => event.stopPropagation());
      info.append(referenceLink);
    }

    const score = document.createElement("div");
    score.className = "score";
    score.textContent = item.referenceGps
      ? "GPS付き参照写真"
      : item.evidence?.regionalVisualMatches
        ? "道路写真一致"
      : item.evidence?.streetVisualMatches
        ? "参照写真一致"
        : item.evidence?.ocrMapNameMatches >= 2
          ? "地名複数一致"
          : item.evidenceStrength?.startsWith("未検証")
            ? "未検証" : "補助根拠";
    const scoreDetail = document.createElement("small");
    scoreDetail.textContent = item.referenceGps
      ? "参照写真GPS · 約" + (Number(item.referenceDistanceMeters) || 0) + " m先の交差点"
      : "GeoCLIP #" + (item.geoClipOriginalRank || item.geoRank || index + 1)
        + (Number.isFinite(item.rankingScore) ? " · 相対値 " + item.rankingScore.toFixed(3) : "");
    score.append(scoreDetail);

    row.append(preview, info, score);
    row.addEventListener("click", () => focusCandidate(item));
    row.addEventListener("keydown", (event) => {
      if (event.target !== row) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        focusCandidate(item);
      }
    });
    candidateResults.append(row);
  });
}

function focusCandidate(item) {
  if (!state.map || !item) return;
  state.map.setView([item.lat, item.lon],
    item.referenceGps ? 16 : item.geoCandidate ? 11 : Math.max(16, state.map.getZoom()),
    { animate: true });
  const marker = state.candidateMarkers.get(item.id);
  if (marker) marker.openPopup();
}

async function compareLandmarks() {
  if (state.predictionRunning) {
    toast("位置推定はすでに実行中です。進捗表示をご確認ください。");
    return;
  }
  if (!state.file || !state.imageFile) {
    candidateResults.textContent = "先に写真を選択し、JPEGへの変換が完了するまでお待ちください。";
    candidateResults.className = "candidate-list empty-state";
    setProgress(0, "解析する写真がありません。");
    toast("先に写真を選択してください。");
    return;
  }

  // StreetCLIP is intentionally disabled in the commercial-safe workflow
  // because its distributed model is CC BY-NC 4.0.
  const useStreetClip = false;
  state.streetClipUsed = false;
  const predictionToken = state.selectionToken;
  state.predictionRunning = true;
  setBusy(compareButton, true, "準備しています…");
  setBusy(loadDinoButton, true, "AI処理中…");
  candidateResults.textContent = useStreetClip
    ? "StreetCLIP（約298 MB）で47都道府県の地域候補を判定し、その後GeoCLIPでGPS候補を再探索します。"
    : "GeoCLIP（約190 MB）で日本国内のGPS候補を詳細探索します。";
  candidateResults.className = "candidate-list empty-state";
  resetSceneEvidence();
  setMetric("dinoStatus", state.geoReady ? "準備済み・推論中" : "初回モデル読込中");
  setProgress(1, "日本国内位置推定を開始しています…");
  fileInput.disabled = true;
  $("clearPhoto").disabled = true;

  try {
    await yieldToBrowser();
    if (!state.analysis) {
      setProgress(3, "① 画像を解析用サイズへ整えています…");
      await yieldToBrowser();
      state.analysis = await analyzeImageFile(state.imageFile);
    }

    setProgress(5, "② EXIF / XMP / IPTCを確認しています…");
    await yieldToBrowser();
    await ensureMetadataParsed();

    if (!state.geoReady) {
      setProgress(7, "③ GeoCLIPの初回モデルを取得・初期化中…",
        "約190 MB · 初回のみ。次回はブラウザキャッシュを利用します。");
      await yieldToBrowser();
    } else {
      setProgress(8, "③ GeoCLIPモデルは読み込み済みです。推論を開始します…");
      await yieldToBrowser();
    }

    const results = await locateImageJapan(state.analysis.canvas, state.landmarks, (info) => {
      if (info.status === "matching" && Number.isFinite(info.progress)) {
        const percent = 12 + info.progress * 0.62;
        setProgress(percent, info.message || "日本国内のGPS候補を照合中…");
      } else if (info.status === "analysis") {
        setProgress(10, info.message || "画像のAI特徴を抽出中…");
      } else if (info.status === "gallery") {
        const progress = Number.isFinite(info.progress) ? info.progress : 0;
        setProgress(8 + progress * 0.5, info.message || "日本の陸地データを確認中…");
      } else if (info.status === "runtime" || info.status === "progress" || info.status === "progress_total"
        || info.status === "download" || info.status === "initiate" || info.status === "ready") {
        handleModelProgress(info);
      } else if (info.message) {
        setProgress(10, info.message);
      }
    }, {
      topK: 10, multiCrop: true,
      multiCropCount: useStreetClip ? 3 : 2,
      useStreetClip
    });
    if (predictionToken !== state.selectionToken) return;
    state.streetClipUsed = results.some((item) => item.streetClipEnabled === true);

    if (!results.length) throw new Error("日本国内の候補を作成できませんでした。別の写真で再試行してください。");
    // Show the first AI candidates immediately. Optional evidence can continue afterwards.
    renderCandidates(results);
    updateMap(results);
    setProgress(78, "④ GeoCLIP候補を表示しました。独立ランドマーク認識を開始します…",
      "写真・イラスト2方式のCLIP照合を追加します。モデル重みは初回約190 MBです。");
    await yieldToBrowser();

    // The separate CLIP head recognizes named landmarks from the image itself.
    // It never rewrites GeoCLIP coordinates or claims the landmark anchor is the camera position.
    try {
      const isLocalQaHost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
      const qaClassifier = isLocalQaHost
        && typeof window.__NOVA_GEO_QA_HOOKS__?.landmarkClassifier === "function"
        ? window.__NOVA_GEO_QA_HOOKS__.landmarkClassifier : undefined;
      const recognition = await recognizePublicLandmarks(
        state.analysis.canvas,
        state.landmarks,
        (info) => {
          if (info.status === "landmark-model" || info.status === "landmark-clip-runtime"
            || info.status === "landmark-clip-ready" || info.status === "landmark-classification"
            || info.status === "landmark-clip-retry" || info.progress !== undefined) {
            setProgress(79, info.message || "ランドマーク画像を説明文と比較中…");
          }
        },
        qaClassifier ? { classifier: qaClassifier } : {}
      );
      if (predictionToken !== state.selectionToken) return;
      state.landmarkRecognition = recognition;
      renderPublicLandmarkRecognition(recognition);
    } catch (landmarkError) {
      if (predictionToken !== state.selectionToken) return;
      state.landmarkRecognition = {
        status: "error",
        warnings: ["独立ランドマーク認識を利用できません: " + (landmarkError?.message || String(landmarkError))]
      };
      renderPublicLandmarkRecognition(state.landmarkRecognition);
    }
    await yieldToBrowser();

    const evidence = await analyzeSceneEvidence(state.analysis.canvas, results.slice(0, 5), (info) => {
      if (info.status === "ocr-progress" && Number.isFinite(info.progress)) {
        setProgress(80 + info.progress * 0.08, info.message);
      } else if (info.status === "osm" || info.status === "commons" || info.status === "visual-search"
        || info.status === "streetview" || info.status === "terrain") {
        setProgress(88, info.message);
      } else if (info.message) {
        setProgress(90, info.message);
      }
    }, { useDinoVpr: !state.streetClipUsed });

    if (state.metadata?.gpsPresent && state.metadata.gps && results.length) {
      const firstGeoClipCandidate = results[0];
      const distanceKm = haversineDistanceKm(
        state.metadata.gps.latitude, state.metadata.gps.longitude,
        firstGeoClipCandidate.lat, firstGeoClipCandidate.lon
      );
      evidence.exif = {
        gpsPresent: true,
        candidateId: firstGeoClipCandidate.id,
        nearestDistanceKm: distanceKm
      };
    } else {
      evidence.exif = { gpsPresent: false };
    }

    if (predictionToken !== state.selectionToken) return;
    state.sceneEvidence = evidence;
    renderSceneEvidence(evidence);

    // Search municipal OSM features after the initial independent AI candidates
    // are available. Errors here must never discard the primary GeoCLIP ranking.
    let regionalReport = null;
    try {
      setProgress(92, "⑥ 市区町村・交差点・道路・公共施設を追加調査中…",
        "GeoCLIP上位候補から離れた最大3地点を選び、別地域も再検証します。");
      await yieldToBrowser();
      regionalReport = await investigateJapanRegions(state.analysis.canvas, results.slice(0, 10), (info) => {
        if (info.status === "municipality" || info.status === "regional-osm" || info.status === "regional-complete") {
          setProgress(93, info.message || "市区町村データを照合中…");
        }
      }, { maxSeeds: 3, separationMeters: 5000, fallbackRadiusMeters: 1800 });
      const municipalPhotos = await searchMunicipalStreetImages(
        state.analysis.canvas,
        regionalReport,
        (info) => {
          if (info.status === "regional-street-search" || info.status === "regional-street-warning"
            || info.status === "streetview") {
            setProgress(96, info.message || "交差点付近の公開参照画像を照合中…");
          }
        },
        { maxIntersections: 6, separationMeters: 180, useDino: true }
      );
      const combinedStreetPhotos = new Map();
      for (const photo of [...(evidence.streetView || []), ...municipalPhotos]) {
        if (photo?.id && !combinedStreetPhotos.has(String(photo.id))) {
          combinedStreetPhotos.set(String(photo.id), photo);
        }
      }
      regionalReport = attachRegionalStreetEvidence(regionalReport, [...combinedStreetPhotos.values()]);
      if (predictionToken !== state.selectionToken) return;
      state.regionalEvidence = regionalReport;
      renderRegionalInvestigation(regionalReport);
    } catch (regionalError) {
      const message = regionalError?.message || String(regionalError);
      state.regionalEvidence = { status: "error", regions: [], summary: {}, warnings: [message] };
      regionalReport = state.regionalEvidence;
      renderRegionalInvestigation(state.regionalEvidence);
      evidence.warnings ||= [];
      evidence.warnings.push("市区町村の追加調査: " + message);
    }

    const municipalityByCandidate = new Map();
    for (const region of regionalReport?.regions || []) {
      for (const seed of region.seedCoordinates || []) {
        municipalityByCandidate.set(String(seed.id), region.displayName || region.municipality || "");
      }
    }
    const namedResults = results.map((item) => ({
      ...item,
      municipality: municipalityByCandidate.get(String(item.id)) || ""
    }));
    const fusedResults = fuseLocationEvidence(namedResults, evidence, regionalReport);
    renderCandidates(fusedResults);
    updateMap(fusedResults);

    const evidenceCount = (evidence.ocr?.phrases?.length || 0)
      + (evidence.commons?.filter((item) => Number.isFinite(item.visualMatches) && item.visualMatches > 0).length || 0)
      + (evidence.osm?.reduce((sum, item) => sum + (item.textMatches?.length || 0), 0) || 0)
      + (evidence.streetView?.filter((item) => Number.isFinite(item.visualMatches) && item.visualMatches > 0).length || 0);
    const streetCount = evidence.streetView?.length || 0;
    const terrainCount = evidence.terrain?.filter((item) => Number.isFinite(item.centerElevation)).length || 0;
    const streetMatches = evidence.streetView?.filter((item) =>
      Number.isFinite(item.visualMatches) && item.visualMatches >= 4
      && Number.isFinite(item.geoclipImageSimilarity) && item.geoclipImageSimilarity >= 0.84
      && (evidence.streetViewDinoEnabled === false
        || (Number.isFinite(item.dinoImageSimilarity) && item.dinoImageSimilarity >= 0.78))
    ).length || 0;
    const streetMatchMethod = evidence.streetViewDinoEnabled === false
      ? "ORB＋GeoCLIP" : "ORB＋GeoCLIP＋DINOv2";
    setProgress(100, "日本国内の位置推定と追加照合が完了しました。",
      "KartaView公開道路画像 " + streetCount + "件（" + streetMatchMethod + "一致 " + streetMatches
        + "件） · 追加根拠 " + evidenceCount + "件 · 標高確認 " + terrainCount
        + "候補 · 候補は推定値です。");
    state.geoReady = true;
    setMetric("dinoStatus", "準備完了");
    toast("日本国内位置推定と公開道路画像・OCR・地図の照合が完了しました。");
    window.setTimeout(clearProgress, 10000);
  } catch (error) {
    const message = error?.message || String(error);
    candidateResults.textContent = "位置推定に失敗しました: " + message
      + "\n通信エラーの場合は、回線を切り替えるか、数分後に再試行してください。";
    candidateResults.className = "candidate-list empty-state";
    setProgress(0, "位置推定エラー", message);
    setMetric("dinoStatus", state.geoReady ? "準備完了" : "初期化失敗");
    toast("位置推定エラー: " + message);
  } finally {
    state.predictionRunning = false;
    fileInput.disabled = false;
    $("clearPhoto").disabled = false;
    setBusy(compareButton, false);
    setBusy(loadDinoButton, false);
  }
}

async function loadLeaflet() {
  if (window.L) return window.L;
  const sources = [
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
    "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"
  ];

  let lastError;
  for (const src of sources) {
    try {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.crossOrigin = "anonymous";
        script.onload = resolve;
        script.onerror = () => reject(new Error("Leaflet CDN error: " + new URL(src).host));
        document.head.append(script);
      });
      if (window.L) return window.L;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("地図ライブラリを読み込めませんでした。");
}

async function initMap() {
  const L = await loadLeaflet();
  const map = L.map("map", {
    worldCopyJump: true,
    zoomControl: true,
    scrollWheelZoom: true,
    maxZoom: 19,
    preferCanvas: true
  }).setView([36.5, 138.0], 5);

  const gsiStandard = L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png", {
    minZoom: 2,
    maxZoom: 18,
    maxNativeZoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/">国土地理院・地理院タイル</a>'
  });
  const gsiPhotoLayer = L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg", {
    minZoom: 2,
    maxZoom: 18,
    maxNativeZoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/">国土地理院・航空写真</a>'
  });
  const osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    minZoom: 1,
    maxZoom: 19,
    maxNativeZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });

  const mapStatus = $("mapStatus");
  let tileLoaded = false;
  let usedOsmFallback = false;
  gsiStandard.on("tileload", () => {
    tileLoaded = true;
    if (mapStatus) mapStatus.textContent = "地図タイルを表示中 · 国土地理院";
  });
  osmLayer.on("tileload", () => {
    if (mapStatus) mapStatus.textContent = usedOsmFallback
      ? "地図タイルを表示中 · OpenStreetMap（自動切替）"
      : "地図タイルを表示中 · OpenStreetMap";
  });
  gsiStandard.on("tileerror", () => {
    if (!tileLoaded && !usedOsmFallback) {
      usedOsmFallback = true;
      map.removeLayer(gsiStandard);
      osmLayer.addTo(map);
      if (mapStatus) mapStatus.textContent = "国土地理院タイルに接続できないため、OpenStreetMapへ自動切替しました。";
    }
  });
  gsiPhotoLayer.on("tileerror", () => {
    if (mapStatus) mapStatus.textContent = "航空写真を取得できません。標準地図またはOpenStreetMapへ戻してください。";
  });
  osmLayer.on("tileerror", () => {
    if (usedOsmFallback && mapStatus) mapStatus.textContent = "地図タイルの取得に失敗しました。通信環境を確認してください。";
  });
  gsiStandard.addTo(map);
  L.control.layers({
    "国土地理院・標準地図": gsiStandard,
    "国土地理院・航空写真": gsiPhotoLayer,
    "OpenStreetMap": osmLayer
  }, null, { collapsed: true }).addTo(map);
  map.on("baselayerchange", (event) => {
    if (event.layer === gsiPhotoLayer && map.getZoom() < 14) {
      map.setZoom(14, { animate: false });
      if (mapStatus) mapStatus.textContent = "航空写真はズーム14以上で表示します。";
    }
  });
  L.control.scale({ metric: true, imperial: false, position: "bottomleft" }).addTo(map);

  state.map = map;
  state.markerLayer = L.layerGroup().addTo(map);
  state.gpsMarkerLayer = L.layerGroup().addTo(map);
  state.candidateMarkers = new Map();
  map.whenReady(() => {
    window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
  });
  window.addEventListener("resize", () => map.invalidateSize({ pan: false }), { passive: true });
  updateMap(state.landmarks);
}

function updateMap(items) {
  if (!state.map || !state.markerLayer) return;
  const safeItems = Array.isArray(items) ? items : [];
  state.markerLayer.clearLayers();
  state.candidateMarkers.clear();

  const hasRankedCandidates = safeItems.length > 0;
  const display = hasRankedCandidates ? safeItems.slice(0, 10) : state.landmarks;
  const points = [];
  display.forEach((item, index) => {
    const lat = Number(item.lat), lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    points.push([lat, lon]);
    const rank = index + 1;
    const icon = window.L.divIcon({
      className: "",
      html: '<span class="candidate-pin ' + (rank === 1 ? "first" : "") + '">' + (hasRankedCandidates ? rank : "★") + "</span>",
      iconSize: rank === 1 ? [34, 34] : [28, 28],
      iconAnchor: rank === 1 ? [17, 17] : [14, 14]
    });

    const referencePage = item.referenceGps ? trustedKartaViewUrl(item.referencePageUrl) : "";
    const locationNote = item.referenceGps
      ? "この座標は照合したKartaView参照写真のGPS位置です。元画像の撮影位置と同一とは限りません。"
      : "GeoCLIPの類似度順位であり、撮影GPSや確定地点ではありません。";
    const popup = hasRankedCandidates
      ? "<b>" + (item.referenceGps ? "公開道路写真の照合地点" : "参考候補 #" + rank)
        + " · " + escapeHtml(item.municipality || item.name || "日本国内候補") + "</b><br>"
        + escapeHtml(lat.toFixed(5) + ", " + lon.toFixed(5)) + "<br>"
        + escapeHtml(item.evidenceStrength || "未検証 — AI類似度の順位のみ")
        + "<br><small>" + escapeHtml(locationNote) + "</small>"
        + (referencePage ? '<br><a href="' + escapeHtml(referencePage)
          + '" target="_blank" rel="noopener noreferrer">照合した公開参照写真を開く ↗</a>' : "")
      : "<b>" + escapeHtml(item.name) + "</b><br>" + escapeHtml(item.region);
    const marker = window.L.marker([lat, lon], { icon }).bindPopup(popup);
    marker.addTo(state.markerLayer);
    if (item.id) state.candidateMarkers.set(item.id, marker);
  });

  const summary = $("mapSummary");
  if (hasRankedCandidates) {
    const top = safeItems[0];
    summary.classList.remove("hidden");
    $("mapCandidateTitle").textContent = "第1候補: " + (top.municipality || top.name);
    $("mapCandidateDetail").textContent =
      Number(top.lat).toFixed(5) + ", " + Number(top.lon).toFixed(5)
      + " · " + (top.evidenceStrength || "未検証");
    if (points.length > 1) {
      state.map.fitBounds(window.L.latLngBounds(points), {
        padding: [28, 28],
        maxZoom: 9,
        animate: false
      });
    } else if (points.length === 1) {
      state.map.setView(points[0], 12, { animate: false });
    }
  } else {
    summary.classList.add("hidden");
    $("mapCandidateTitle").textContent = "—";
    $("mapCandidateDetail").textContent = "—";
    state.map.setView([36.5, 138.0], 5, { animate: false });
  }
  window.requestAnimationFrame(() => state.map?.invalidateSize?.({ pan: false }));
}

function toggleExifGps() {
  const gps = state.metadata?.gps;
  if (!gps || !state.map || !state.gpsMarkerLayer) return;

  if (state.gpsVisible) {
    state.gpsVisible = false;
    state.gpsMarkerLayer.clearLayers();
    $("showExifGpsButton").textContent = "EXIF GPSを地図に表示";
    $("gpsCoordinateText").textContent = "GPS座標を非表示にしました。";
    return;
  }

  state.gpsVisible = true;
  const coordinate = gps.latitude.toFixed(6) + ", " + gps.longitude.toFixed(6);
  $("gpsCoordinateText").textContent = "GPS: " + coordinate
    + (Number.isFinite(gps.altitude) ? " · 高度 " + gps.altitude.toFixed(1) + " m" : "")
    + "（この端末内だけに表示）";
  $("showExifGpsButton").textContent = "GPS座標を非表示";

  state.gpsMarkerLayer.clearLayers();
  const marker = window.L.circleMarker([gps.latitude, gps.longitude], {
    radius: 9,
    color: "#fff",
    weight: 3,
    fillColor: "#11a9bd",
    fillOpacity: 1
  }).bindPopup(
    "<b>写真のEXIF GPS位置</b><br>" + escapeHtml(coordinate)
      + "<br><small>写真メタデータの座標です。外部には送信されません。</small>"
  );
  marker.addTo(state.gpsMarkerLayer);
  state.map.setView([gps.latitude, gps.longitude], 17, { animate: true });
  marker.openPopup();
}

function isHttpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

function trustedKartaViewUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:"
      && (url.hostname === "kartaview.org" || url.hostname.endsWith(".kartaview.org"))
      ? url.href : "";
  } catch {
    return "";
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function clearPhoto() {
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.selectionToken++;
  state.file = null;
  state.imageFile = null;
  state.imageInfo = null;
  state.previewUrl = null;
  state.analysis = null;
  fileInput.value = "";
  $("photoPreview").removeAttribute("src");
  $("previewWrap").classList.add("hidden");
  $("dropzone").classList.remove("hidden");

  analyzeButton.disabled = true;
  orbButton.disabled = true;
  loadDinoButton.disabled = true;
  compareButton.disabled = true;
  candidateResults.textContent = "写真を選択して解析すると、比較を開始できます。";
  candidateResults.className = "candidate-list empty-state";
  $("analysisState").textContent = "待機中";

  [
    "dimensionMetric", "sizeMetric", "edgeMetric", "colorMetric",
    "brightnessMetric", "analysisResolution"
  ].forEach((id) => setMetric(id, "—"));
  setMetric("exifMetric", "未解析");
  setMetric("gpsMetric", "未解析");
  setMetric("opencvStatus", "未読込");
  resetMetadataPanel();
  state.sceneEvidence = null;
  resetSceneEvidence();
  updateMap([]);
  clearProgress();
}

function bindEvents() {
  fileInput.addEventListener("change", () => {
    if (state.predictionRunning) {
      toast("位置推定中は写真を変更できません。完了してから変更してください。");
      return;
    }
    void handleFile(fileInput.files?.[0]);
  });
  $("clearPhoto").addEventListener("click", clearPhoto);
  preloadButton.addEventListener("click", (event) => {
    event.preventDefault();
    void prepareOfflineResources();
  });
  $("showExifGpsButton").addEventListener("click", toggleExifGps);
  analyzeButton.addEventListener("click", runImageAnalysis);
  orbButton.addEventListener("click", runOrb);
  loadDinoButton.addEventListener("click", (event) => {
    event.preventDefault();
    void loadAiModel().catch((error) => toast("AIモデルの準備に失敗しました: " + (error?.message || String(error))));
  });
  compareButton.addEventListener("click", (event) => {
    event.preventDefault();
    void compareLandmarks().catch((error) => {
      const message = error?.message || String(error);
      candidateResults.textContent = "処理を開始できませんでした: " + message;
      setProgress(0, "位置推定を開始できませんでした。", message);
      toast(message);
    });
  });

  const dropzone = $("dropzone");
  ["dragenter", "dragover"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragover");
  }));
  ["dragleave", "drop"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragover");
  }));
  dropzone.addEventListener("drop", (event) => {
    if (state.predictionRunning) return;
    void handleFile(event.dataTransfer?.files?.[0]);
  });
}

async function init() {
  bindEvents();
  const startupWarnings = [];
  try {
    if ("serviceWorker" in navigator) {
      await navigator.serviceWorker.register("./service-worker.js?v=0.18.0");
    }
  } catch (error) {
    startupWarnings.push("オフライン用アプリ本体キャッシュは未登録です: " + (error?.message || String(error)));
  }
  try {
    state.landmarks = await loadLandmarks();
  } catch {
    state.landmarks = [];
    startupWarnings.push("補助ランドマークは未取得です。GPSモデル単独で続行できます。");
  }
  try {
    state.preloaded = localStorage.getItem("nova-geo-preloaded-v0.18.0") === "1";
  } catch { state.preloaded = false; }
  if (state.preloaded && $("preloadStatus")) {
    $("preloadStatus").textContent = "以前の一括準備記録あり。モデルキャッシュが消えている場合は再実行してください。";
  }
  $("analysisState").textContent = "待機中";
  try {
    await initMap();
  } catch (error) {
    startupWarnings.push("地図を初期化できませんでした: " + (error?.message || String(error)));
    const mapStatus = $("mapStatus");
    if (mapStatus) mapStatus.textContent = "地図ライブラリを取得できません。ネットワークを確認してください。";
  }
  runtimeStatus.textContent = startupWarnings.length
    ? "一部機能が未接続" : "ローカルAI · WASM CPU";
  if (startupWarnings.length) {
    setProgress(0, "起動しました。一部機能は未接続です。", startupWarnings.join(" "));
  }
}

init();
