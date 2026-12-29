import { analyzeImageFile, runOrbDetection } from "./wasm-engine.js";
import { loadLandmarks, loadDinoModel, compareAgainstPublicLandmarks } from "./landmark-engine.js";

const $ = (id) => document.getElementById(id);
const state = { file: null, previewUrl: null, analysis: null, landmarks: [], dinoReady: false, map: null, markerLayer: null };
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

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.add("hidden"), 4200);
}

function setBusy(button, busy, busyText) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.label;
}

function setProgress(percent, message) {
  progressWrap.classList.remove("hidden");
  progressBar.style.width = Math.max(0, Math.min(100, percent)) + "%";
  progressText.textContent = message;
}

function clearProgress() {
  progressWrap.classList.add("hidden");
  progressBar.style.width = "0%";
}

function setMetric(id, value) {
  $(id).textContent = value;
}

function handleFile(file) {
  if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) {
    toast("JPEG・PNG・WebP・AVIF画像を選択してください。");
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
  $("fileMeta").textContent = (file.size / (1024 * 1024)).toFixed(2) + " MB · " + (file.type || "画像");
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
  setMetric("exifMetric", "未確認");
  setMetric("gpsMetric", "未確認");
  candidateResults.textContent = "「公開ランドマークと比較」を押すと、登録済みの公開名所と参照画像を照合します。";
  candidateResults.className = "candidate-list empty-state";
  toast("写真を端末内に読み込みました。");
}

async function runImageAnalysis() {
  if (!state.file) return;
  setBusy(analyzeButton, true, "解析中…");
  $("analysisState").textContent = "解析中";
  try {
    state.analysis = await analyzeImageFile(state.file);
    const a = state.analysis;
    setMetric("dimensionMetric", a.width + " × " + a.height);
    setMetric("sizeMetric", (state.file.size / (1024 * 1024)).toFixed(2));
    setMetric("edgeMetric", a.edgeDensity.toFixed(1));
    setMetric("colorMetric", a.colorDiversity.toFixed(1));
    setMetric("exifMetric", a.exifPresent ? "あり" : "なし / 未対応");
    setMetric("gpsMetric", a.gpsPresent ? "あり（座標値は非表示）" : "なし");
    $("analysisState").textContent = "完了";
    toast("ローカル画像解析が完了しました。");
  } catch (error) {
    $("analysisState").textContent = "エラー";
    toast(error.message || "画像解析に失敗しました。");
  } finally {
    setBusy(analyzeButton, false);
  }
}

async function runOrb() {
  if (!state.file) return;
  setBusy(orbButton, true, "WASM読込中…");
  setMetric("opencvStatus", "WASM初期化中");
  try {
    if (!state.analysis) state.analysis = await analyzeImageFile(state.file);
    const result = await runOrbDetection(state.analysis.canvas);
    setMetric("opencvStatus", "準備完了");
    toast("ORB特徴点: " + result.keypoints + "点 / " + result.engine);
  } catch (error) {
    setMetric("opencvStatus", "利用不可");
    toast(error.message || "ORB解析に失敗しました。");
  } finally {
    setBusy(orbButton, false);
  }
}

async function loadAiModel() {
  setBusy(loadDinoButton, true, "モデル読込中…");
  setMetric("dinoStatus", "読込中");
  setProgress(3, "AIランタイムを準備中…");
  try {
    await loadDinoModel((message) => setProgress(12, message));
    state.dinoReady = true;
    setMetric("dinoStatus", "準備完了");
    setProgress(100, "DINOv2-small / WASM 準備完了");
    toast("WASM AIモデルを読み込みました。");
    window.setTimeout(clearProgress, 1800);
  } catch (error) {
    state.dinoReady = false;
    setMetric("dinoStatus", "エラー");
    toast("AIモデルの読込に失敗: " + (error.message || "不明なエラー"));
  } finally {
    setBusy(loadDinoButton, false);
  }
}

