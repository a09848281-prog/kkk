import { analyzeImageFile, runOrbDetection } from "./wasm-engine.js?v=0.4.0";
import { parsePhotoMetadata } from "./metadata.js?v=0.4.0";
import { loadLandmarks, loadDinoModel, compareAgainstPublicLandmarks } from "./landmark-engine.js?v=0.4.0";

const $ = (id) => document.getElementById(id);
const state = {
  file: null,
  previewUrl: null,
  analysis: null,
  metadata: null,
  gpsVisible: false,
  landmarks: [],
  dinoReady: false,
  map: null,
  markerLayer: null,
  gpsMarkerLayer: null,
  candidateMarkers: new Map()
};

const runtimeStatus = $("runtimeStatus");
const fileInput = $("fileInput");
const analyzeButton = $("analyzeButton");
const orbButton = $("orbButton");
const loadDinoButton = $("loadDinoButton");
const compareButton = $("compareButton");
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

function handleFile(file) {
  if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp", "image/avif", "image/heic", "image/heif", "image/tiff", "image/x-tiff", "image/heic-sequence", "image/heif-sequence"].includes(file.type)) {
    toast("JPEG・PNG・WebP・AVIF・HEIC・TIFF画像を選択してください。");
    return;
  }
  if (file.size > 30 * 1024 * 1024) {
    toast("安全のため、30 MB以下の画像を選択してください。");
    return;
  }

  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.file = file;
  state.analysis = null;
  state.previewUrl = URL.createObjectURL(file);
  $("photoPreview").src = state.previewUrl;
  $("fileName").textContent = file.name;
  $("fileMeta").textContent = formatBytes(file.size) + " · " + (file.type || "画像");
  $("previewWrap").classList.remove("hidden");
  $("dropzone").classList.add("hidden");
  analyzeButton.disabled = false;
  orbButton.disabled = false;
  loadDinoButton.disabled = false;
  compareButton.disabled = false;
  $("analysisState").textContent = "未解析";
  setMetric("dimensionMetric", "—");
  setMetric("sizeMetric", (file.size / (1024 * 1024)).toFixed(2));
  setMetric("edgeMetric", "—");
  setMetric("colorMetric", "—");
  setMetric("brightnessMetric", "—");
  setMetric("analysisResolution", "—");
  setMetric("exifMetric", "未解析");
  setMetric("gpsMetric", "未解析");
  setMetric("opencvStatus", "未読込");
  resetMetadataPanel();
  candidateResults.textContent = "「公開ランドマークと比較」を押すと、登録済みの公開名所と参照画像を照合します。";
  candidateResults.className = "candidate-list empty-state";
  updateMap([]);
  toast("写真を端末内に読み込みました。");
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

async function runImageAnalysis() {
  if (!state.file) return;
  setBusy(analyzeButton, true, "解析中…");
  $("analysisState").textContent = "解析中";
  $("metadataState").textContent = "画像とメタデータを端末内で解析しています…";

  try {
    const [imageResult, metadataResult] = await Promise.all([
      analyzeImageFile(state.file).then((value) => ({ value })).catch((error) => ({ error })),
      parsePhotoMetadata(state.file).then((value) => ({ value })).catch((error) => ({ error }))
    ]);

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
    $("analysisState").textContent = "エラー";
    $("metadataState").textContent = "解析エラー: " + (error.message || "不明なエラー");
    toast(error.message || "画像解析に失敗しました。");
  } finally {
    setBusy(analyzeButton, false);
  }
}

