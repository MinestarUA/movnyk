// Unified translation dispatch between Google Gemini and DeepL.

import {
  translateAll as translateAllGemini,
  translateSingleGemini,
  testGeminiConnection,
} from "./gemini";
import {
  translateAllDeepL,
  translateSingleDeepL,
  testDeeplConnection,
} from "./deepl";

const withGlossary = (settings, options) =>
  options?.glossary !== undefined ? options : { ...options, glossary: settings?.glossary };

export const translateAll = (entries, settings, options) => {
  const nextOptions = withGlossary(settings, options);
  if (settings?.aiProvider === "deepl") {
    return translateAllDeepL(entries, settings, nextOptions);
  }
  return translateAllGemini(entries, settings, nextOptions);
};

export const translateSingle = (text, settings, options) => {
  const nextOptions = withGlossary(settings, options);
  if (settings?.aiProvider === "deepl") {
    return translateSingleDeepL(text, settings, nextOptions);
  }
  return translateSingleGemini(text, settings, nextOptions);
};

export const testConnection = (settings) => {
  if (settings?.aiProvider === "deepl") {
    return testDeeplConnection({
      apiKey: settings.deeplApiKey,
    });
  }
  return testGeminiConnection(settings?.apiKey, settings?.model);
};
