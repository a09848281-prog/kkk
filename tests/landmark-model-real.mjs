import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm"
};

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
    const relative = pathname === "/" ? "tests/fixtures/model-host.html" : pathname.replace(/^\/+/, "");
    const filePath = resolve(root, relative);
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    if (!existsSync(filePath)) {
      response.writeHead(404).end("Not found");
      return;
    }
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(filePath).toLowerCase()] || "application/octet-stream",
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

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"]
});

try {
  const page = await browser.newPage({
    viewport: { width: 960, height: 1080 },
    deviceScaleFactor: 1
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push("console: " + message.text());
  });

  const port = server.address().port;
  await page.goto("http://127.0.0.1:" + port + "/tests/fixtures/model-host.html", {
    waitUntil: "domcontentloaded",
    timeout: 45000
  });

  const result = await page.evaluate(async () => {
    const [{ recognizePublicLandmarks }, landmarksResponse, image] = await Promise.all([
      import("/src/landmark-recognition.js?v=0.16.0"),
      fetch("/data/landmarks.json").then((response) => {
        if (!response.ok) throw new Error("landmark catalog HTTP " + response.status);
        return response.json();
      }),
      new Promise((resolve, reject) => {
        const photo = new Image();
        photo.onload = () => resolve(photo);
        photo.onerror = () => reject(new Error("Tokyo Tower SVG fixture failed to decode."));
        photo.src = "/tests/fixtures/tokyo-tower-illustration.svg";
      })
    ]);

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot create a canvas for the real-model benchmark.");
    context.drawImage(image, 0, 0);

    const progress = [];
    const report = await recognizePublicLandmarks(
      canvas,
      landmarksResponse,
      (event) => {
        if (event?.message) {
          progress.push(String(event.message));
          if (progress.length > 30) progress.shift();
        }
      },
      { inferenceTimeoutMs: 180000 }
    );

    return {
      status: report.status,
      modelId: report.modelId,
      modelDtype: report.modelDtype,
      estimatedModelWeightsMB: report.estimatedModelWeightsMB,
      bestJapanLandmark: report.bestJapanLandmark,
      topJapanLandmarks: (report.topJapanLandmarks || []).slice(0, 5).map((item) => ({
        id: item.id,
        name: item.name,
        score: item.score,
        photographScore: item.photographScore,
        illustrationScore: item.illustrationScore,
        winningStyle: item.winningStyle,
        crossPromptAgreement: item.crossPromptAgreement,
        winsOverall: item.winsOverall
      })),
      topOutsideOrGeneric: (report.topOutsideOrGeneric || []).slice(0, 3).map((item) => ({
        id: item.id, name: item.name, score: item.score
      })),
      progress
    };
  }, { timeout: 1200000 });

  console.log("Real CLIP illustration benchmark:", JSON.stringify(result, null, 2));
  assert.equal(result.status, "complete", "CLIP must return Japanese landmark candidates.");
  assert.ok(result.topJapanLandmarks.length > 0, "CLIP did not return Japanese landmarks.");
  assert.equal(
    result.topJapanLandmarks[0].id,
    "tokyo-tower",
    "Unlabeled Tokyo Tower illustration should rank Tokyo Tower first among Japanese landmarks."
  );
  assert.deepEqual(pageErrors, [], "browser must not raise uncaught JavaScript errors");
  console.log("Real CLIP model smoke test passed: unlabeled Tokyo Tower illustration => Tokyo Tower.");
} finally {
  await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
