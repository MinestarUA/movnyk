import { describe, expect, it } from "vitest";
import {
  compileQuery,
  isFindShortcut,
  isReferenceSearchShortcut,
  itemMatches,
  translationMatches,
  replaceInTranslation,
  splitMatches,
  planOriginalFill,
  previewReplacement,
  planReplaceAll,
} from "./searching";

const item = { key: "block.mod.copper_door", original: "Copper Door", translated: "Мідні двері" };

describe("compileQuery", () => {
  it("returns null re for empty query", () => {
    expect(compileQuery("")).toEqual({ re: null, error: null });
    expect(compileQuery(null)).toEqual({ re: null, error: null });
  });

  it("preserves whitespace by default", () => {
    const { re } = compileQuery("   ");
    expect(re).not.toBeNull();
    expect(re.test("a   b")).toBe(true);
    expect(re.test("a b")).toBe(false);

    const spaceQuery = compileQuery(" ");
    expect(spaceQuery.re.test("hello world")).toBe(true);
    expect(spaceQuery.re.test("helloworld")).toBe(false);
  });

  it("compiles a literal query case-insensitively by default and escapes metacharacters", () => {
    const { re, error } = compileQuery("copper (door");
    expect(error).toBeNull();
    expect(re.test("COPPER (DOOR")).toBe(true);
    expect(re.test("copper door")).toBe(false);
  });

  it("supports case-sensitive search", () => {
    const { re: insensitive } = compileQuery("Мідь", { caseSensitive: false });
    expect(insensitive.test("мідь")).toBe(true);
    expect(insensitive.test("Мідь")).toBe(true);

    const { re: sensitive } = compileQuery("Мідь", { caseSensitive: true });
    expect(sensitive.test("мідь")).toBe(false);
    expect(sensitive.test("Мідь")).toBe(true);
  });

  it("supports whole-word search for Ukrainian and English", () => {
    const { re: ua } = compileQuery("слово", { wholeWord: true });
    expect(ua.test("це слово тут")).toBe(true);
    expect(ua.test("слово")).toBe(true);
    expect(ua.test("це словодрук тут")).toBe(false);
    expect(ua.test("переслово")).toBe(false);

    const { re: en } = compileQuery("door", { wholeWord: true });
    expect(en.test("iron door open")).toBe(true);
    expect(en.test("trapdoor")).toBe(false);
    expect(en.test("doors")).toBe(false);
  });

  it("compiles a regex query when regex mode is on without enforcing strict u flag unless wholeWord", () => {
    const { re, error } = compileQuery("copper.*door", { regex: true });
    expect(error).toBeNull();
    expect(re.test("Copper Iron Door")).toBe(true);

    // Queries that would fail under strict Unicode mode compile without error
    const braceQuery = compileQuery("a{", { regex: true });
    expect(braceQuery.error).toBeNull();
    expect(braceQuery.re.test("a{")).toBe(true);

    const escapeQuery = compileQuery("\\-", { regex: true });
    expect(escapeQuery.error).toBeNull();
    expect(escapeQuery.re.test("-")).toBe(true);
  });

  it("supports whole-word search in regex mode", () => {
    const { re: digitRe } = compileQuery("\\d+", { regex: true, wholeWord: true });
    expect(digitRe.test("abc 123 def")).toBe(true);
    expect(digitRe.test("abc123def")).toBe(false);

    const { re: doorRe } = compileQuery("[Dd]oor", { regex: true, wholeWord: true });
    expect(doorRe.test("iron Door")).toBe(true);
    expect(doorRe.test("trapdoor")).toBe(false);
    expect(doorRe.test("doors")).toBe(false);
  });

  it("keeps legacy regexes compiling when whole-word is toggled on", () => {
    // \p{...} boundaries need the u flag, which would reject these patterns;
    // they must fall back to ASCII boundaries instead of erroring.
    const braceQuery = compileQuery("a{", { regex: true, wholeWord: true });
    expect(braceQuery.error).toBeNull();
    expect(braceQuery.re.test("a{")).toBe(true);

    const escapeQuery = compileQuery("\\-", { regex: true, wholeWord: true });
    expect(escapeQuery.error).toBeNull();
    expect(escapeQuery.re.test("-")).toBe(true);
  });

  it("reports invalid regex without throwing", () => {
    const { re, error } = compileQuery("([", { regex: true });
    expect(re).toBeNull();
    expect(typeof error).toBe("string");
  });
});

