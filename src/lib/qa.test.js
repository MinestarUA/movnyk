import { describe, expect, it } from "vitest";
import { checkTranslationQA } from "./qa";
import { getSyntax } from "./syntaxExtensions";

describe("qa linter", () => {
  it("returns no issues for clean matching translations", () => {
    const issues = checkTranslationQA("Hello world.", "Привіт світ.");
    expect(issues).toEqual([]);
  });

  it("detects missing trailing punctuation", () => {
    const issues = checkTranslationQA("Hello world.", "Привіт світ");
    expect(issues.some((i) => i.id === "missing-trailing-punct")).toBe(true);
  });

  it("detects extra trailing punctuation", () => {
    const issues = checkTranslationQA("Hello world", "Привіт світ.");
    expect(issues.some((i) => i.id === "extra-trailing-punct")).toBe(true);
  });

  it("detects mismatched trailing punctuation", () => {
    const issues = checkTranslationQA("Warning:", "Попередження!");
    expect(issues.some((i) => i.id === "mismatched-trailing-punct")).toBe(true);
  });

  it("detects leading and trailing whitespace mismatches", () => {
    const issues1 = checkTranslationQA("  leading", "leading");
    expect(issues1.some((i) => i.id === "missing-leading-ws")).toBe(true);

    const issues2 = checkTranslationQA("trailing\n", "trailing");
    expect(issues2.some((i) => i.id === "missing-trailing-ws")).toBe(true);
  });

  it("detects capitalization mismatches", () => {
    const issues = checkTranslationQA("Start", "початок");
    expect(issues.some((i) => i.id === "capitalization-should-be-upper")).toBe(true);

    const issues2 = checkTranslationQA("start", "Початок");
    expect(issues2.some((i) => i.id === "capitalization-should-be-lower")).toBe(true);
  });

  it("detects missing formatting tokens and variables", () => {
    const issues = checkTranslationQA("Give %s §a%d items", "Дати предмети");
    expect(issues.some((i) => i.token === "%s")).toBe(true);
    expect(issues.some((i) => i.token === "§a")).toBe(true);
    expect(issues.some((i) => i.token === "%d")).toBe(true);
  });

  it("detects mixed Latin and Cyrillic script typos", () => {
    // 'p' and 'e' in 'рeдстоун' are latin characters
    const mixedWord = "р\u0065дстоун";
    const issues = checkTranslationQA("Redstone", mixedWord);
    expect(issues.some((i) => i.id.startsWith("mixed-scripts"))).toBe(true);
  });

  const ids = (original, translated) => checkTranslationQA(original, translated).map((i) => i.id);
  const applyFix = (original, translated, id) =>
    checkTranslationQA(original, translated)
      .find((i) => i.id === id)
      .fix(translated);

  it("does not flag Latin joined to Cyrillic by a hyphen or symbol", () => {
    for (const value of ["RF-енергія", "FE/тік", "x2_швидкість"]) {
      const issues = checkTranslationQA("RF energy", value);
      expect(issues.some((i) => i.id.startsWith("mixed-scripts"))).toBe(false);
    }
  });

  it("does not flag tokens glued to Cyrillic words as mixed scripts", () => {
    expect(ids("%s blocks", "%sблоків")).toEqual([]);
    expect(ids("§aGreen text", "§aЗелений текст")).toEqual([]);
    expect(ids("Level %1$sup", "Рівень %1$sвгору")).toEqual([]);
  });

  it("ignores letters inside tokens when checking capitalization", () => {
    expect(ids("§aHello", "§aПривіт")).toEqual([]);
    expect(ids("%s items", "%s предметів")).toEqual([]);
    expect(applyFix("§aHello", "§aпривіт", "capitalization-should-be-upper")).toBe("§aПривіт");
  });

  it("detects and fixes inner double spaces only", () => {
    expect(ids("A b", "А  б")).toContain("double-space");
    expect(ids("A  b", "А  б")).not.toContain("double-space");
    expect(applyFix(" A b c", " А  б   в", "double-space")).toBe(" А б в");
  });

  it("fixes trailing punctuation before trailing whitespace", () => {
    expect(applyFix("Done.\n", "Готово\n", "missing-trailing-punct")).toBe("Готово.\n");
    expect(applyFix("Done", "Готово!", "extra-trailing-punct")).toBe("Готово");
    expect(applyFix("Warning:", "Увага!", "mismatched-trailing-punct")).toBe("Увага:");
  });

  it("fixes leading and trailing whitespace", () => {
    expect(applyFix("  lead", "лід", "missing-leading-ws")).toBe("  лід");
    expect(applyFix("trail", "слід \n", "extra-trailing-ws")).toBe("слід");
  });

  it("suggests the ellipsis character instead of three dots", () => {
    expect(ids("Loading...", "Завантаження...")).toEqual(["three-dots"]);
    expect(applyFix("Loading...", "Зачекайте... завантаження...", "three-dots")).toBe(
      "Зачекайте… завантаження…"
    );
    expect(ids("Loading…", "Завантаження…")).toEqual([]);
  });

  it("suggests an em dash instead of a spaced hyphen", () => {
    expect(ids("Wait — go", "Зачекайте - йдіть")).toContain("hyphen-as-dash");
    expect(applyFix("Wait — go", "Зачекайте - йдіть - тепер", "hyphen-as-dash")).toBe(
      "Зачекайте — йдіть — тепер"
    );
    expect(ids("Wait — go", "Зачекайте — йдіть")).not.toContain("hyphen-as-dash");
    expect(ids("Wait — go", "Зачекайте-йдіть")).not.toContain("hyphen-as-dash");
  });

  it("keeps a spaced hyphen that the original text also uses", () => {
    expect(ids("Level 1 - Easy", "Рівень 1 - Легкий")).not.toContain("hyphen-as-dash");
  });

  it("detects special characters missing from the translation", () => {
    expect(ids("Speed → fast", "Швидкість швидко")).toContain("missing-special-char-→");
    expect(ids("Speed → fast", "Швидкість → швидко")).toEqual([]);
    expect(ids("Wait…", "Зачекайте...")).not.toContain("missing-special-char-…");
    expect(ids("“Quote” don’t", "«Цитата» не")).toEqual([]);
    expect(ids("A – b", "А — б")).toEqual([]);
  });

  it("reads trailing punctuation past trailing tokens", () => {
    expect(ids("Done.§r", "Готово.§r")).toEqual([]);
    expect(ids("Got %s!", "Отримано %s!")).toEqual([]);
    expect(applyFix("Done.§r", "Готово§r", "missing-trailing-punct")).toBe("Готово.§r");
  });

  it("leaves longer dot runs alone", () => {
    expect(ids("Hmm....", "Хмм....")).not.toContain("three-dots");
  });

  it("checks token multiplicity and flags extra placeholder and mc-code tokens", () => {
    expect(ids("%d / %d", "%d")).toContain("missing-token-%d");

    const extraPlaceholder = checkTranslationQA("%s", "%s %s").find((i) => i.id === "extra-token-%s");
    expect(extraPlaceholder).toBeDefined();
    expect(extraPlaceholder.fix("%s %s")).toBe("%s ");

    const extraMcCode = checkTranslationQA("§aText", "§a§aТекст").find((i) => i.id === "extra-token-§a");
    expect(extraMcCode).toBeDefined();
    expect(extraMcCode.fix("§a§aТекст")).toBe("§aТекст");

    expect(ids("a\\nb", "а\\nб\\n")).not.toContain("extra-token-\\n");
  });

  // [original, translation, issue ids, translation after every offered fix]
  it.each([
    ['Unknown player: "%s"', "Невідомий гравець: «%s»", []],
    ["Temperature (max)", "Температура (макс.)", []],
    ["Energy (avg.)", "Енергія (середня)", []],
    ["Have fun", "Гарної гри :)", []],
    ["Wow!!!", "Ого!", []],
    ["What?...", "Що?..", []],
    ['He said "hello."', "Він сказав «привіт».", []],
    ["1st Slot", "1-й слот", []],
    ["1st Slot", "Перший слот", []],
    ["First Slot", "1-й слот", []],
    ["%s was given %s", "%2$s отримано гравцем %1$s", []],
    ["What?!", "Що.", ["mismatched-trailing-punct"], "Що?!"],
    ["Loading...", "Завантаження..", ["mismatched-trailing-punct"], "Завантаження..."],
    ["Go to «Base»!", "До «Бази»", ["missing-trailing-punct"], "До «Бази»!"],
    ["Press [Use]", "Натисніть [Use]!!", ["extra-trailing-punct"], "Натисніть [Use]"],
    ["Status: [Enabled]", "Стан: [Увімкнено]", ["missing-token-[Enabled]"]],
    ["%s and %d", "%1$s та %1$s", ["missing-token-%s", "missing-token-%d", "extra-token-%1$s"]],
  ])("%j → %j: %j", (original, translated, expectedIds, fixed = translated) => {
    const issues = checkTranslationQA(original, translated);
    expect(issues.map((i) => i.id)).toEqual(expectedIds);
    expect(issues.reduce((text, { fix }) => fix?.(text) ?? text, translated)).toBe(fixed);
  });

  it("detects missing extension token even when it is a substring of a placeholder", () => {
    const malum = getSyntax(["malum"]);
    expect(checkTranslationQA("$s test", "%1$s тест", malum).some((i) => i.id === "missing-token-$s")).toBe(
      true
    );
  });

  it("keeps double-space, ellipsis, and hyphen-as-dash checks token- and URL-aware", () => {
    expect(ids("{{  var  }}", "{{  var  }}")).toEqual([]);
    expect(ids("Hello {{  var  }}", "Привіт {{  var  }}")).not.toContain("double-space");
    expect(ids("Hello §a world", "Привіт §a світ")).not.toContain("double-space");
    expect(ids("Hello %s", "Привіт  %s")).toContain("double-space");
    expect(applyFix("Hello %s", "Привіт  %s", "double-space")).toBe("Привіт %s");

    expect(ids("See https://example.com/a...b", "Див. https://example.com/a...b")).not.toContain(
      "three-dots"
    );
    expect(
      applyFix(
        "Wait... https://example.com/a...b",
        "Зачекайте... https://example.com/a...b",
        "three-dots"
      )
    ).toBe("Зачекайте… https://example.com/a...b");

    expect(applyFix("Wait — %s", "Зачекайте - %s", "hyphen-as-dash")).toBe("Зачекайте — %s");
  });

  it("skips possessive 's after a placeholder when checking capitalization", () => {
    expect(ids("%s's Sword", "Меч %s")).toEqual([]);
    expect(ids("%s's sword", "Меч %s")).toContain("capitalization-should-be-lower");
    expect(applyFix("%s's Sword", "%s's меч", "capitalization-should-be-upper")).toBe("%s's Меч");
  });

  it("detects and fixes mismatched leading and trailing whitespace", () => {
    const leadIssues = checkTranslationQA("  lead", " лід");
    const leadMismatch = leadIssues.find((i) => i.id === "mismatched-leading-ws");
    expect(leadMismatch).toBeDefined();
    expect(leadMismatch.fix(" лід")).toBe("  лід");

    const trailIssues = checkTranslationQA("trail\n", "слід ");
    const trailMismatch = trailIssues.find((i) => i.id === "mismatched-trailing-ws");
    expect(trailMismatch).toBeDefined();
    expect(trailMismatch.fix("слід ")).toBe("слід\n");
  });

  it("flags Russian Cyrillic letters", () => {
    const issues = checkTranslationQA("Hello", "Привєт ыэъёЫ");
    const russian = issues.find((i) => i.id === "russian-chars");
    expect(russian).toBeDefined();
    expect(russian.severity).toBe("warning");
  });
});


