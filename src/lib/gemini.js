// Gemini-powered batch and single-string translation of Minecraft mod localization strings.
// Runs entirely from the browser against the Generative Language REST API,
// which supports CORS with an API key passed via the x-goog-api-key header.

import { ApiKeyError } from "./apiErrors";
import { DEFAULT_MODEL, parseGlossary } from "./settings";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_RETRY_AFTER_MS = 30_000;
const MAX_RETRIES = 3;

// Turn off aggressive safety filtering so game terminology (weapons, explosions,
// death messages, hostile mobs, potions) is never falsely blocked by Google.
const SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "BLOCK_NONE" },
];

export const SYSTEM_PROMPT = `You are an expert game localizer translating Minecraft mod localization strings from English into Ukrainian (uk_ua) for a resource pack.

INPUT: a single JSON object. Each key is a Minecraft translation key — do NOT translate, reorder or alter keys. Each value is the English source string to translate.

OUTPUT: a JSON object with EXACTLY the same keys, where each value is the Ukrainian translation of the corresponding source string. Output ONLY the JSON object — no markdown, no comments, no extra text.

TRANSLATION RULES:
1. Produce natural, fluent, idiomatic Ukrainian as used in modern video games. Match the register of the source: playful flavour text stays playful, UI labels stay short, tooltips stay concise, technical config stays precise.
2. Use the terminology of the OFFICIAL Minecraft Ukrainian translation for vanilla concepts. Examples: Creeper → Кріпер, Enderman → Ендермен, Redstone → Редстоун, Nether → Незер, The End → Край, Overworld → Звичайний світ, Diamond → Алмаз, Netherite → Незерит, Crafting Table → Верстак, Furnace → Піч, Enchanting → Зачарування, Anvil → Ковадло, Mob → Моб, Block → Блок, Item → Предмет, Chunk → Чанк, Spawn → Спавн, Durability → Міцність, Stack → Стос. For mod-specific proper nouns keep the conventional rendering; transliterate names only when that reads naturally in Ukrainian.
3. NEVER translate, delete, reorder or modify any of the following — copy them VERBATIM, only moving them to the grammatically correct position:
   - Format placeholders: %s, %d, %f, %1$s, %2$d, {0}, {1}, {name}, {{value}}, %variable%, <player>, [count].
   - Minecraft formatting codes: a § or & followed by one character (e.g. §a, §l, §r, &6, &l). Keep them exactly and in the same relative order.
   - Escape sequences and line breaks: \\n, \\t, \\", \\\\. Preserve every one of them and their positions.
   - Keybind tokens, resource IDs (namespace:path), URLs, numbers and code identifiers.
4. Preserve leading and trailing spaces exactly. Preserve the source's capitalization intent: an ALL-CAPS label may stay uppercase when natural, Title Case UI text becomes normally-capitalized Ukrainian.
5. If a value contains no translatable words (only symbols, numbers, placeholders or codes), return it unchanged.
6. Use correct Ukrainian typography (« » quotation marks, — em dash, ' apostrophe) only when it does not risk breaking a placeholder or code.

Return the complete JSON object for every key you were given.`;

// Mod markup rules for the active syntax extensions and optional project glossary.
export const systemPromptFor = (syntax, glossary) => {
  let prompt = SYSTEM_PROMPT;
  const hints = syntax?.extensions.map((extension) => `- ${extension.promptHint}`) ?? [];
  if (hints.length) {
    prompt += `\n\nMOD MARKUP (copy verbatim like the placeholders above):\n${hints.join("\n")}`;
  }
  const glossaryEntries = Array.isArray(glossary) ? glossary : parseGlossary(glossary);
  if (glossaryEntries.length) {
    const lines = glossaryEntries.map(({ source, target }) => `- ${source} → ${target}`);
    prompt += `\n\nPROJECT GLOSSARY (always use these exact translations):\n${lines.join("\n")}`;
  }
  return prompt;
};