async function runOrb() {
  if (!state.file) return;
  setBusy(orbButton, true, "OpenCV取得中…");
  setMetric("opencvStatus", "OpenCV / WASM取得中");
  setProgress(2, "OpenCV.jsのWASMエンジンを読み込んでいます…");
  try {
    if (!state.analysis) state.analysis = await analyzeImageFile(state.file);
    const result = await runOrbDetection(state.analysis.canvas, (message) => {
      if (message.startsWith("OpenCV")) setProgress(8, message);
      else if (message.includes("初期化完了")) setProgress(55, message);
      else if (message.includes("変換中")) setProgress(68, message);
      else if (message.includes("検出中")) setProgress(82, message);
      else if (message.includes("代替")) setProgress(85, message);
      setMetric("opencvStatus", message);
    });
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
    setMetric("opencvStatus", "解析エラー");
    setProgress(0, "ORB解析に失敗しました。OpenCVと代替エンジンの詳細:");
    progressBytes.textContent = error.message || String(error);
    toast(error.message || "OpenCV解析に失敗しました。");
  } finally {
    setBusy(orbButton, false);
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

async function loadAiModel() {
  setBusy(loadDinoButton, true, "AIモデル取得中…");
  setMetric("dinoStatus", "取得中");
  setProgress(2, "WASMランタイムとDINOv2-baseを準備中…", "WASM Q8は約91 MB、対応端末のWebGPU FP16は約173 MBです。初回はランタイムも取得します。");
  try {
    await loadDinoModel(handleModelProgress);
    state.dinoReady = true;
    setMetric("dinoStatus", "準備完了");
    setProgress(100, "DINOv2-base 準備完了", "モデルとランタイムはブラウザキャッシュに保存される場合があります。");
    toast("高精度DINOv2-base AIモデルを読み込みました。");
    window.setTimeout(clearProgress, 3000);
  } catch (error) {
    state.dinoReady = false;
    setMetric("dinoStatus", "取得エラー");
    setProgress(0, "AIモデルの取得・初期化に失敗しました。", error.message || String(error));
    toast("AIモデルの読込に失敗: " + (error.message || "不明なエラー"));
  } finally {
    setBusy(loadDinoButton, false);
  }
}

function renderCandidates(results) {
  candidateResults.replaceChildren();
  candidateResults.className = "candidate-list";
  if (!results.length) {
    candidateResults.textContent = "照合できる参照画像がありませんでした。通信状態を確認してください。";
    candidateResults.className = "candidate-list empty-state";
    return;
  }

  results.forEach((item, index) => {
    const row = document.createElement("article");
    row.className = "candidate";
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", (index + 1) + "位の候補 " + item.name + " を地図で表示");

    const image = document.createElement("img");
    image.src = item.imageUrl;
    image.alt = item.name + " の公開参照画像";
    image.loading = "lazy";

    const info = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = (index + 1) + ". " + item.name;
    const detail = document.createElement("small");
    detail.textContent = item.region + " · " + item.imageTitle
      + (item.evidenceCount ? " · 参照画像 " + item.evidenceCount + " 枚を照合" : "");
    info.append(title, detail);

    const score = document.createElement("div");
    score.className = "score";
    score.textContent = item.similarity + " / 100";
    row.append(image, info, score);

    row.addEventListener("click", () => focusCandidate(item));
    row.addEventListener("keydown", (event) => {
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
  state.map.setView([item.lat, item.lon], Math.max(16, state.map.getZoom()), { animate: true });
  const marker = state.candidateMarkers.get(item.id);
  if (marker) marker.openPopup();
}

async function compareLandmarks() {
  if (!state.file) return;
  setBusy(compareButton, true, "照合中…");
  setBusy(loadDinoButton, true, "処理中…");
  candidateResults.textContent = "WASM AIモデルを確認し、公開参照画像を比較しています…";
  candidateResults.className = "candidate-list empty-state";
  setProgress(3, "比較処理を開始…");

  try {
    const results = await compareAgainstPublicLandmarks(state.file, state.landmarks, (info) => {
      if (info.status === "matching" && Number.isFinite(info.index)) {
        const percent = 12 + (info.index / Math.max(1, info.count)) * 82;
        setProgress(percent, info.message || "公開参照画像を比較中…");
      } else if (info.status === "analysis") {
        setProgress(10, info.message);
      } else {
        handleModelProgress(info);
      }
    });

    renderCandidates(results);
    updateMap(results);
    setProgress(100, "比較完了。類似度は位置の確率ではありません。");
    state.dinoReady = true;
    setMetric("dinoStatus", "準備完了");
    toast("公開ランドマークとの視覚比較が完了しました。");
    window.setTimeout(clearProgress, 3500);
  } catch (error) {
    candidateResults.textContent = error.message || "比較に失敗しました。";
    candidateResults.className = "candidate-list empty-state";
    setProgress(0, "公開ランドマーク比較に失敗しました。", error.message || String(error));
    toast(error.message || "比較に失敗しました。");
  } finally {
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
    maxZoom: 19
  }).setView([36.2, 138.0], 5);

  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    minZoom: 1,
    maxZoom: 19,
    maxNativeZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  L.control.scale({ metric: true, imperial: false, position: "bottomleft" }).addTo(map);

  state.map = map;
  state.markerLayer = L.layerGroup().addTo(map);
  state.gpsMarkerLayer = L.layerGroup().addTo(map);
  state.candidateMarkers = new Map();
  updateMap(state.landmarks);
}

function updateMap(items) {
  if (!state.map || !state.markerLayer) return;
  state.markerLayer.clearLayers();
  state.candidateMarkers.clear();

  const hasRankedCandidates = items.length > 0;
  const display = hasRankedCandidates ? items.slice(0, 5) : state.landmarks;
  display.forEach((item, index) => {
    const rank = index + 1;
    const icon = hasRankedCandidates ? window.L.divIcon({
      className: "",
      html: '<span class="candidate-pin ' + (rank === 1 ? "first" : "") + '">' + rank + "</span>",
      iconSize: rank === 1 ? [34, 34] : [28, 28],
      iconAnchor: rank === 1 ? [17, 17] : [14, 14]
    }) : undefined;

    const popup = hasRankedCandidates
      ? "<b>推定候補 #" + rank + " · " + escapeHtml(item.name) + "</b><br>"
        + escapeHtml(item.region) + "<br>視覚類似度: " + item.similarity + " / 100"
        + "<br><small>公開ランドマークの所在地。写真の撮影座標ではありません。</small>"
      : "<b>" + escapeHtml(item.name) + "</b><br>" + escapeHtml(item.region);

    const marker = window.L.marker([item.lat, item.lon], icon ? { icon } : {}).bindPopup(popup);
    marker.addTo(state.markerLayer);
    state.candidateMarkers.set(item.id, marker);
  });

  const summary = $("mapSummary");
  if (hasRankedCandidates) {
    const top = items[0];
    summary.classList.remove("hidden");
    $("mapCandidateTitle").textContent = "第1候補: " + top.name;
    $("mapCandidateDetail").textContent =
      top.region + " · 視覚類似度 " + top.similarity + " / 100（確率ではありません）";
    state.map.setView([top.lat, top.lon], 16);
  } else {
    summary.classList.add("hidden");
    $("mapCandidateTitle").textContent = "—";
    $("mapCandidateDetail").textContent = "—";
    state.map.setView([36.2, 138.0], 5);
  }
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
  state.file = null;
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
  updateMap([]);
  clearProgress();
}

function bindEvents() {
  fileInput.addEventListener("change", () => handleFile(fileInput.files?.[0]));
  $("clearPhoto").addEventListener("click", clearPhoto);
  $("showExifGpsButton").addEventListener("click", toggleExifGps);
  analyzeButton.addEventListener("click", runImageAnalysis);
  orbButton.addEventListener("click", runOrb);
  loadDinoButton.addEventListener("click", loadAiModel);
  compareButton.addEventListener("click", compareLandmarks);

  const dropzone = $("dropzone");
  ["dragenter", "dragover"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragover");
  }));
  ["dragleave", "drop"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragover");
  }));
  dropzone.addEventListener("drop", (event) => handleFile(event.dataTransfer?.files?.[0]));
}

async function init() {
  bindEvents();
  try {
    state.landmarks = await loadLandmarks();
    runtimeStatus.textContent = "端末内処理 · WebGPU / WASM";
    $("analysisState").textContent = "待機中";
    await initMap();
  } catch (error) {
    runtimeStatus.textContent = "一部機能を初期化できません";
    toast(error.message || "初期化に失敗しました。");
  }
}

init();
