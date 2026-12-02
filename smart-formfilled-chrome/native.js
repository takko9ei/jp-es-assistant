const NATIVE_HOST = "com.jp_es_assistant.codex";

function nativeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function callNative(request, { timeout, onStatus }) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = chrome.runtime.connectNative(NATIVE_HOST);
    } catch (error) {
      reject(nativeError("HOST_DISCONNECTED", error.message));
      return;
    }
    let finished = false;
    const timer = setTimeout(() => {
      finish(new Error("本機 Codex からの応答がタイムアウトしました。"));
    }, timeout);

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
      if (response?.status === "generating") onStatus?.();
      else if (response?.error && request.type !== "ping") {
        finish(nativeError(response.error.code, response.error.message));
      }
      else finish(null, response);
    });
    try {
      port.postMessage(request);
    } catch (error) {
      finish(error);
    }
  });
}
