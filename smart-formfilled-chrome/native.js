const NATIVE_HOST = "com.jp_es_assistant.codex";

function nativeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function callNative(request, { timeout, onStatus, onBatch }) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = chrome.runtime.connectNative(NATIVE_HOST);
    } catch (error) {
      reject(nativeError("HOST_DISCONNECTED", error.message));
      return;
    }
    let finished = false;
    let timer;
    function resetTimeout() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        finish(new Error("本機 Codex からの応答がタイムアウトしました。"));
      }, timeout);
    }
    resetTimeout();

    function finish(error, response) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      port.disconnect();
      if (error) reject(error);
      else resolve(response);
    }

    port.onDisconnect.addListener(() => {
      const message = chrome.runtime.lastError?.message;
      finish(nativeError("HOST_DISCONNECTED", message || "Native Messaging Host との接続が切れました。"));
    });
    port.onMessage.addListener(response => {
      if (finished) return;
      if (response?.status === "generating") {
        resetTimeout();
        onStatus?.(response);
      } else if (response?.status === "batch") {
        resetTimeout();
        onBatch?.(response);
      } else if (response?.error && request.type !== "ping") {
        finish(nativeError(response.error.code, response.error.message));
      } else finish(null, response);
    });
    try {
      port.postMessage(request);
    } catch (error) {
      finish(error);
    }
  });
}