describe("itemMatches", () => {
  it("matches on key, original, and translated", () => {
    expect(itemMatches(item, compileQuery("copper_door").re)).toBe(true);
    expect(itemMatches(item, compileQuery("Copper Door").re)).toBe(true);
    expect(itemMatches(item, compileQuery("мідні").re)).toBe(true);
    expect(itemMatches(item, compileQuery("nope").re)).toBe(false);
  });

  it("matches a book row by its shown label, not its internal path", () => {
    const bookItem = {
      key: "book:assets/a/patchouli_books/b/en_us/entries/x/y.json#/name",
      original: "Entry",
      translated: "",
    };
    expect(itemMatches(bookItem, compileQuery("entries/x/y · назва").re)).toBe(true);
    expect(itemMatches(bookItem, compileQuery("patchouli_books").re)).toBe(false);
  });

  it("coerces non-string originals", () => {
    const numeric = { key: "a", original: 42, translated: "" };
    expect(itemMatches(numeric, compileQuery("42").re)).toBe(true);
  });
});

describe("translationMatches", () => {
  it("matches only the translated text", () => {
    expect(translationMatches(item, compileQuery("мідні").re)).toBe(true);
    expect(translationMatches(item, compileQuery("copper").re)).toBe(false);
  });
});

describe("replaceInTranslation", () => {
  it("replaces all literal occurrences case-insensitively by default", () => {
    expect(replaceInTranslation("Мідь і мідь", "мідь", "залізо")).toBe("залізо і залізо");
  });

  it("supports case-sensitive replacement", () => {
    expect(replaceInTranslation("Мідь і мідь", "мідь", "залізо", { caseSensitive: true })).toBe("Мідь і залізо");
  });

  it("supports whole-word replacement", () => {
    expect(replaceInTranslation("слово і словодрук", "слово", "текст", { wholeWord: true })).toBe("текст і словодрук");
  });

  it("supports preserve-case replacement (upper, lower, title)", () => {
    expect(
      replaceInTranslation("ЯБЛУКО яблуко Яблуко", "яблуко", "груша", { preserveCase: true })
    ).toBe("ГРУША груша Груша");

    expect(
      replaceInTranslation("APPLE apple Apple", "apple", "orange", { preserveCase: true })
    ).toBe("ORANGE orange Orange");
  });

  it.each([
    ["З каменю", "Із каменю"],
    ["ЗРОБЛЕНО З КАМЕНЮ", "ЗРОБЛЕНО ІЗ КАМЕНЮ"],
    ["З КАМЕНЮ %s", "ІЗ КАМЕНЮ %s"],
  ])("reads the case of a one-letter match from the text around it: %s", (text, expected) => {
    expect(replaceInTranslation(text, "з", "із", { preserveCase: true, wholeWord: true })).toBe(expected);
  });

  it("keeps capitals typed into a multi-word replacement for a title-cased match", () => {
    expect(
      replaceInTranslation("The Sword", "sword", "Iron Blade", { preserveCase: true })
    ).toBe("The Iron Blade");

    expect(
      replaceInTranslation("Sword of fire", "sword", "Меч Короля", { preserveCase: true })
    ).toBe("Меч Короля of fire");

    // An all-lowercase replacement still picks up the match's title casing
    expect(
      replaceInTranslation("Sword", "sword", "iron blade", { preserveCase: true })
    ).toBe("Iron blade");
  });

  it("keeps capitals typed into the replacement for a lower-cased match", () => {
    expect(
      replaceInTranslation("the sword", "sword", "Меч Короля", { preserveCase: true })
    ).toBe("the Меч Короля");

    // A caseless replacement still follows the match down to lower case
    expect(
      replaceInTranslation("APPLE apple", "apple", "груша", { preserveCase: true })
    ).toBe("ГРУША груша");
  });

  it("preserves whitespace in search and replacement", () => {
    expect(replaceInTranslation("foo bar baz", "foo ", "new ")).toBe("new bar baz");
  });

  it("treats replacement as literal text in literal mode ($ is not special)", () => {
    expect(replaceInTranslation("ціна", "ціна", "$100")).toBe("$100");
  });

  it("supports $1 backreferences in regex mode", () => {
    expect(
      replaceInTranslation("Item: Sword", "Item: (\\w+)", "$1!", { regex: true })
    ).toBe("Sword!");
  });

  it("handles backreferences and special replacement tokens accurately with preserveCase", () => {
    // $n bounds with named groups
    expect(
      replaceInTranslation("abc", "(?<x>a)", "[$2]", { regex: true, preserveCase: true })
    ).toBe("[$2]bc");

    // $` (preceding string) in regex mode matches native replace
    expect(
      replaceInTranslation("abc", "b", "[$`]", { regex: true, preserveCase: true })
    ).toBe("a[a]c");
    expect(
      replaceInTranslation("abc", "b", "[$`]", { regex: true, preserveCase: false })
    ).toBe("a[a]c");

    // $' (following string) in regex mode matches native replace
    expect(
      replaceInTranslation("abc", "b", "[$']", { regex: true, preserveCase: true })
    ).toBe("a[c]c");
    expect(
      replaceInTranslation("abc", "b", "[$']", { regex: true, preserveCase: false })
    ).toBe("a[c]c");

    // Multi-digit tokens shrink to a real group like the engine does, so the
    // "AB" toggle cannot change the output
    expect(
      replaceInTranslation("abc", "(a)", "[$12]", { regex: true, preserveCase: true })
    ).toBe("[a2]bc");
    expect(
      replaceInTranslation("abc", "(a)", "[$12]", { regex: true, preserveCase: false })
    ).toBe("[a2]bc");

    // Named groups $<name>
    expect(
      replaceInTranslation("abc", "(?<part>b)", "[$<part>]", { regex: true, preserveCase: true })
    ).toBe("a[b]c");
  });

  it("returns text unchanged for empty or invalid patterns", () => {
    expect(replaceInTranslation("text", "", "x")).toBe("text");
    expect(replaceInTranslation("text", null, "x")).toBe("text");
    expect(replaceInTranslation("text", "([", "x", { regex: true })).toBe("text");
  });
});

