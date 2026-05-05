const MIN_TEXT_LENGTH = 20;
const BUTTON_OFFSET = 12;
const POPUP_CLOSE_MS = 160;
const LIVE_WRITING_STEP_MS = 28;

let actionButton = null;
let activeSelection = null;
let selectionTimer = null;

let popupBackdrop = null;
let popupCard = null;
let popupResult = null;
let popupStatus = null;
let popupStatusDot = null;
let popupCloseTimer = null;
let liveWritingTimer = null;
let liveWritingToken = 0;
let popupClosing = false;
let popupVisible = false;
let escapeListenerAttached = false;
let lastFocusedElement = null;
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

document.addEventListener("mouseup", scheduleSelectionCheck, { passive: true });
document.addEventListener("keyup", scheduleSelectionCheck);
document.addEventListener("mousedown", handlePointerStart, true);
document.addEventListener("scroll", clearButton, { capture: true, passive: true });
window.addEventListener("resize", clearButton);

function scheduleSelectionCheck() {
  window.clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(updateSelectionUI, 40);
}

function handlePointerStart(event) {
  const target = event.target instanceof Element ? event.target : null;
  const clickedButton = target?.closest(".humanizer-ai-button");
  const clickedPopup = target?.closest(".humanizer-ai-popup");

  if (!clickedButton && !clickedPopup) {
    clearButton();
  }
}

function updateSelectionUI() {
  clearButton();

  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    activeSelection = null;
    return;
  }

  const text = selection.toString().trim();
  if (text.length < MIN_TEXT_LENGTH) {
    activeSelection = null;
    return;
  }

  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  if (!isValidRect(rect)) {
    activeSelection = null;
    return;
  }

  activeSelection = {
    text,
    range: range.cloneRange()
  };

  renderButton(rect);
}

function renderButton(rect) {
  actionButton = document.createElement("button");
  actionButton.type = "button";
  actionButton.className = "humanizer-ai-button";
  actionButton.textContent = "🤖 Humanizer AI";

  const buttonTop = rect.bottom + window.scrollY + BUTTON_OFFSET;
  const buttonLeft = clamp(
    rect.left + window.scrollX,
    12,
    window.scrollX + window.innerWidth - 280
  );

  actionButton.style.top = `${buttonTop}px`;
  actionButton.style.left = `${buttonLeft}px`;
  actionButton.addEventListener("click", handleSimplifyClick);
  document.body.appendChild(actionButton);

  window.requestAnimationFrame(() => {
    actionButton?.classList.add("is-visible");
  });
}

async function handleSimplifyClick() {
  if (!activeSelection) {
    clearButton();
    return;
  }

  const selectedText = activeSelection.text;
  const selection = window.getSelection();
  selection?.removeAllRanges();
  activeSelection = null;
  clearButton();

  openResultPopup("loading", "Готовлю объяснение...");

  try {
    const response = await requestSimplification(selectedText);
    if (!response?.ok) {
      throw new Error(response?.error || "Не удалось получить ответ от background.");
    }

    openResultPopup("result", response.result);
  } catch (error) {
    console.error("Humanizer AI content error:", error);
    openResultPopup("error", error?.message || "Не удалось упростить текст.");
  }
}

async function requestSimplification(text) {
  if (!chrome?.runtime?.id) {
    throw new Error("Extension была обновлена. Обновите страницу и попробуйте снова.");
  }

  try {
    return await chrome.runtime.sendMessage({
      type: "SIMPLIFY_TEXT",
      text
    });
  } catch (error) {
    const message = String(error?.message || "");
    if (message.includes("Extension context invalidated")) {
      throw new Error("Extension была обновлена. Обновите текущую вкладку (Ctrl+R) и повторите.");
    }

    throw error;
  }
}

function openResultPopup(mode, payloadText) {
  ensurePopupElements();
  reopenPopupIfClosing();

  popupResult.classList.remove("is-loading", "is-error");
  popupStatusDot.classList.remove("is-loading", "is-error", "is-success");
  popupCard.dataset.mode = mode;
  stopLiveWriting();

  if (mode === "loading") {
    popupResult.textContent = payloadText;
    popupStatus.textContent = "Статус: отправляю запрос к AI";
    popupResult.classList.add("is-loading");
    popupStatusDot.classList.add("is-loading");
  } else if (mode === "error") {
    popupResult.textContent = payloadText;
    popupStatus.textContent = "Статус: ошибка";
    popupResult.classList.add("is-error");
    popupStatusDot.classList.add("is-error");
  } else {
    popupStatus.textContent = "Статус: печатаю ответ";
    popupStatusDot.classList.add("is-loading");
    startLiveWriting(payloadText, () => {
      popupStatus.textContent = "Статус: готово";
      popupStatusDot.classList.remove("is-loading");
      popupStatusDot.classList.add("is-success");
    });
  }

  if (!popupBackdrop.isConnected) {
    lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.appendChild(popupBackdrop);
  }

  lockPageScroll();
  attachEscapeListener();

  if (!popupVisible) {
    window.requestAnimationFrame(() => {
      popupBackdrop?.classList.add("is-visible");
      popupCard?.classList.add("is-visible");
      popupCard?.focus({ preventScroll: true });
      popupVisible = true;
    });
  }
}