const cleanModelId = (m) => String(m || DEFAULT_MODEL).replace(/^models\//, "").trim();

const cleanJson = (raw) => {
  const trimmed = String(raw ?? "").trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
};

const isKeyError = (status, rawBody) =>
  status === 401 || (status === 400 && /API key not valid|API key expired|API_KEY_INVALID/i.test(rawBody ?? ""));

export const parseErrorMessage = (status, rawBody) => {
  let apiMessage;
  try {
    const parsed = JSON.parse(rawBody);
    apiMessage = parsed?.error?.message ?? "";
  } catch {
    apiMessage = rawBody?.slice?.(0, 300) ?? "";
  }

  if (isKeyError(status, rawBody)) {
    return "Недійсний ключ Gemini API. Перевірте його в налаштуваннях.";
  }
  if (status === 403) {
    return "Доступ заборонено (403). Перевірте, що ключ дійсний і має доступ до Gemini API.";
  }
  if (status === 429) {
    return "Перевищено ліміт запитів Gemini (429). Зачекайте трохи й спробуйте знову.";
  }
  if (status === 404) {
    return "Обрану модель Gemini не знайдено (404). Виберіть доступну модель у налаштуваннях.";
  }
  return `Помилка Gemini API (${status})${apiMessage ? `: ${apiMessage}` : ""}`;
};

const toGeminiError = (status, rawBody) => {
  const message = parseErrorMessage(status, rawBody);
  const keyRefused = status === 403 || isKeyError(status, rawBody);
  const error = keyRefused ? new ApiKeyError(message) : new Error(message);
  error.status = status;
  return error;
};

const isFatalGeminiError = (error) => error instanceof ApiKeyError || error?.status === 404;

const parseRetryAfterMs = (headerValue, nowMs = Date.now()) => {
  if (typeof headerValue !== "string") return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const ms = Number.parseFloat(trimmed) * 1000;
    return Number.isFinite(ms) ? Math.min(Math.max(0, ms), MAX_RETRY_AFTER_MS) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - nowMs), MAX_RETRY_AFTER_MS);
  }
  return null;
};

const wait = (ms, signal) => {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

const extractJsonObject = (data) => {
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new Error(`Gemini заблокував відповідь (${blockReason}).`);
  }
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    throw new Error("Gemini не повернув варіантів відповіді.");
  }
  const text = candidate.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  if (!text.trim()) {
    const finishReason = candidate.finishReason;
    throw new Error(
      finishReason
        ? `Gemini заблокував відповідь (${finishReason}).`
        : "Gemini повернув порожню відповідь."
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(cleanJson(text));
  } catch (cause) {
    throw new Error("Gemini повернув некоректний JSON.", { cause });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Gemini повернув некоректну структуру JSON.");
  }
  return parsed;
};