describe("isReferenceSearchShortcut", () => {
  const ev = (props) => ({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: "", code: "", ...props });

  it("matches Ctrl+D and Cmd+D, including on a non-Latin layout", () => {
    expect(isReferenceSearchShortcut(ev({ ctrlKey: true, key: "d", code: "KeyD" }))).toBe(true);
    expect(isReferenceSearchShortcut(ev({ metaKey: true, key: "D", code: "KeyD" }))).toBe(true);
    expect(isReferenceSearchShortcut(ev({ ctrlKey: true, key: "в", code: "KeyD" }))).toBe(true);
  });

  it("rejects bare D and Ctrl+Shift+D / Ctrl+Alt+D", () => {
    expect(isReferenceSearchShortcut(ev({ key: "d", code: "KeyD" }))).toBe(false);
    expect(isReferenceSearchShortcut(ev({ ctrlKey: true, shiftKey: true, key: "D", code: "KeyD" }))).toBe(false);
    expect(isReferenceSearchShortcut(ev({ ctrlKey: true, altKey: true, key: "d", code: "KeyD" }))).toBe(false);
  });
});

describe("isFindShortcut", () => {
  const ev = (props) => ({ ctrlKey: false, metaKey: false, key: "", code: "", ...props });

  it("matches Ctrl+F and Cmd+F on a Latin layout", () => {
    expect(isFindShortcut(ev({ ctrlKey: true, key: "f", code: "KeyF" }))).toBe(true);
    expect(isFindShortcut(ev({ metaKey: true, key: "F", code: "KeyF" }))).toBe(true);
  });

  it("matches on a non-Latin layout via the physical key position", () => {
    // Ukrainian layout: the physical F key produces "а"
    expect(isFindShortcut(ev({ ctrlKey: true, key: "а", code: "KeyF" }))).toBe(true);
  });

  it("matches on non-QWERTY Latin layouts via e.key", () => {
    // Dvorak: the letter F lives on the physical KeyY position
    expect(isFindShortcut(ev({ ctrlKey: true, key: "f", code: "KeyY" }))).toBe(true);
  });

  it("rejects other keys, bare F, and Ctrl+Shift+F / Ctrl+Alt+F", () => {
    expect(isFindShortcut(ev({ ctrlKey: true, key: "g", code: "KeyG" }))).toBe(false);
    expect(isFindShortcut(ev({ key: "f", code: "KeyF" }))).toBe(false);
    expect(isFindShortcut(ev({ ctrlKey: true, shiftKey: true, key: "F", code: "KeyF" }))).toBe(false);
    expect(isFindShortcut(ev({ ctrlKey: true, altKey: true, key: "f", code: "KeyF" }))).toBe(false);
  });
});

