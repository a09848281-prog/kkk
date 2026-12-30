const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}
function retryAfterMs(response, fallback, maximum) {
  const value = response?.headers?.get?.("retry-after");
  if (!value) return fallback;
  const seconds = Number(value);
  const dateValue = Date.parse(value) - Date.now();
  const parsed = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : dateValue;
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(maximum, parsed) : fallback;
}
function isTransient(error) {
  if (error?.retryable === true) return true;
  const message = String(error?.message || error || "");
  return error?.name === "TypeError" || error?.name === "NetworkError" || error?.name === "AbortError"
    || /network|fetch|load failed|timed?\s*out|timeout|abort|econn|connection|socket|http 408|http 425|http 429|http 50[0234]|一時的|タイムアウト|通信に失敗|受信.*途切/i.test(message);
}
function abortError() { return new DOMException("通信がキャンセルされました。", "AbortError"); }

/* Guard response-body reads too: fetch() resolves at headers, not end-of-download. */
function guardBody(response, requestController, callerSignal, timeoutMs) {
  if (!response?.body || typeof ReadableStream !== "function" || typeof Response !== "function") return response;
  let reader;
  try { reader = response.body.getReader(); } catch { return response; }
  let cleaned = false;
  const abortFromCaller = () => { try { requestController?.abort(callerSignal?.reason); } catch { /* best effort */ } };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    callerSignal?.removeEventListener?.("abort", abortFromCaller);
  };
  if (callerSignal?.aborted) abortFromCaller();
  else callerSignal?.addEventListener?.("abort", abortFromCaller, { once: true });
  const body = new ReadableStream({
    async pull(target) {
      if (callerSignal?.aborted) {
        cleanup();
        try { requestController?.abort(callerSignal.reason); } catch { /* best effort */ }
        target.error(abortError());
        return;
      }
      let timer = null;
      try {
        const item = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              try { requestController?.abort(); } catch { /* best effort */ }
              reject(new Error("Response body timed out after " + Math.round(timeoutMs / 1000) + " seconds without data."));
            }, timeoutMs);
          })
        ]);
        if (timer !== null) clearTimeout(timer);
        if (item.done) { cleanup(); target.close(); return; }
        target.enqueue(item.value);
      } catch (error) {
        if (timer !== null) clearTimeout(timer);
        cleanup();
        try { requestController?.abort(); } catch { /* best effort */ }
        try { void reader.cancel(error).catch(() => {}); } catch { /* best effort */ }
        target.error(error);
      }
    },
    cancel(reason) {
      cleanup();
      try { requestController?.abort(); } catch { /* best effort */ }
      return reader.cancel(reason);
    }
  });
  try {
    return new Response(body, { status: response.status, statusText: response.statusText, headers: new Headers(response.headers) });
  } catch {
    cleanup();
    try { void reader.cancel().catch(() => {}); } catch { /* best effort */ }
    return response;
  }
}

