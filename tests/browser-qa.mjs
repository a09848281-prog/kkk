import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm"
};

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function makeNoisePng(width = 192, height = 192) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let seed = 0x12345678;
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      const value = (seed >>> 24) & 255;
      const p = row + 1 + x * 4;
      raw[p] = value;
      raw[p + 1] = value;
      raw[p + 2] = value;
      raw[p + 3] = 255;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = resolve(root, relative);
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    if (!existsSync(filePath)) {
      response.writeHead(404).end("Not found");
      return;
    }
    const extension = extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    response.end(await readFile(filePath));
  } catch (error) {
    response.writeHead(500).end(error.message || "Server error");
  }
});

await new Promise((resolveListen, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolveListen);
});
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"]
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  await page.addInitScript(() => {
    const mockLandmarkClassifier = async (_image, labels, options) => labels.map((label) => {
      const text = String(label).toLowerCase();
      const isTower = text.includes("tokyo tower") || text.includes("東京タワー")
        || text.includes("日本電波塔");
      const isSkytree = text.includes("tokyo skytree") || text.includes("東京スカイツリー");
      const isEiffel = text.includes("eiffel tower") || text.includes("エッフェル塔");
      return {
        label,
        score: isTower
          ? (options.hypothesis_template.includes("illustration") ? 0.94 : 0.88)
          : isSkytree ? 0.16 : isEiffel ? 0.02 : 0.005
      };
    });
    window.__NOVA_GEO_QA_HOOKS__ = {
      landmarkClassifier: mockLandmarkClassifier,
      siglipClassifier: mockLandmarkClassifier
    };
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("http://127.0.0.1:" + port + "/", { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector("#fileInput", { timeout: 15000 });
  assert.match(await page.locator("#runtimeStatus").innerText(), /WASM CPU/);

  const png = makeNoisePng();
  await page.locator("#fileInput").setInputFiles({
    name: "synthetic-noise.jpg",
    mimeType: "image/jpeg",
    buffer: png
  });
  await page.waitForFunction(() => document.querySelector("#formatMetric")?.textContent.includes("PNG → JPEG"),
    null, { timeout: 30000 });
  const formatStatus = await page.locator("#formatMetric").innerText();
  assert.match(formatStatus, /PNG → JPEG/);
  assert.match(formatStatus, /不一致検出/);

  await page.locator("#analyzeButton").click();
  await page.waitForFunction(() => document.querySelector("#analysisState")?.textContent === "完了", null, { timeout: 45000 });
  const dimensions = await page.locator("#dimensionMetric").innerText();
  assert.match(dimensions, /192\s*×\s*192/);

  await page.locator("#orbButton").click();
  await page.waitForFunction(() => {
    const status = document.querySelector("#opencvStatus")?.textContent || "";
    return /点/.test(status) || /エラー/.test(status);
  }, null, { timeout: 300000 });
  const orbStatus = await page.locator("#opencvStatus").innerText();
  assert.match(orbStatus, /点/, "ORB/OpenCV fallback must return a feature count");

  await page.locator("#loadDinoButton").click();
  await page.waitForFunction(() => {
    const status = document.querySelector("#dinoStatus")?.textContent || "";
    return status === "準備完了" || status === "取得エラー";
  }, null, { timeout: 900000 });
  const aiStatus = await page.locator("#dinoStatus").innerText();
  assert.equal(aiStatus, "準備完了", "GeoCLIP Q4 models should initialize successfully");

  const predictionStartedAt = Date.now();
  await page.locator("#compareButton").click();
  await page.waitForFunction(() => {
    const wrap = document.querySelector("#progressWrap");
    const text = document.querySelector("#progressText")?.textContent || "";
    return wrap && !wrap.classList.contains("hidden") && /位置推定|GeoCLIP|画像を解析/.test(text);
  }, null, { timeout: 10000 });
  await page.waitForFunction(() =>
    document.querySelectorAll("#candidateResults .final-location-card").length === 1,
    null, { timeout: 30000 });
  const predictionElapsedMs = Date.now() - predictionStartedAt;
  const finalCardCount = await page.locator("#candidateResults .final-location-card").count();
  const finalResult = await page.locator("#candidateResults .final-location-card").first().innerText();
  assert.equal(finalCardCount, 1, "the fast path must display exactly one final result");
  assert.match(finalResult, /撮影場所を特定できませんでした/,
    "synthetic noise must not be mislabeled as Tokyo Tower when no corroborating evidence exists");
  assert.ok(predictionElapsedMs <= 25000,
    "the warm-model fast path must return promptly instead of waiting indefinitely");
  assert.match(await page.locator("#landmarkRecognitionStatus").innerText(), /明確なランドマーク一致なし|補助AIを利用できません/);
  assert.equal(await page.locator("#candidateResults .final-location-card").count(), 1);
  assert.equal(await page.locator("#map .candidate-pin").count(), 0,
    "an unresolved result must not create a misleading map marker");
  assert.match(finalResult, /GeoCLIP|地理的な裏付け/);
  assert.deepEqual(pageErrors, [], "browser must not raise uncaught JavaScript errors");
  console.log("Browser integration passed:", {
    dimensions,
    formatStatus,
    orbStatus,
    aiStatus,
    progressStarted: true,
    finalCardCount, finalResult, searchMode: "Japan-only single-result fusion"
  });
} finally {
  await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
