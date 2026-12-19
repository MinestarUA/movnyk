// DeepL Translate API integration for Minecraft mod localization.
// Supports both DeepL Free (keys ending in :fx) and DeepL Pro.
// Protects Minecraft formatting codes (§a, &c, \n, %s, {0}) using XML tags
// so DeepL does not touch, strip, or corrupt them.
// Communicates directly with DeepL API (requires CORS Unblock extension in browser).

import { ApiKeyError } from "./apiErrors";
import { parseGlossary } from "./settings";
import { CORE_SYNTAX, tokenizeString } from "./tokens";

export const CORS_EXTENSION_URL =
  "https://chromewebstore.google.com/detail/cors-unblock/lfhmikememgdcahcdlaciloancbhjino";

const MAX_BATCH_BYTES = 100 * 1024;
const MAX_RETRY_AFTER_MS = 30_000;
const MAX_RETRIES = 3;
const CORS_ERROR_MESSAGE =
  "Браузер заблокував прямий запит до DeepL (CORS). Будь ласка, увімкніть розширення CORS Unblock для цього сайту.";

const textEncoder = new TextEncoder();

export const getDeepLEndpoint = (apiKey) => {
  const key = apiKey?.trim() || "";
  if (key.endsWith(":fx")) {
    return "https://api-free.deepl.com/v2/translate";
  }
  return "https://api.deepl.com/v2/translate";
};

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

// DeepL parses the input as XML, so bare "&" (e.g. "&o") or "<" would be rejected as malformed.
const escapeXml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Protect formatting codes and placeholders by replacing them with empty XML tags,
// e.g. "Level §a%d / %d" -> 'Level <x id="0"/><x id="1"/> / <x id="2"/>'.
// Empty tags matter: DeepL treats a wrapping tag as markup around words and may
// stretch it over the translated word next to it, which would then be lost.
export const shieldTokens = (text, syntax = CORE_SYNTAX) => {
  const tokens = tokenizeString(text, syntax);
  const tokenMap = [];
  let shielded = "";

  for (const part of tokens) {
    if (part.type === "text") {
      shielded += escapeXml(part.value);
    } else {
      const id = tokenMap.length;
      tokenMap.push(part.value);
      shielded += `<x id="${id}"/>`;
    }
  }

  return { shielded, tokenMap };
};

const decodeXmlEntities = (text) =>
  text.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) => XML_ENTITIES[entity]);

// Restore shielded tokens from translated XML and decode the entities DeepL returns.
// A single pass keeps restored token values (e.g. a literal "&amp;") from being decoded twice.
// DeepL may still return a placeholder as an open/close pair wrapping a translated
// word; that word is kept after the token instead of being dropped.
export const unshieldTokens = (text, tokenMap) => {
  return text.replace(
    /<x id="(\d+)"\s*(?:\/>|>(.*?)<\/x>)|&(amp|lt|gt|quot|apos);/gs,
    (match, idStr, wrappedText, entity) => {
      if (entity) return XML_ENTITIES[entity];
      const token = tokenMap?.[parseInt(idStr, 10)];
      if (token === undefined) return match;
      return token + decodeXmlEntities(wrappedText ?? "");
    }
  );
};

const parseDeepLError = (status, text) => {
  if (status === 403) {
    return "Недійсний ключ DeepL або доступ заборонено (403). Перевірте ключ у налаштуваннях.";
  }
  if (status === 456) {
    return "Перевищено квоту символів DeepL (456 Quota Exceeded).";
  }
  if (status === 429) {
    return "Забагато запитів до DeepL (429). Зачекайте трохи.";
  }
  return `Помилка DeepL API (${status})${text ? `: ${text}` : ""}`;
};

const toDeepLError = (status, rawBody) => {
  const message = parseDeepLError(status, rawBody);
  const error = status === 403 ? new ApiKeyError(message) : new Error(message);
  error.status = status;
  return error;
};

const isFatalDeepLError = (error) => error instanceof ApiKeyError || error?.status === 456;

const isRetryableDeepLStatus = (status) => status === 429 || status >= 500;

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

const buildDeepLContext = (glossary) => {
  const entries = Array.isArray(glossary) ? glossary : parseGlossary(glossary);
  if (!entries.length) return undefined;
  const lines = entries.map(({ source, target }) => `${source} = ${target}`);
  return `Use these exact Ukrainian translations for game terms:\n${lines.join("\n")}`;
};

