const BACKEND_URL = "http://localhost:3000/simplify";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "SIMPLIFY_TEXT") {
    return false;
  }

  void simplifyText(message.text)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((error) => {
      console.error("Humanizer AI background error:", error);
      sendResponse({
        ok: false,
        error: error.message || "Не удалось упростить текст."
      });
    });

  return true;
});

async function simplifyText(text) {
  const response = await fetch(BACKEND_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ text })
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.error || "Backend вернул ошибку.");
  }

  if (!payload.result || typeof payload.result !== "string") {
    throw new Error("Backend не вернул текст результата.");
  }

  return payload.result;
}