describe("extension codes", () => {
  const PATCHOULI = getSyntax(["patchouli"]);

  it("flags codes the original does not have, and removes them", () => {
    const issues = checkTranslationQA("Hi$(p)there", "Привіт$(p)усім$(p)$(p)", PATCHOULI);
    const extra = issues.find((i) => i.id === "extra-token-$(p)");
    expect(extra.message).toContain("×2");
    expect(extra.fix("Привіт$(p)усім$(p)$(p)")).toBe("Привіт$(p)усім");
  });

  it("accepts matching counts", () => {
    expect(
      checkTranslationQA("Hi$(p)there", "Привіт$(p)усім", PATCHOULI).some((i) => i.id.startsWith("extra-token"))
    ).toBe(false);
  });

  it("removes only the extra token, not the same characters inside a placeholder", () => {
    const malum = getSyntax(["malum"]);
    const issues = checkTranslationQA("$sX/$ by %1$s", "$sX/$ від %1$s $s", malum);
    const extra = issues.find((i) => i.id === "extra-token-$s");
    expect(extra.fix("$sX/$ від %1$s $s")).toBe("$sX/$ від %1$s ");
  });

  it.each([
    ["missing", "Use a _Wrench_ here", "Використайте _Ключ тут"],
    ["extra", "Use a _Wrench_ here", "Використайте _Ключ_ _тут"],
  ])("flags a %s paired marker without an autofix", (_, original, translated) => {
    const issue = checkTranslationQA(original, translated, getSyntax(["create"])).find(
      (i) => i.id === "toggle-count-_"
    );
    expect(issue).toBeDefined();
    expect(issue.fix).toBeUndefined();
  });
});

describe("GuideME block start", () => {
  const PARAGRAPH = "book:assets/a/guide/x.md#3";
  it.each([
    ["- Список", "Plain text", PARAGRAPH, true],
    ["# Заголовок", "Plain text", PARAGRAPH, true],
    ["---", "Plain text", PARAGRAPH, true],
    ["* * *", "Plain text", PARAGRAPH, true],
    ["[ref]: page.md", "Plain text", PARAGRAPH, true],
    ["- Список", "- List", PARAGRAPH, false],
    ["- Назва", "Plain text", "book:assets/a/guide/x.md#title", false],
    ["Звичайний -- текст", "Plain text", PARAGRAPH, false],
  ])("%j against %j for %s warns: %s", (translated, original, key, warns) => {
    const issues = checkTranslationQA(original, translated, getSyntax(["guideme"]), key);
    expect(issues.some((i) => i.id === "markdown-block-start")).toBe(warns);
  });
});