/** Retries temporary HTTP/network failures and stops stalled downloads. */
export async function fetchWithRetry(input, init = {}, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("このブラウザでは通信APIを利用できません。");
  const attempts = clamp(options.attempts, 1, 5, 3);
  const timeoutMs = clamp(options.timeoutMs, 1000, 180000, 30000);
  const baseDelayMs = clamp(options.baseDelayMs, 0, 10000, 600);
  const maxDelayMs = clamp(options.maxDelayMs, baseDelayMs, 30000, 8000);
  const callerSignal = init.signal;
  const method = String(init.method || (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (callerSignal?.aborted) throw abortError();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timedOut = false, timer = null, response = null;
    const abortFromCaller = () => controller?.abort(callerSignal.reason);
    callerSignal?.addEventListener?.("abort", abortFromCaller, { once: true });
    if (controller) timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    let waitMs = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
    try {
      response = await fetchImpl(input, controller ? { ...init, signal: controller.signal } : init);
      if (response.ok) {
        if (callerSignal?.aborted) throw abortError();
        // Keep 100-300 MB model downloads streamed; never buffer a second copy in memory.
        return method === "GET" ? guardBody(response, controller, callerSignal, timeoutMs) : response;
      }
      if (!RETRYABLE_HTTP_STATUS.has(response.status)) return response;
      lastError = new Error("HTTP " + response.status);
      lastError.status = response.status;
      lastError.retryable = true;
      waitMs = retryAfterMs(response, waitMs, maxDelayMs);
      try { await response.body?.cancel(); } catch { /* best effort */ }
      if (attempt === attempts) {
        const failure = new Error("サーバーが一時的に応答できません（HTTP " + response.status + "）。時間をおいて再試行してください。");
        failure.status = response.status;
        failure.retryable = true;
        throw failure;
      }
    } catch (error) {
      if (callerSignal?.aborted) throw abortError();
      if (error?.retryable && attempt === attempts) throw error;
      lastError = timedOut ? new Error("通信が " + Math.round(timeoutMs / 1000) + " 秒でタイムアウトしました。") : error;
      if (!timedOut && !isTransient(error) && !(response && RETRYABLE_HTTP_STATUS.has(response.status))) throw error;
      if (attempt === attempts) {
        const failure = new Error("ネットワーク通信に " + attempts + " 回失敗しました: " + (lastError?.message || String(lastError || "不明な通信エラー")));
        failure.cause = lastError;
        failure.retryable = true;
        throw failure;
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
      callerSignal?.removeEventListener?.("abort", abortFromCaller);
    }
    try { options.onRetry?.({ attempt, nextAttempt: attempt + 1, attempts, delayMs: waitMs, error: lastError }); } catch { /* best effort */ }
    await sleep(waitMs);
  }
  throw lastError || new Error("ネットワーク通信に失敗しました。");
}

async function consumeWithRetry(input, init, options, consume, label) {
  const attempts = clamp(options?.attempts, 1, 5, 3);
  const baseDelayMs = clamp(options?.baseDelayMs, 0, 10000, 600);
  const maxDelayMs = clamp(options?.maxDelayMs, baseDelayMs, 30000, 8000);
  const callerSignal = init?.signal;
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (callerSignal?.aborted) throw abortError();
    try {
      const response = await fetchWithRetry(input, init, { ...options, attempts: 1 });
      if (!response.ok) {
        const error = new Error("HTTP " + response.status);
        error.status = response.status;
        error.retryable = RETRYABLE_HTTP_STATUS.has(response.status);
        throw error;
      }
      return await consume(response);
    } catch (error) {
      if (callerSignal?.aborted || error?.name === "AbortError") throw error;
      lastError = error;
      const retryable = isTransient(error) || error instanceof SyntaxError;
      if (!retryable || attempt === attempts) {
        if (attempt === attempts && retryable) {
          const failure = new Error(label + "の受信に " + attempts + " 回失敗しました: " + (error?.message || String(error)));
          failure.cause = error;
          failure.retryable = true;
          throw failure;
        }
        throw error;
      }
      const delayMs = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
      try { options?.onRetry?.({ attempt, nextAttempt: attempt + 1, attempts, delayMs, error }); } catch { /* best effort */ }
      await sleep(delayMs);
    }
  }
  throw lastError || new Error(label + "の受信に失敗しました。");
}
export async function fetchJsonWithRetry(input, init = {}, options = {}) {
  return consumeWithRetry(input, init, options, (response) => response.json(), "JSON応答");
}
export async function fetchBlobWithRetry(input, init = {}, options = {}) {
  return consumeWithRetry(input, init, options, (response) => response.blob(), "画像データ");
}
export async function retryOperation(operation, options = {}) {
  if (typeof operation !== "function") throw new TypeError("再試行する処理を関数で指定してください。");
  const attempts = clamp(options.attempts, 1, 4, 3);
  const baseDelayMs = clamp(options.baseDelayMs, 0, 10000, 1000);
  const maxDelayMs = clamp(options.maxDelayMs, baseDelayMs, 30000, 8000);
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { return await operation(attempt); }
    catch (error) {
      lastError = error;
      if (options.signal?.aborted || error?.name === "AbortError") throw error;
      if (!isTransient(error) || attempt === attempts) throw error;
      const delayMs = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
      try { options.onRetry?.({ attempt, nextAttempt: attempt + 1, attempts, delayMs, error }); } catch { /* best effort */ }
      await sleep(delayMs);
    }
  }
  throw lastError || new Error("処理に失敗しました。");
}