describe("splitMatches", () => {
  it("splits text by query matches preserving non-matching parts", () => {
    const { re } = compileQuery("sword", { caseSensitive: false });
    const chunks = splitMatches("Iron sword and Diamond Sword", re);
    expect(chunks).toEqual([
      { text: "Iron ", isMatch: false },
      { text: "sword", isMatch: true },
      { text: " and Diamond ", isMatch: false },
      { text: "Sword", isMatch: true },
    ]);
  });

  it("handles null regex or empty string", () => {
    expect(splitMatches("plain text", null)).toEqual([
      { text: "plain text", isMatch: false },
    ]);
  });

  it("advances zero-length matches across surrogate pairs under the u flag", () => {
    expect(splitMatches("😀a", new RegExp("", "gu"))).toEqual([
      { text: "😀", isMatch: false },
      { text: "a", isMatch: false },
    ]);
    expect(splitMatches("😀a", new RegExp("(?=😀)|a", "gu"))).toEqual([
      { text: "😀", isMatch: false },
      { text: "a", isMatch: true },
    ]);
  });
});


describe("replaceInTranslation case operators", () => {
  it("lower-cases a group with \\L", () => {
    expect(replaceInTranslation("Блок Білих пелюсток", "Блок (Білих)", "Блок \\L$1", { regex: true })).toBe(
      "Блок білих пелюсток"
    );
  });

  it("supports \\U, \\E and \\u", () => {
    expect(replaceInTranslation("ab cd", "(ab) (cd)", "\\U$1\\E-\\u$2", { regex: true })).toBe("AB-Cd");
  });

  it("works together with preserve case", () => {
    expect(replaceInTranslation("Foo", "(foo)", "\\U$1", { regex: true, preserveCase: true })).toBe("FOO");
  });

  it("does not interpret case operator escapes inside captured groups", () => {
    expect(replaceInTranslation("a\\lb c\\\\d", "(.*)", "\\U$1", { regex: true })).toBe("A\\LB C\\\\D");
  });
});

