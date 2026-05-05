require("dotenv").config();

const dns = require("node:dns");
const express = require("express");
const cors = require("cors");

dns.setDefaultResultOrder("ipv4first");

const app = express();
const PORT = process.env.PORT || 3000;
const GROQ_BASE_URL = (process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.1-8b-instant";
const MIN_INPUT_CHARS = Number(process.env.MIN_INPUT_CHARS || 20);
const MIN_INPUT_WORDS = Number(process.env.MIN_INPUT_WORDS || 4);
const MIN_OUTPUT_CHARS = Number(process.env.MIN_OUTPUT_CHARS || 140);

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/simplify", async (req, res) => {
  try {
    if (!GROQ_API_KEY) {
      return res.status(500).json({
        error: "Не задан GROQ_API_KEY в .env."
      });
    }

    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) {
      return res.status(400).json({
        error: "Поле text обязательно."
      });
    }

    if (text.length < MIN_INPUT_CHARS || countWords(text) < MIN_INPUT_WORDS) {
      return res.status(400).json({
        error: `Текст слишком короткий. Минимум ${MIN_INPUT_CHARS} символов и ${MIN_INPUT_WORDS} слова.`
      });
    }

    const result = await simplifyText(text);
    return res.json({ result });
  } catch (error) {
    console.error("Simplify error:", error);
    return res.status(500).json({
      error: error.message || "Внутренняя ошибка сервера."
    });
  }
});

app.listen(PORT, () => {
  console.log(`Humanizer AI backend listening on http://localhost:${PORT}`);
});

async function simplifyText(text) {
  const initialResult = await requestSimplifiedText({
    text,
    mode: "normal"
  });

  if (!isOutputTooShort(initialResult, text)) {
    return initialResult;
  }

  const expandedResult = await requestSimplifiedText({
    text,
    mode: "expand",
    previousResult: initialResult
  });

  return expandedResult || initialResult;
}

async function requestSimplifiedText({ text, mode, previousResult = "" }) {
  let response;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);

  try {
    response = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        temperature: mode === "expand" ? 0.45 : 0.35,
        messages: buildMessages(text, mode, previousResult)
      }),
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Таймаут запроса к Groq API (20s). Проверьте интернет/фаервол.");
    }

    if (error?.cause?.code === "ETIMEDOUT") {
      throw new Error("Сеть не может подключиться к api.groq.com (ETIMEDOUT). Проверьте DNS/VPN/фаервол.");
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const apiMessage = payload?.error?.message || "AI API вернул ошибку.";
    throw new Error(apiMessage);
  }

  const result = payload?.choices?.[0]?.message?.content?.trim();
  if (!result) {
    throw new Error("AI API не вернул результат.");
  }

  return result;
}

function buildMessages(text, mode, previousResult) {
  const systemMessage = {
    role: "system",
    content:
      "Ты упрощаешь сложный текст и объясняешь его максимально понятно, без искажения смысла. Пиши по-русски, короткими ясными предложениями."
  };

  if (mode === "expand") {
    return [
      systemMessage,
      {
        role: "user",
        content:
          `Ты ответил слишком кратко. Сделай объяснение заметно подробнее (минимум 3-5 предложений, не меньше ${MIN_OUTPUT_CHARS} символов), ` +
          "но простым языком для 14-летнего подростка.\n\n" +
          `Исходный текст:\n${text}\n\n` +
          `Текущий короткий ответ:\n${previousResult}`
      }
    ];
  }

  return [
    systemMessage,
    {
      role: "user",
      content:
        `Перепиши этот текст максимально просто, как будто объясняешь 14-летнему подростку. ` +
        `Сделай ответ не менее 3 предложений и не менее ${MIN_OUTPUT_CHARS} символов:\n\n${text}`
    }
  ];
}

function isOutputTooShort(result, sourceText) {
  const dynamicMin = Math.max(MIN_OUTPUT_CHARS, Math.floor(sourceText.length * 0.35));
  return result.trim().length < dynamicMin;
}

function countWords(text) {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}
