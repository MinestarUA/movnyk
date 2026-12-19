// Lightweight persistence for user settings (Gemini / DeepL API keys + models + preferences).
// Everything lives in localStorage so the keys never leave the user's browser.

import { SYNTAX_EXTENSION_IDS } from "./syntaxExtensions";

const STORAGE_KEY = "movnyk.settings";

export const DEFAULT_MODEL = "gemini-3.8-flash";

// Models exposed in the settings dropdown based on available text-out models.
export const GEMINI_MODELS = [
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (найновіша, рекомендовано)" },
  { id: "gemini-3.7-flash", label: "Gemini 3.7 Flash" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
  { id: "gemini-3.1-pro", label: "Gemini 3.1 Pro (найвища якість)" },
  { id: "gemini-3-flash", label: "Gemini 3 Flash" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
  { id: "gemini-2.0-flash", label: "Gemini 2 Flash" },
  { id: "gemini-2.0-flash-lite", label: "Gemini 2 Flash Lite" },
];

export const AI_PROVIDERS = [
  { id: "gemini", label: "Google Gemini" },
  { id: "deepl", label: "DeepL Translate" },
];

// Prompts sent to Google's AI search from the "Google" button in a row.
// {original} and {translation} are replaced with the row's text.
export const DEFAULT_SEARCH_PROMPTS = {
  correct: 'Чи правильно перекладати "{original}" як "{translation}"?',
  translate: "Переклади цей текст:\n{original}",
};

export const buildSearchPrompt = (template, { original = "", translation = "" }) =>
  template.split("{original}").join(original).split("{translation}").join(translation);

// Empty or non-string templates fall back to the default, so a cleared field
// never produces an empty search.
const normalizeSearchPrompts = (prompts) => ({
  correct:
    typeof prompts?.correct === "string" && prompts.correct.trim()
      ? prompts.correct
      : DEFAULT_SEARCH_PROMPTS.correct,
  translate:
    typeof prompts?.translate === "string" && prompts.translate.trim()
      ? prompts.translate
      : DEFAULT_SEARCH_PROMPTS.translate,
});

const DEFAULTS = {
  apiKey: "", // Gemini API key
  model: DEFAULT_MODEL,
  aiProvider: "gemini", // "gemini" | "deepl"
  deeplApiKey: "",
  searchPrompts: { ...DEFAULT_SEARCH_PROMPTS },
  syncIdenticalTranslations: true,
  qaChecksEnabled: true,
  skipIdenticalImport: true,
  confirmImport: true,
  skipApprovedImport: true,
  unconfirmOnEdit: true,
  focusSearchOnFind: true,
  wordAutocompleteEnabled: true,
  rewardsEnabled: true,
  glossary: "",
  syntaxExtensions: {}, // { [extension id]: true } for manually enabled ones
  syntaxAutoDetect: true,
};

// Parses glossary lines of `source = target` or `source => target`,
// ignoring blank lines, `#` comments, and entries missing either side.
export const parseGlossary = (raw) => {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const arrowIndex = trimmed.indexOf("=>");
    const eqIndex = trimmed.indexOf("=");
    let sepIndex = -1;
    let sepLength = 0;
    if (arrowIndex !== -1 && (eqIndex === -1 || arrowIndex <= eqIndex)) {
      sepIndex = arrowIndex;
      sepLength = 2;
    } else if (eqIndex !== -1) {
      sepIndex = eqIndex;
      sepLength = 1;
    }
    if (sepIndex === -1) continue;
    const source = trimmed.slice(0, sepIndex).trim();
    const target = trimmed.slice(sepIndex + sepLength).trim();
    if (!source || !target) continue;
    entries.push({ source, target });
  }
  return entries;
};

// Keeps only known extensions that are switched on.
const normalizeSyntaxExtensions = (value) =>
  Object.fromEntries(SYNTAX_EXTENSION_IDS.filter((id) => value?.[id] === true).map((id) => [id, true]));

const normalizeModel = (model) => {
  if (!model) return DEFAULT_MODEL;
  return String(model).replace(/^models\//, "").trim();
};

export const loadSettings = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      model: normalizeModel(typeof parsed.model === "string" && parsed.model ? parsed.model : DEFAULT_MODEL),
      aiProvider: parsed.aiProvider === "deepl" ? "deepl" : "gemini",
      deeplApiKey: typeof parsed.deeplApiKey === "string" ? parsed.deeplApiKey : "",
      searchPrompts: normalizeSearchPrompts(parsed.searchPrompts),
      syncIdenticalTranslations:
        typeof parsed.syncIdenticalTranslations === "boolean" ? parsed.syncIdenticalTranslations : true,
      qaChecksEnabled:
        typeof parsed.qaChecksEnabled === "boolean" ? parsed.qaChecksEnabled : true,
      skipIdenticalImport:
        typeof parsed.skipIdenticalImport === "boolean" ? parsed.skipIdenticalImport : true,
      confirmImport:
        typeof parsed.confirmImport === "boolean" ? parsed.confirmImport : true,
      skipApprovedImport:
        typeof parsed.skipApprovedImport === "boolean" ? parsed.skipApprovedImport : true,
      unconfirmOnEdit:
        typeof parsed.unconfirmOnEdit === "boolean" ? parsed.unconfirmOnEdit : true,
      focusSearchOnFind:
        typeof parsed.focusSearchOnFind === "boolean" ? parsed.focusSearchOnFind : true,
      wordAutocompleteEnabled:
        typeof parsed.wordAutocompleteEnabled === "boolean" ? parsed.wordAutocompleteEnabled : true,
      rewardsEnabled:
        typeof parsed.rewardsEnabled === "boolean" ? parsed.rewardsEnabled : true,
      glossary: typeof parsed.glossary === "string" ? parsed.glossary : "",
      syntaxExtensions: normalizeSyntaxExtensions(parsed.syntaxExtensions),
      syntaxAutoDetect:
        typeof parsed.syntaxAutoDetect === "boolean" ? parsed.syntaxAutoDetect : true,
    };
  } catch {
    return { ...DEFAULTS };
  }
};

export const saveSettings = (settings) => {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        apiKey: settings.apiKey ?? "",
        model: normalizeModel(settings.model || DEFAULT_MODEL),
        aiProvider: settings.aiProvider || "gemini",
        deeplApiKey: settings.deeplApiKey ?? "",
        searchPrompts: normalizeSearchPrompts(settings.searchPrompts),
        syncIdenticalTranslations: settings.syncIdenticalTranslations !== false,
        qaChecksEnabled: settings.qaChecksEnabled !== false,
        skipIdenticalImport: settings.skipIdenticalImport !== false,
        confirmImport: settings.confirmImport !== false,
        skipApprovedImport: settings.skipApprovedImport !== false,
        unconfirmOnEdit: settings.unconfirmOnEdit !== false,
        focusSearchOnFind: settings.focusSearchOnFind !== false,
        wordAutocompleteEnabled: settings.wordAutocompleteEnabled !== false,
        rewardsEnabled: settings.rewardsEnabled !== false,
        glossary: typeof settings.glossary === "string" ? settings.glossary : "",
        syntaxExtensions: normalizeSyntaxExtensions(settings.syntaxExtensions),
        syntaxAutoDetect: settings.syntaxAutoDetect !== false,
      })
    );
  } catch (error) {
    console.error("Could not persist settings:", error);
  }
};

export const hasApiKey = (settings) => {
  if (settings?.aiProvider === "deepl") {
    return Boolean(settings?.deeplApiKey?.trim());
  }
  return Boolean(settings?.apiKey?.trim());
};
