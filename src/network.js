const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function retryAfterMs(response, fallbackMs, maximumMs) {
  const value = response?.headers?.get?.("retry-after");
  if (!value) return fallbackMs;
  const seconds = Number(value), dateValue = Date.parse(value) - Date.now();
  const parsed = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : dateValue;
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(maximumMs, parsed) : fallbackMs;
}
function isTransientNetworkError(error) {
  return error?.name === "TypeError" || error?.name === "NetworkError" || error?.name === "AbortError"
    || /network|fetch|load failed|timed? ?out|abort/i.test(String(error?.message || error || ""));
}
/** Retries temporary HTTP/network failures with bounded exponential backoff. */
export async function fetchWithRetry(input, init = {}, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("このブラウザでは通信APIを利用できません。");
  const attempts = Math.max(1, Math.min(5, Number(options.attempts) || 3));
  const timeoutMs = Math.max(1000, Math.min(180000, Number(options.timeoutMs) || 30000));
  const baseDelayMs = Math.max(0, Math.min(10000, Number(options.baseDelayMs ?? 600)));
  const maxDelayMs = Math.max(baseDelayMs, Math.min(30000, Number(options.maxDelayMs) || 8000));
  const callerSignal = init.signal;
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (callerSignal?.aborted) throw new DOMException("通信がキャンセルされました。", "AbortError");
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timedOut = false, timer = null, response = null;
    const abortFromCaller = () => controller?.abort(callerSignal.reason);
    callerSignal?.addEventListener?.("abort", abortFromCaller, { once: true });
    if (controller) timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    let waitMs = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
    try {
      response = await fetchImpl(input, controller ? { ...init, signal: controller.signal } : init);
      if (response.ok || !RETRYABLE_HTTP_STATUS.has(response.status)) return response;
      lastError = new Error("HTTP " + response.status);
      waitMs = retryAfterMs(response, waitMs, maxDelayMs);
      try { await response.body?.cancel(); } catch { /* best effort */ }
      if (attempt === attempts) {
        throw new Error("サーバーが一時的に応答できません（HTTP " + response.status + "）。時間をおいて再試行してください。");
      }
    } catch (error) {
      if (callerSignal?.aborted) throw new DOMException("通信がキャンセルされました。", "AbortError");
      if (response && RETRYABLE_HTTP_STATUS.has(response.status) && attempt === attempts) throw error;
      lastError = timedOut ? new Error("通信が " + Math.round(timeoutMs / 1000) + " 秒でタイムアウトしました。") : error;
      if (!timedOut && !isTransientNetworkError(error)
        && !(response && RETRYABLE_HTTP_STATUS.has(response.status))) throw error;
      if (attempt === attempts) {
        const failure = new Error("ネットワーク通信に " + attempts + " 回失敗しました: "
          + (lastError?.message || String(lastError || "不明な通信エラー")));
        failure.cause = lastError;
        throw failure;
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
      callerSignal?.removeEventListener?.("abort", abortFromCaller);
    }
    try { options.onRetry?.({ attempt, nextAttempt: attempt + 1, attempts, delayMs: waitMs, error: lastError }); }
    catch { /* callbacks must not break retries */ }
    await sleep(waitMs);
  }
  throw lastError || new Error("ネットワーク通信に失敗しました。");
}
export async function fetchJsonWithRetry(input, init = {}, options = {}) {
  const response = await fetchWithRetry(input, init, options);
  if (!response.ok) throw new Error("HTTP " + response.status);
  try { return await response.json(); }
  catch (error) { throw new Error("JSON応答を読み取れませんでした: " + (error?.message || String(error))); }
}