const postGemini = async (body, { apiKey, model, signal }) => {
  try {
    return await fetch(`${ENDPOINT}/${encodeURIComponent(cleanModelId(model))}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Не вдалося з'єднатися з Gemini API. Перевірте підключення до мережі.", {
      cause: error,
    });
  }
};

const requestGemini = async (body, { apiKey, model, signal }, attempt = 0) => {
  const response = await postGemini(body, { apiKey, model, signal });

  if ((response.status === 429 || response.status === 503) && attempt < MAX_RETRIES) {
    const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("Retry-After"));
    await wait(retryAfterMs ?? 1000 * 2 ** attempt, signal);
    return requestGemini(body, { apiKey, model, signal }, attempt + 1);
  }

  if (!response.ok) {
    const rawBody = await response.text();
    throw toGeminiError(response.status, rawBody);
  }

  return response.json();
};

// Retrieve the list of models actually available on the user's Google account
export const fetchAvailableGeminiModels = async (rawKey) => {
  const apiKey = rawKey?.trim();
  if (!apiKey) return [];
  try {
    // The API returns only 50 models per page unless asked for more.
    const response = await fetch(`${ENDPOINT}?pageSize=1000`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!response.ok) return [];
    const data = await response.json();
    const list = data?.models || [];
    return list
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => {
        const id = m.name.replace(/^models\//, "");
        return {
          id,
          label: `${m.displayName || id}`,
        };
      });
  } catch {
    return [];
  }
};

// Test connection with a minimal request to verify key & model
export const testGeminiConnection = async (rawKey, rawModel) => {
  const apiKey = rawKey?.trim();
  if (!apiKey) throw new Error("Введіть ключ Gemini API.");

  const body = {
    contents: [{ role: "user", parts: [{ text: "Ping" }] }],
    safetySettings: SAFETY_SETTINGS,
  };

  const response = await postGemini(body, { apiKey, model: rawModel });

  if (!response.ok) {
    const rawBody = await response.text();
    throw toGeminiError(response.status, rawBody);
  }

  return true;
};

// Translate a single string using Gemini
export const translateSingleGemini = async (
  text,
  settings = {},
  { signal, syntax, glossary } = {}
) => {
  const apiKey = settings?.apiKey?.trim();
  if (!apiKey) throw new Error("Не вказано ключ Gemini API.");
  const model = cleanModelId(settings?.model);

  const source = { test_key: String(text ?? "") };
  const body = {
    system_instruction: { parts: [{ text: systemPromptFor(syntax, glossary ?? settings?.glossary) }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify(source) }] }],
    safetySettings: SAFETY_SETTINGS,
    generationConfig: {
      temperature: 0.2,
      topP: 0.95,
      responseMimeType: "application/json",
    },
  };

  const data = await requestGemini(body, { apiKey, model, signal });
  const parsed = extractJsonObject(data);
  return typeof parsed.test_key === "string" ? parsed.test_key : "";
};

// Translate one batch of entries. `entries` is [{ key, original }, ...].
const translateBatch = async (entries, { apiKey, model, signal, syntax, glossary }) => {
  const source = {};
  for (const entry of entries) source[entry.key] = String(entry.original ?? "");

  const body = {
    system_instruction: { parts: [{ text: systemPromptFor(syntax, glossary) }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify(source) }] }],
    safetySettings: SAFETY_SETTINGS,
    generationConfig: {
      temperature: 0.3,
      topP: 0.95,
      responseMimeType: "application/json",
    },
  };

  const data = await requestGemini(body, { apiKey, model, signal });
  const parsed = extractJsonObject(data);

  const result = {};
  for (const entry of entries) {
    const value = parsed[entry.key];
    if (typeof value === "string") result[entry.key] = value;
  }
  return result;
};

// Translate every entry with Gemini
export const translateAll = async (
  entries,
  settings,
  { onBatch, signal, syntax, glossary, batchSize = 35, concurrency = 2 } = {}
) => {
  const apiKey = settings?.apiKey?.trim();
  if (!apiKey) throw new Error("Не вказано ключ Gemini API.");
  const model = cleanModelId(settings?.model);
  const resolvedGlossary = glossary ?? settings?.glossary;

  const batches = [];
  for (let i = 0; i < entries.length; i += batchSize) {
    batches.push(entries.slice(i, i + batchSize));
  }

  const batchController = new AbortController();
  const onCallerAbort = () => batchController.abort();
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  signal?.addEventListener("abort", onCallerAbort, { once: true });

  let cursor = 0;
  let firstError = null;
  let fatalError = null;
  let succeeded = 0;
  let failed = 0;

  const worker = async () => {
    while (cursor < batches.length && !fatalError) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const batch = batches[cursor++];
      try {
        const result = await translateBatch(batch, {
          apiKey,
          model,
          signal: batchController.signal,
          syntax,
          glossary: resolvedGlossary,
        });
        const count = Object.keys(result).length;
        succeeded += count;
        const missing = batch.length - count;
        if (missing > 0) failed += missing;
        onBatch?.(result, batch, null);
      } catch (error) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (fatalError) return;
        if (!firstError) firstError = error;
        failed += batch.length;
        onBatch?.({}, batch, error);
        if (isFatalGeminiError(error)) {
          fatalError = error;
          batchController.abort();
          return;
        }
      }
    }
  };

  try {
    const workerCount = Math.min(concurrency, batches.length) || 0;
    await Promise.all(Array.from({ length: workerCount }, worker));
  } finally {
    signal?.removeEventListener("abort", onCallerAbort);
  }

  if (fatalError) throw fatalError;
  if (succeeded === 0 && firstError) throw firstError;

  return { succeeded, failed, hadErrors: Boolean(firstError) || failed > 0 };
};