function ensurePopupElements() {
  if (popupBackdrop) {
    return;
  }

  popupBackdrop = document.createElement("div");
  popupBackdrop.className = "humanizer-ai-popup-backdrop";

  popupCard = document.createElement("div");
  popupCard.className = "humanizer-ai-popup";
  popupCard.tabIndex = -1;
  popupCard.setAttribute("role", "dialog");
  popupCard.setAttribute("aria-modal", "true");
  popupCard.setAttribute("aria-label", "Humanizer AI");
  popupCard.dataset.mode = "loading";

  const header = document.createElement("div");
  header.className = "humanizer-ai-popup-header";

  const titleBlock = document.createElement("div");
  titleBlock.className = "humanizer-ai-title-block";

  const title = document.createElement("h3");
  title.className = "humanizer-ai-popup-title";
  title.textContent = "Humanizer AI";

  const subtitle = document.createElement("p");
  subtitle.className = "humanizer-ai-popup-subtitle";
  subtitle.textContent = "Понятное объяснение сложного текста";

  titleBlock.appendChild(title);
  titleBlock.appendChild(subtitle);

  const hint = document.createElement("p");
  hint.className = "humanizer-ai-popup-hint";
  hint.textContent = "Esc или клик вне окна";

  header.appendChild(titleBlock);
  header.appendChild(hint);

  const statusRow = document.createElement("div");
  statusRow.className = "humanizer-ai-popup-status-row";

  popupStatusDot = document.createElement("span");
  popupStatusDot.className = "humanizer-ai-status-dot";

  popupStatus = document.createElement("p");
  popupStatus.className = "humanizer-ai-popup-status";
  popupStatus.textContent = "Статус: готово";

  statusRow.appendChild(popupStatusDot);
  statusRow.appendChild(popupStatus);

  const resultLabel = document.createElement("p");
  resultLabel.className = "humanizer-ai-popup-label";
  resultLabel.textContent = "Упрощенный текст";

  popupResult = document.createElement("div");
  popupResult.className = "humanizer-ai-popup-result";
  popupResult.setAttribute("aria-live", "polite");

  const body = document.createElement("div");
  body.className = "humanizer-ai-popup-body";
  body.appendChild(statusRow);
  body.appendChild(resultLabel);
  body.appendChild(popupResult);

  popupCard.appendChild(header);
  popupCard.appendChild(body);
  popupBackdrop.appendChild(popupCard);

  popupBackdrop.addEventListener("click", (event) => {
    if (event.target === popupBackdrop) {
      closeResultPopup();
    }
  });
}

function closeResultPopup() {
  if (!popupBackdrop || popupClosing || !popupVisible) {
    return;
  }

  stopLiveWriting();
  popupClosing = true;
  popupVisible = false;
  popupBackdrop.classList.remove("is-visible");
  popupCard.classList.remove("is-visible");
  popupBackdrop.classList.add("is-closing");
  popupCard.classList.add("is-closing");

  window.clearTimeout(popupCloseTimer);
  popupCloseTimer = window.setTimeout(() => {
    if (popupBackdrop?.isConnected) {
      popupBackdrop.remove();
    }

    popupBackdrop.classList.remove("is-closing");
    popupCard.classList.remove("is-closing");
    popupClosing = false;
    detachEscapeListener();
    unlockPageScroll();
    restoreFocus();
  }, POPUP_CLOSE_MS);
}

function reopenPopupIfClosing() {
  if (!popupClosing) {
    return;
  }

  window.clearTimeout(popupCloseTimer);
  popupBackdrop.classList.remove("is-closing");
  popupCard.classList.remove("is-closing");
  popupClosing = false;
}

function clearButton() {
  if (!actionButton) {
    return;
  }

  actionButton.remove();
  actionButton = null;
}

function attachEscapeListener() {
  if (escapeListenerAttached) {
    return;
  }

  document.addEventListener("keydown", onKeydown, true);
  escapeListenerAttached = true;
}

function detachEscapeListener() {
  if (!escapeListenerAttached) {
    return;
  }

  document.removeEventListener("keydown", onKeydown, true);
  escapeListenerAttached = false;
}

function onKeydown(event) {
  if (event.key === "Escape") {
    closeResultPopup();
  }
}

function lockPageScroll() {
  document.documentElement.classList.add("humanizer-ai-scroll-lock");
}

function unlockPageScroll() {
  document.documentElement.classList.remove("humanizer-ai-scroll-lock");
}

function restoreFocus() {
  if (lastFocusedElement && typeof lastFocusedElement.focus === "function") {
    lastFocusedElement.focus({ preventScroll: true });
  }

  lastFocusedElement = null;
}

function isValidRect(rect) {
  return rect && rect.width > 0 && rect.height > 0;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function startLiveWriting(fullText, onDone) {
  stopLiveWriting();

  if (!fullText) {
    popupResult.textContent = "";
    onDone?.();
    return;
  }

  if (prefersReducedMotion || fullText.length < 70) {
    popupResult.textContent = fullText;
    onDone?.();
    return;
  }

  const chunks = fullText.match(/\S+\s*/g) || [fullText];
  let index = 0;
  let rendered = "";
  const currentToken = ++liveWritingToken;

  popupResult.textContent = "";
  popupResult.classList.add("is-live-writing");

  const step = () => {
    if (currentToken !== liveWritingToken) {
      return;
    }

    const chunkCount = chunks.length > 120 ? 3 : 2;
    for (let i = 0; i < chunkCount && index < chunks.length; i += 1) {
      rendered += chunks[index];
      index += 1;
    }

    popupResult.textContent = rendered;

    if (index >= chunks.length) {
      popupResult.classList.remove("is-live-writing");
      liveWritingTimer = null;
      onDone?.();
      return;
    }

    liveWritingTimer = window.setTimeout(step, LIVE_WRITING_STEP_MS);
  };

  step();
}

function stopLiveWriting() {
  if (liveWritingTimer) {
    window.clearTimeout(liveWritingTimer);
    liveWritingTimer = null;
  }

  liveWritingToken += 1;
  popupResult?.classList.remove("is-live-writing");
}