function renderCandidates(results) {
  candidateResults.innerHTML = "";
  candidateResults.className = "candidate-list";
  if (!results.length) {
    candidateResults.textContent = "照合できる参照画像がありませんでした。通信状態を確認してください。";
    candidateResults.className = "candidate-list empty-state";
    return;
  }
  results.forEach((item, index) => {
    const row = document.createElement("article");
    row.className = "candidate";
    const image = document.createElement("img");
    image.src = item.imageUrl;
    image.alt = item.name + " の公開参照画像";
    image.loading = "lazy";
    const info = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = (index + 1) + ". " + item.name;
    const detail = document.createElement("small");
    detail.textContent = item.region + " · " + item.imageTitle;
    info.append(title, detail);
    const score = document.createElement("div");
    score.className = "score";
    score.textContent = item.similarity + " / 100";
    row.append(image, info, score);
    candidateResults.append(row);
  });
}

async function compareLandmarks() {
  if (!state.file) return;
  setBusy(compareButton, true, "照合中…");
  setBusy(loadDinoButton, true, "処理中…");
  candidateResults.textContent = "公開参照画像を取得して比較しています…";
  candidateResults.className = "candidate-list empty-state";
  setProgress(5, "処理を開始…");
  try {
    const results = await compareAgainstPublicLandmarks(state.file, state.landmarks, (message) => {
      const match = message.match(/(\d+) \/ (\d+)/);
      const percent = match ? 12 + (Number(match[1]) / Number(match[2])) * 82 : 8;
      setProgress(percent, message);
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
    toast(error.message || "比較に失敗しました。");
  } finally {
    setBusy(compareButton, false);
    setBusy(loadDinoButton, false);
  }
}

async function initMap() {
  if (!window.L) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.onload = resolve;
      script.onerror = () => reject(new Error("地図ライブラリを読み込めません。"));
      document.head.append(script);
    });
  }
  const map = window.L.map("map", { worldCopyJump: true }).setView([23, 10], 2);
  window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  state.map = map;
  state.markerLayer = window.L.layerGroup().addTo(map);
  updateMap(state.landmarks);
}

function updateMap(items) {
  if (!state.map || !state.markerLayer) return;
  state.markerLayer.clearLayers();
  const hasRankedCandidates = items.length > 0;
  const display = hasRankedCandidates ? items.slice(0, 5) : state.landmarks;
  const points = [];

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

    const marker = window.L.marker([item.lat, item.lon], icon ? { icon } : {})
      .bindPopup(popup);
    marker.addTo(state.markerLayer);
    points.push([item.lat, item.lon]);
  });

  const summary = $("mapSummary");
  if (hasRankedCandidates) {
    const top = items[0];
    summary.classList.remove("hidden");
    $("mapCandidateTitle").textContent = "第1候補: " + top.name;
    $("mapCandidateDetail").textContent =
      top.region + " · 視覚類似度 " + top.similarity + " / 100（確率ではありません）";
  } else {
    summary.classList.add("hidden");
    $("mapCandidateTitle").textContent = "—";
    $("mapCandidateDetail").textContent = "—";
  }

  if (points.length && hasRankedCandidates) {
    state.map.fitBounds(points, { padding: [45, 45], maxZoom: 6 });
  } else if (points.length) {
    state.map.setView([23, 10], 2);
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function bindEvents() {
  fileInput.addEventListener("change", () => handleFile(fileInput.files?.[0]));
  $("clearPhoto").addEventListener("click", () => {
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
    ["dimensionMetric","sizeMetric","edgeMetric","colorMetric"].forEach((id) => setMetric(id, "—"));
    setMetric("exifMetric", "未確認");
    setMetric("gpsMetric", "未確認");
    updateMap([]);
  });
  analyzeButton.addEventListener("click", runImageAnalysis);
  orbButton.addEventListener("click", runOrb);
  loadDinoButton.addEventListener("click", loadAiModel);
  compareButton.addEventListener("click", compareLandmarks);

  const dropzone = $("dropzone");
  ["dragenter","dragover"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragover");
  }));
  ["dragleave","drop"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragover");
  }));
  dropzone.addEventListener("drop", (event) => handleFile(event.dataTransfer?.files?.[0]));
}

async function init() {
  bindEvents();
  try {
    state.landmarks = await loadLandmarks();
    runtimeStatus.textContent = "端末内処理 · WASM";
    $("analysisState").textContent = "待機中";
    await initMap();
  } catch (error) {
    runtimeStatus.textContent = "一部機能を初期化できません";
    toast(error.message || "初期化に失敗しました。");
  }
}

init();
