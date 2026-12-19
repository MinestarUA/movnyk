import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SEARCH_PROMPTS,
  buildSearchPrompt,
  loadSettings,
  parseGlossary,
  saveSettings,
} from "./settings";

const store = new Map();

beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
});

describe("settings", () => {
  it("defaults skipIdenticalImport to true", () => {
    expect(loadSettings().skipIdenticalImport).toBe(true);
  });

  it("round-trips skipIdenticalImport", () => {
    saveSettings({ apiKey: "k", model: "gemini-2.5-flash", skipIdenticalImport: false });
    expect(loadSettings()).toMatchObject({ apiKey: "k", skipIdenticalImport: false });
  });

  it("defaults unconfirmOnEdit to true and round-trips it", () => {
    expect(loadSettings().unconfirmOnEdit).toBe(true);
    saveSettings({ apiKey: "", model: "gemini-2.5-flash", unconfirmOnEdit: false });
    expect(loadSettings().unconfirmOnEdit).toBe(false);
  });

  it("defaults skipApprovedImport to true and round-trips it", () => {
    expect(loadSettings().skipApprovedImport).toBe(true);
    saveSettings({ apiKey: "", model: "gemini-2.5-flash", skipApprovedImport: false });
    expect(loadSettings().skipApprovedImport).toBe(false);
  });

  it("defaults rewardsEnabled to true and round-trips it", () => {
    expect(loadSettings().rewardsEnabled).toBe(true);
    saveSettings({ apiKey: "", model: "gemini-2.0-flash", rewardsEnabled: false });
    expect(loadSettings().rewardsEnabled).toBe(false);
  });

  it("defaults focusSearchOnFind to true and round-trips it", () => {
    expect(loadSettings().focusSearchOnFind).toBe(true);
    saveSettings({ apiKey: "", model: "gemini-2.0-flash", focusSearchOnFind: false });
    expect(loadSettings().focusSearchOnFind).toBe(false);
  });

  it("defaults to no syntax extensions with auto-detect on", () => {
    expect(loadSettings()).toMatchObject({ syntaxExtensions: {}, syntaxAutoDetect: true });
  });

  it("round-trips syntax extensions, keeping only known enabled ones", () => {
    saveSettings({
      apiKey: "",
      model: "gemini-2.0-flash",
      syntaxExtensions: { malum: true, create: false, gone: true },
      syntaxAutoDetect: false,
    });
    expect(loadSettings()).toMatchObject({ syntaxExtensions: { malum: true }, syntaxAutoDetect: false });
  });

  it("normalizes models/ prefix", () => {
    saveSettings({ apiKey: "", model: "models/gemini-3.8-flash" });
    expect(loadSettings().model).toBe("gemini-3.8-flash");
  });

  it("defaults syncIdenticalTranslations to true and round-trips it", () => {
    expect(loadSettings().syncIdenticalTranslations).toBe(true);
    saveSettings({ syncIdenticalTranslations: false });
    expect(loadSettings().syncIdenticalTranslations).toBe(false);
  });

  it("round-trips aiProvider and DeepL settings", () => {
    expect(loadSettings().aiProvider).toBe("gemini");
    saveSettings({
      aiProvider: "deepl",
      deeplApiKey: "key:fx",
    });
    const loaded = loadSettings();
    expect(loaded.aiProvider).toBe("deepl");
    expect(loaded.deeplApiKey).toBe("key:fx");
  });

  it("defaults searchPrompts and round-trips custom templates", () => {
    expect(loadSettings().searchPrompts).toEqual(DEFAULT_SEARCH_PROMPTS);
    saveSettings({
      apiKey: "",
      model: "gemini-2.5-flash",
      searchPrompts: { correct: "Custom {original} / {translation}", translate: "Translate {original}" },
    });
    expect(loadSettings().searchPrompts).toEqual({
      correct: "Custom {original} / {translation}",
      translate: "Translate {original}",
    });
  });

  it("falls back to the default when a saved template is blank", () => {
    saveSettings({ apiKey: "", model: "gemini-2.5-flash", searchPrompts: { correct: "   ", translate: "" } });
    expect(loadSettings().searchPrompts).toEqual(DEFAULT_SEARCH_PROMPTS);
  });

  it("defaults glossary to empty string and round-trips it", () => {
    expect(loadSettings().glossary).toBe("");
    saveSettings({ glossary: "Mana = Мана\nSoul => Душа" });
    expect(loadSettings().glossary).toBe("Mana = Мана\nSoul => Душа");
    saveSettings({ glossary: 123 });
    expect(loadSettings().glossary).toBe("");
  });
});

describe("parseGlossary", () => {
  it("parses = and => pairs while ignoring comments, blank lines, and incomplete rows", () => {
    const raw = [
      "",
      "  # comment",
      "  Mana = Мана  ",
      "Spirit => Дух",
      "= missing source",
      "missing target =",
      "no separator here",
      "Arrow => a = b",
      "Equals = a => b",
    ].join("\n");

    expect(parseGlossary(raw)).toEqual([
      { source: "Mana", target: "Мана" },
      { source: "Spirit", target: "Дух" },
      { source: "Arrow", target: "a = b" },
      { source: "Equals", target: "a => b" },
    ]);
  });

  it("returns an empty array for non-string or blank input", () => {
    expect(parseGlossary(null)).toEqual([]);
    expect(parseGlossary(undefined)).toEqual([]);
    expect(parseGlossary("  \n# only comment\n")).toEqual([]);
  });
});

describe("buildSearchPrompt", () => {
  it("replaces every placeholder occurrence literally", () => {
    expect(buildSearchPrompt("{original} -> {translation} ({original}) $& {translation}", {
      original: "Ice $1",
      translation: "Лід",
    })).toBe("Ice $1 -> Лід (Ice $1) $& Лід");
  });
});