const postDeepL = async (url, apiKey, payload, signal, attempt = 0) => {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error.name === "TypeError") {
      throw new Error(CORS_ERROR_MESSAGE, { cause: error });
    }
    throw error;
  }

  if (isRetryableDeepLStatus(response.status) && attempt < MAX_RETRIES) {
    const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("Retry-After"));
    await wait(retryAfterMs ?? 1000 * 2 ** attempt, signal);
    return postDeepL(url, apiKey, payload, signal, attempt + 1);
  }

  if (!response.ok) {
    const errText = await response.text();
    throw toDeepLError(response.status, errText);
  }

  return response.json();
};

const byteLength = (text) => textEncoder.encode(text).byteLength;

const buildDeepLBatches = (entries, { syntax, batchSize, context }) => {
  const basePayload = {
    text: [],
    source_lang: "EN",
    target_lang: "UK",
    tag_handling: "xml",
  };
  if (context) basePayload.context = context;
  const baseBytes = byteLength(JSON.stringify(basePayload));

  const batches = [];
  let currentEntries = [];
  let currentShielded = [];
  let currentBytes = baseBytes;

  for (const entry of entries) {
    const shieldedItem = shieldTokens(String(entry.original ?? ""), syntax);
    const serializedBytes = byteLength(JSON.stringify(shieldedItem.shielded));
    const entryBytes = serializedBytes + (currentEntries.length > 0 ? 1 : 0);

    if (
      currentEntries.length > 0 &&
      (currentEntries.length >= batchSize || currentBytes + entryBytes > MAX_BATCH_BYTES)
    ) {
      batches.push({ entries: currentEntries, shieldedList: currentShielded });
      currentEntries = [];
      currentShielded = [];
      currentBytes = baseBytes;
    }

    currentBytes += serializedBytes + (currentEntries.length > 0 ? 1 : 0);
    currentEntries.push(entry);
    currentShielded.push(shieldedItem);
  }

  if (currentEntries.length > 0) {
    batches.push({ entries: currentEntries, shieldedList: currentShielded });
  }

  return batches;
};

export const testDeeplConnection = async ({ apiKey }) => {
  const key = apiKey?.trim();
  if (!key) throw new Error("Введіть ключ DeepL API.");

  const url = getDeepLEndpoint(key);
  const data = await postDeepL(url, key, {
    text: ["Hello"],
    source_lang: "EN",
    target_lang: "UK",
  });
  return Boolean(data?.translations?.[0]?.text);
};

export const translateSingleDeepL = async (
  text,
  settings = {},
  { signal, syntax, glossary } = {}
) => {
  const apiKey = settings?.deeplApiKey?.trim();
  if (!apiKey) throw new Error("Не вказано ключ DeepL API.");

  const { shielded, tokenMap } = shieldTokens(text, syntax);
  const url = getDeepLEndpoint(apiKey);
  const payload = {
    text: [shielded],
    source_lang: "EN",
    target_lang: "UK",
    tag_handling: "xml",
  };
  const context = buildDeepLContext(glossary ?? settings?.glossary);
  if (context) payload.context = context;

  const data = await postDeepL(url, apiKey, payload, signal);
  const rawResult = data?.translations?.[0]?.text ?? "";
  return unshieldTokens(rawResult, tokenMap);
};

export const translateAllDeepL = async (
  entries,
  settings,
  { onBatch, signal, syntax, glossary, batchSize = 30 } = {}
) => {
  const apiKey = settings?.deeplApiKey?.trim();
  if (!apiKey) throw new Error("Не вказано ключ DeepL API.");

  const url = getDeepLEndpoint(apiKey);
  const context = buildDeepLContext(glossary ?? settings?.glossary);
  const batches = buildDeepLBatches(entries, { syntax, batchSize, context });

  let succeeded = 0;
  let failed = 0;
  let firstError = null;

  for (const { entries: batch, shieldedList } of batches) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    try {
      const payload = {
        text: shieldedList.map((s) => s.shielded),
        source_lang: "EN",
        target_lang: "UK",
        tag_handling: "xml",
      };
      if (context) payload.context = context;

      const data = await postDeepL(url, apiKey, payload, signal);
      const result = {};
      batch.forEach((entry, idx) => {
        const trans = data?.translations?.[idx]?.text;
        if (typeof trans === "string") {
          result[entry.key] = unshieldTokens(trans, shieldedList[idx].tokenMap);
        }
      });

      const count = Object.keys(result).length;
      succeeded += count;
      const missing = batch.length - count;
      if (missing > 0) failed += missing;
      onBatch?.(result, batch, null);
    } catch (error) {
      if (signal?.aborted) throw error;
      if (!firstError) firstError = error;
      failed += batch.length;
      onBatch?.({}, batch, error);
      if (isFatalDeepLError(error)) {
        throw error;
      }
    }
  }

  if (succeeded === 0 && firstError) throw firstError;
  return { succeeded, failed, hadErrors: Boolean(firstError) || failed > 0 };
};