describe("planOriginalFill", () => {
  const row = (key, original, translated = "", pinned = false) => ({ key, original, translated, pinned });

  it("replaces in the original of empty rows only, skipping misses, spacers and the pinned row", () => {
    const rows = [
      row("a", "Oak Planks"),
      row("b", "Birch Planks", "Березові дошки"),
      row("c", "Oak Planks", "  "),
      row("d", "Stone"),
      row("e", "Oak Planks", "", true),
    ];
    const fills = planOriginalFill(rows, "^(.+) Planks$", "$1 дошки", { regex: true });
    expect([...fills]).toEqual([
      ["a", "Oak дошки"],
      ["c", "Oak дошки"],
    ]);
  });

  it("skips a match whose replacement leaves the original unchanged", () => {
    expect(planOriginalFill([row("a", "Oak")], "Oak", "Oak", {}).size).toBe(0);
  });

  it("never fills a spacer row, whose blank original a regex can still match", () => {
    expect(planOriginalFill([row("a", "")], "^", "x", { regex: true }).size).toBe(0);
  });
});

describe("planReplaceAll", () => {
  it("returns the new translation of changed rows, leaving out the pinned row", () => {
    const rows = [
      { key: "a", translated: "дуб дуб" },
      { key: "b", translated: "береза" },
      { key: "c", translated: "дуб", pinned: true },
    ];
    expect([...planReplaceAll(rows, "дуб", "ясен", {})]).toEqual([["a", "ясен ясен"]]);
  });
});

describe("previewReplacement", () => {
  it.each([
    ["literal", "Oak oak OAK", "oak", "дуб", {}],
    ["preserve case", "Oak oak OAK", "oak", "дуб", { preserveCase: true }],
    ["regex groups and case operators", "Oak Planks, Birch Planks", "(\\w+) Planks", "\\U$1\\E дошки", { regex: true }],
    ["regex $` and $'", "a-b", "-", "[$`|$']", { regex: true }],
    ["whole word", "cat category cat", "cat", "кіт", { wholeWord: true }],
    ["zero-length matches", "ab", "(?=b)", "|", { regex: true }],
  ])("produces exactly what replaceInTranslation does (%s)", (_, text, query, replacement, options) => {
    expect(previewReplacement(text, query, replacement, options).text).toBe(
      replaceInTranslation(text, query, replacement, options)
    );
  });

  it("locates each replacement in the new text with the source it replaced", () => {
    const { text, changes } = previewReplacement("Oak Planks, Birch", "(\\w+) Planks", "$1 дошки", { regex: true });
    expect(changes).toEqual([{ from: 0, to: 9, original: "Oak Planks" }]);
    expect(text.slice(0, 9)).toBe("Oak дошки");
  });

  it("returns null when every match is replaced by itself", () => {
    expect(previewReplacement("Oak", "oak", "Oak", {})).toBeNull();
  });

  it("reports a deletion as an empty range at its position", () => {
    expect(previewReplacement("a, b", ", ", "", {}).changes).toEqual([{ from: 1, to: 1, original: ", " }]);
  });

  it.each([
    ["no match", "Oak", "Birch", {}],
    ["invalid regex", "Oak", "(", { regex: true }],
    ["empty query", "Oak", "", {}],
  ])("returns null for %s", (_, text, query, options) => {
    expect(previewReplacement(text, query, "x", options)).toBeNull();
  });
});

describe("regex replacement matches native String#replace", () => {
  it.each([
    ["unknown named group", "(?<x>a)", "[$<y>]"],
    ["empty group name", "(?<x>a)", "[$<>]"],
    ["named reference without named groups", "(a)", "[$<x>]"],
    ["leading zeros", "(a)", "[$001]"],
    ["$0", "(a)", "[$0]"],
    ["two digits past the group count", "(a)", "[$12]"],
    ["two-digit group then a digit", "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)", "[$100]"],
    ["$$, $& and the surrounding text", "b", "[$$|$&|$`|$']"],
  ])("%s", (_, query, replacement) => {
    const text = "abcdefghijk";
    expect(replaceInTranslation(text, query, replacement, { regex: true, caseSensitive: true })).toBe(
      text.replace(new RegExp(query, "g"), replacement)
    );
  });
});
