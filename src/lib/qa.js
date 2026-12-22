// Quality Assurance (QA) linter for Minecraft mod translations.
// Detects punctuation, whitespace, capitalization, missing/extra variable and formatting tokens,
// typography slips, Russian Cyrillic letters, and mixed-script typos (Latin letters inside Ukrainian words).
// Issues that have an unambiguous correction carry `fix(translated) => string`.

import { CORE_SYNTAX, tokenizeString } from "./tokens";

const TRAILING_MARKS = /[.…!?:;]+$/;
const TRAILING_CLOSERS = /[\s"'”“’‘»›)\]}>]+$/;
// "[word]" and "<word>" read as text at the end of a string, unlike "%s" or "§r".
const BRACKETED_WORD = /^(?:\[[\w.-]+\]|<[\w.-]+>)$/;
// %n and %% take no argument.
const PRINTF_ARGUMENT = /^%(?:(\d+)\$)?([-+0#,]*\d*(?:\.\d+)?[sdfFeEgGxXoaAbBhHcC])$/;
const LEAD_WS = /^\s+/;
const TRAIL_WS = /\s+$/;
const FIRST_LETTER = /\p{L}/u;
const POSSESSIVE_SUFFIX = /^['’ʼ]s(?![\p{L}\p{N}])/u;
const INNER_DOUBLE_SPACE = /(?<=\S) {2,}(?=\S)/g;
const LEADING_DOUBLE_SPACE = /^ {2,}/;
const TRAILING_DOUBLE_SPACE = / {2,}$/;
// Exactly three dots; longer runs are left alone as deliberate.
const THREE_DOTS = /(?<!\.)\.{3}(?!\.)/g;
const THREE_DOTS_TEST = /(?<!\.)\.{3}(?!\.)/;
const HYPHEN_AS_DASH = /(?<=\s)-(?=\s)/g;
const HYPHEN_AS_DASH_TEST = /(?<=\s)-(?=\s)/;
const URL_PATTERN = /https?:\/\/\S+/g;
const WORD_SPLIT = /[^\p{L}]+/u;
const HAS_CYRILLIC = /[\u0400-\u04FF]/;
const HAS_LATIN = /[a-zA-Z]/;
const RUSSIAN_CHARS = /[ыэъёЫЭЪЁ]/g;

// Typographic characters outside plain ASCII that translators tend to lose.
// Quotes and apostrophes are excluded: Ukrainian typography legitimately swaps
// “” for «» and uses ʼ. Format characters (zero-width etc.) are invisible.
const SPECIAL_CHAR = /[^\p{L}\p{N}\p{M}\p{Cf}\s\x20-\x7E]/gu;
const IGNORED_CHARS = new Set(["“", "”", "‘", "’", "„", "«", "»", "‹", "›", "ʼ"]);
// Dashes are interchangeable between languages (en dash ↔ em dash).
const DASHES = ["–", "—", "−"];

// Tokens are blanked out with same-length spaces so that "§aТекст" or "%sшт"
// are not read as words, while character indices stay aligned with the input.
const blankTokens = (parts) =>
  parts.map((part) => (part.type === "text" ? part.value : " ".repeat(part.value.length))).join("");

// Like blankTokens, but also blanks possessive "'s" right after a placeholder or
// extension token (e.g. "%s's Sword") so the next word governs capitalization.
const blankForCapitalization = (parts) => {
  let result = "";
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part.type === "text") {
      const prev = parts[i - 1];
      const afterNounToken = prev && (prev.type === "placeholder" || prev.type === "syntax-code");
      if (afterNounToken) {
        const possessive = part.value.match(POSSESSIVE_SUFFIX);
        if (possessive) {
          result += " ".repeat(possessive[0].length) + part.value.slice(possessive[0].length);
          continue;
        }
      }
      result += part.value;
    } else {
      result += " ".repeat(part.value.length);
    }
  }
  return result;
};

// Splits plain text segments further into plain text and URLs so typography
// checks and auto-fixes never alter URLs or tokens.
const splitTextAndUrls = (parts) => {
  const result = [];
  for (const part of parts) {
    if (part.type !== "text") {
      result.push(part);
      continue;
    }
    let lastIndex = 0;
    for (const match of part.value.matchAll(URL_PATTERN)) {
      if (match.index > lastIndex) {
        result.push({ type: "text", value: part.value.slice(lastIndex, match.index) });
      }
      result.push({ type: "url", value: match[0] });
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < part.value.length) {
      result.push({ type: "text", value: part.value.slice(lastIndex) });
    }
  }
  return result;
};

const isVisibleNeighbor = (part) =>
  Boolean(part && (part.type === "url" || part.type === "placeholder" || part.type === "syntax-code"));

const collapseDoubleSpaceChunk = (value, prevVis, nextVis) => {
  let next = value.replace(INNER_DOUBLE_SPACE, " ");
  if (prevVis && LEADING_DOUBLE_SPACE.test(next) && (nextVis || /\S/.test(next))) {
    next = next.replace(LEADING_DOUBLE_SPACE, " ");
  }
  if (nextVis && TRAILING_DOUBLE_SPACE.test(next) && (prevVis || /\S/.test(next))) {
    next = next.replace(TRAILING_DOUBLE_SPACE, " ");
  }
  return next;
};

const hasInnerDoubleSpace = (parts) =>
  parts.some(
    (part, i) =>
      part.type === "text" &&
      collapseDoubleSpaceChunk(part.value, isVisibleNeighbor(parts[i - 1]), isVisibleNeighbor(parts[i + 1])) !==
        part.value
  );

const fixInnerDoubleSpace = (value, syntax) => {
  const parts = splitTextAndUrls(tokenizeString(value, syntax));
  return parts
    .map((part, i) =>
      part.type === "text"
        ? collapseDoubleSpaceChunk(part.value, isVisibleNeighbor(parts[i - 1]), isVisibleNeighbor(parts[i + 1]))
        : part.value
    )
    .join("");
};

const hasInPlainText = (parts, testRegex) =>
  parts.some((part) => part.type === "text" && testRegex.test(part.value));

const replaceInPlainText = (value, syntax, regex, replacement) =>
  splitTextAndUrls(tokenizeString(value, syntax))
    .map((part) => (part.type === "text" ? part.value.replace(regex, replacement) : part.value))
    .join("");

const trailingMarks = (text) => (text.match(TRAILING_MARKS) || [""])[0];

// Splits "Text?!  " into { body: "Text", punct: "?!" } and also reads the marks
// inside closing quotes and brackets: innerPunct of "«Text!»" is "!". A trailing
// "§r" or "%s" counts as whitespace. Offsets in `body` match the original text.
const splitTrailing = (parts) => {
  const text = parts
    .map(({ type, value }) => {
      if (type === "text") return value;
      return (type === "placeholder" && BRACKETED_WORD.test(value) ? "x" : " ").repeat(value.length);
    })
    .join("");
  const trimmed = text.trimEnd();
  const punct = trailingMarks(trimmed);
  return {
    body: trimmed.slice(0, trimmed.length - punct.length),
    punct,
    innerPunct: trailingMarks(text.replace(TRAILING_CLOSERS, "")),
  };
};

// Replaces the trailing mark while keeping trailing tokens and whitespace.
const withTrailingPunct = (punct, syntax) => (value) => {
  const { body, punct: current } = splitTrailing(tokenizeString(value, syntax));
  return value.slice(0, body.length) + punct + value.slice(body.length + current.length);
};

// Which marks a run holds, whatever their order or repetition: "?!" equals "!?"
// and "!!!" equals "!". Exactly two dots are a typo, not an ellipsis.
const markKinds = (punct) =>
  punct === ".." ? punct : [...new Set(punct.replace(/\.{2,}/g, "…"))].sort().join("");

const sameMarks = (a, b) => markKinds(a) === markKinds(b);

// Same-length text where a digit stands for every placeholder and a space for any
// other token, to see what a letter is attached to ("1st", "%sth", "1-й").
const blankForAttachment = (parts) =>
  parts
    .map(({ type, value }) => {
      if (type === "text") return value;
      return (type === "placeholder" ? "0" : " ").repeat(value.length);
    })
    .join("");

const isUpper = (ch) => ch.toUpperCase() === ch && ch.toLowerCase() !== ch;

const flipFirstLetter = (value, syntax) => {
  const first = blankForCapitalization(tokenizeString(value, syntax)).match(FIRST_LETTER);
  if (!first) return value;
  // Match is a full code point, which can be two UTF-16 units (astral letters).
  const ch = first[0];
  const flipped = isUpper(ch) ? ch.toLowerCase() : ch.toUpperCase();
  return value.slice(0, first.index) + flipped + value.slice(first.index + ch.length);
};

const specialCharsOf = (text) => {
  const found = new Set(text.match(SPECIAL_CHAR) || []);
  return [...found].filter((ch) => !IGNORED_CHARS.has(ch));
};

const containsSpecialChar = (text, ch) => {
  if (DASHES.includes(ch)) return DASHES.some((dash) => text.includes(dash));
  if (ch === "…") return text.includes("…") || text.includes("...");
  return text.includes(ch);
};

// Counts each non-text token, keyed by its value.
const countTokens = (parts, syntax) => {
  const counts = new Map();
  for (const part of parts) {
    if (part.type === "text") continue;
    const entry = counts.get(part.value) ?? {
      count: 0,
      type: part.type,
      extension: part.type === "syntax-code" ? syntax.byId[part.syntax] : null,
    };
    entry.count += 1;
    counts.set(part.value, entry);
  }
  return counts;
};

// Drops the last `count` tokens equal to `code` and `type`, so the leading ones
// (which usually mirror the original's order) are kept. Works on tokens rather
// than raw text: "_" or "$s" also occur inside words and "%1$s".
const removeLastTokens = (value, code, count, syntax, type) => {
  const parts = tokenizeString(value, syntax);
  let left = count;
  for (let i = parts.length - 1; i >= 0 && left > 0; i -= 1) {
    if (parts[i].type === type && parts[i].value === code) {
      parts.splice(i, 1);
      left -= 1;
    }
  }
  return parts.map((part) => part.value).join("");
};

const isPrintf = ({ type, value }) => type === "placeholder" && PRINTF_ARGUMENT.test(value);

// The arguments a text prints, in a comparable form: "%s %s" and "%2$s %1$s"
// both print arguments 1 and 2 as strings.
const printfArguments = (parts) => {
  let plainCount = 0;
  return parts
    .filter(isPrintf)
    .map(({ value }) => {
      const [, index, specifier] = value.match(PRINTF_ARGUMENT);
      return `${index ? Number(index) : (plainCount += 1)}$${specifier}`;
    })
    .sort()
    .join(" ");
};

const tokenCountIssues = (allOrigParts, allTransParts, syntax) => {
  const issues = [];
  const samePrintf = printfArguments(allOrigParts) === printfArguments(allTransParts);
  const comparable = (parts) => (samePrintf ? parts.filter((part) => !isPrintf(part)) : parts);
  const origCounts = countTokens(comparable(allOrigParts), syntax);
  const transCounts = countTokens(comparable(allTransParts), syntax);
  // While a printf token is missing, an "extra" one may be its rewritten form.
  const isPrintfMissing = [...origCounts].some(
    ([value, { count, type }]) => isPrintf({ type, value }) && count > (transCounts.get(value)?.count ?? 0)
  );

  for (const [value, { count, type, extension }] of origCounts) {
    const transCount = transCounts.get(value)?.count ?? 0;
    const missing = count - transCount;
    if (missing <= 0) continue;
    // Paired toggle markers emit toggle-count-* below; avoid a second warning
    // when some occurrences are still present.
    if (type === "syntax-code" && extension.toggles?.[value] && transCount > 0) continue;
    issues.push({
      id: `missing-token-${value}`,
      message:
        missing === 1
          ? `Пропущено елемент форматування: ${value}`
          : `Пропущено елемент форматування: ${value} (×${missing})`,
      severity: "warning",
      token: value,
    });
  }

  for (const [code, { count, type, extension }] of transCounts) {
    const extra = count - (origCounts.get(code)?.count ?? 0);
    if (extra <= 0) continue;
    if (type === "syntax-code") {
      if (!extension.toggles?.[code]) {
        issues.push({
          id: `extra-token-${code}`,
          message:
            extra === 1
              ? `Зайвий код ${extension.label}: ${code}`
              : `Зайвий код ${extension.label}: ${code} (×${extra})`,
          severity: "warning",
          fix: (value) => removeLastTokens(value, code, extra, syntax, "syntax-code"),
        });
      }
    } else if (type === "mc-code") {
      issues.push({
        id: `extra-token-${code}`,
        message:
          extra === 1
            ? `Зайвий код форматування: ${code}`
            : `Зайвий код форматування: ${code} (×${extra})`,
        severity: "warning",
        token: code,
        fix: (value) => removeLastTokens(value, code, extra, syntax, "mc-code"),
      });
    } else if (type === "placeholder") {
      issues.push({
        id: `extra-token-${code}`,
        message:
          extra === 1
            ? `Зайвий заповнювач: ${code}`
            : `Зайвий заповнювач: ${code} (×${extra})`,
        severity: "warning",
        token: code,
        ...(!(isPrintfMissing && isPrintf({ type, value: code })) && {
          fix: (value) => removeLastTokens(value, code, extra, syntax, "placeholder"),
        }),
      });
    }
  }

  // An unpaired toggle marker restyles the rest of the string in game, so
  // missing ones matter as much as extra ones.
  const toggles = new Map(
    [...origCounts, ...transCounts]
      .filter(([code, { type, extension }]) => type === "syntax-code" && extension.toggles?.[code])
      .map(([code, { extension }]) => [code, extension])
  );
  for (const [code, extension] of toggles) {
    if ((origCounts.get(code)?.count ?? 0) !== (transCounts.get(code)?.count ?? 0)) {
      issues.push({
        id: `toggle-count-${code}`,
        message: `Кількість «${code}» (${extension.label}) не збігається з оригіналом`,
        severity: "warning",
      });
    }
  }

  return issues;
};

export const checkTranslationQA = (original, translated, syntax = CORE_SYNTAX, key = null) => {
  if (!original || !translated || !translated.trim()) {
    return [];
  }

  const issues = [];
  const origStr = String(original);
  const transStr = String(translated);
  const origParts = tokenizeString(origStr, syntax);
  const transParts = tokenizeString(transStr, syntax);
  const origText = blankTokens(origParts);
  const transText = blankTokens(transParts);
  const origPlainParts = splitTextAndUrls(origParts);
  const transPlainParts = splitTextAndUrls(transParts);

  // 1. Whitespace mismatch
  const origLeadWs = (origStr.match(LEAD_WS) || [""])[0];
  const transLeadWs = (transStr.match(LEAD_WS) || [""])[0];
  if (origLeadWs && !transLeadWs) {
    issues.push({
      id: "missing-leading-ws",
      message: "Відсутній пробіл на початку",
      severity: "warning",
      fix: (value) => origLeadWs + value,
    });
  } else if (!origLeadWs && transLeadWs) {
    issues.push({
      id: "extra-leading-ws",
      message: "Зайвий пробіл на початку",
      severity: "warning",
      fix: (value) => value.trimStart(),
    });
  } else if (origLeadWs !== transLeadWs) {
    issues.push({
      id: "mismatched-leading-ws",
      message: "Пробіли на початку не збігаються з оригіналом",
      severity: "warning",
      fix: (value) => origLeadWs + value.trimStart(),
    });
  }

  const origTrailWs = (origStr.match(TRAIL_WS) || [""])[0];
  const transTrailWs = (transStr.match(TRAIL_WS) || [""])[0];
  if (origTrailWs && !transTrailWs) {
    issues.push({
      id: "missing-trailing-ws",
      message: "Відсутній пробіл або перенесення рядка в кінці",
      severity: "warning",
      fix: (value) => value + origTrailWs,
    });
  } else if (!origTrailWs && transTrailWs) {
    issues.push({
      id: "extra-trailing-ws",
      message: "Зайвий пробіл або перенесення рядка в кінці",
      severity: "warning",
      fix: (value) => value.trimEnd(),
    });
  } else if (origTrailWs !== transTrailWs) {
    issues.push({
      id: "mismatched-trailing-ws",
      message: "Пробіли або перенесення рядка в кінці не збігаються з оригіналом",
      severity: "warning",
      fix: (value) => value.trimEnd() + origTrailWs,
    });
  }

  // 2. Double spaces inside the text (outside tokens and URLs)
  if (hasInnerDoubleSpace(transPlainParts) && !hasInnerDoubleSpace(origPlainParts)) {
    issues.push({
      id: "double-space",
      message: "Подвійний пробіл",
      severity: "warning",
      fix: (value) => fixInnerDoubleSpace(value, syntax),
    });
  }

  // 3. Trailing punctuation mismatch, whether the marks stand inside or outside a closing quote
  const { punct: origPunct, innerPunct: origInnerPunct } = splitTrailing(origParts);
  const { punct: transPunct, innerPunct: transInnerPunct } = splitTrailing(transParts);

  if (sameMarks(origPunct, transPunct) || sameMarks(origInnerPunct, transInnerPunct)) {
    // Nothing to report.
  } else if (origPunct && !transPunct) {
    issues.push({
      id: "missing-trailing-punct",
      message: `Відсутній розділовий знак у кінці («${origPunct}»)`,
      severity: "warning",
      fix: withTrailingPunct(origPunct, syntax),
    });
  } else if (!origPunct && transPunct) {
    issues.push({
      id: "extra-trailing-punct",
      message: `Зайвий розділовий знак у кінці («${transPunct}»)`,
      severity: "warning",
      fix: withTrailingPunct("", syntax),
    });
  } else {
    issues.push({
      id: "mismatched-trailing-punct",
      message: `Розділовий знак у кінці («${transPunct}») не збігається з оригіналом («${origPunct}»)`,
      severity: "warning",
      fix: withTrailingPunct(origPunct, syntax),
    });
  }

  // 4. Capitalization of first letter (skipping possessive "'s" after a token).
  // A letter attached to a number ("1st", "1-й") does not start the text.
  const origFirst = blankForCapitalization(origParts).match(FIRST_LETTER);
  const transFirst = blankForCapitalization(transParts).match(FIRST_LETTER);

  const origIsAttached =
    origFirst &&
    !isUpper(origFirst[0]) &&
    /\d$/.test(blankForAttachment(origParts).slice(0, origFirst.index));
  const transIsAttached =
    transFirst && /\d-?$/.test(blankForAttachment(transParts).slice(0, transFirst.index));

  if (origFirst && transFirst && !origIsAttached && !transIsAttached) {
    const origIsUpper = isUpper(origFirst[0]);
    const transIsUpper = isUpper(transFirst[0]);

    if (origIsUpper && !transIsUpper) {
      issues.push({
        id: "capitalization-should-be-upper",
        message: "Перша літера має бути великою",
        severity: "warning",
        fix: (value) => flipFirstLetter(value, syntax),
      });
    } else if (!origIsUpper && transIsUpper) {
      issues.push({
        id: "capitalization-should-be-lower",
        message: "Перша літера має бути маленькою",
        severity: "warning",
        fix: (value) => flipFirstLetter(value, syntax),
      });
    }
  }

  // 5. Missing/extra tokens, multiplicity, and unbalanced extension toggles
  issues.push(...tokenCountIssues(origParts, transParts, syntax));
  issues.push(...syntax.extensions.flatMap((extension) => extension.checks?.(origStr, transStr, key) ?? []));

  // 6. Special characters from the original missing in the translation
  const hasTransHyphenAsDash = hasInPlainText(transPlainParts, HYPHEN_AS_DASH_TEST);
  for (const ch of specialCharsOf(origText)) {
    if (!containsSpecialChar(transText, ch)) {
      const issue = {
        id: `missing-special-char-${ch}`,
        message: `Відсутній спецсимвол з оригіналу: «${ch}»`,
        severity: "info",
      };
      // The translator most likely typed a hyphen where the original has a dash.
      if (DASHES.includes(ch) && hasTransHyphenAsDash) {
        issue.fix = (value) => replaceInPlainText(value, syntax, HYPHEN_AS_DASH, "—");
      }
      issues.push(issue);
    }
  }

  // 7. Three dots instead of the ellipsis character (outside tokens and URLs)
  if (hasInPlainText(transPlainParts, THREE_DOTS_TEST)) {
    issues.push({
      id: "three-dots",
      message: "Три крапки замість «…»",
      severity: "info",
      fix: (value) => replaceInPlainText(value, syntax, THREE_DOTS, "…"),
    });
  }

  // 7b. Hyphen-minus used as a sentence dash, unless the original uses it too
  if (hasTransHyphenAsDash && !hasInPlainText(origPlainParts, HYPHEN_AS_DASH_TEST)) {
    issues.push({
      id: "hyphen-as-dash",
      message: "Замініть дефіс на довге тире «—»",
      severity: "info",
      fix: (value) => replaceInPlainText(value, syntax, HYPHEN_AS_DASH, "—"),
    });
  }

  // 8. Mixed Latin / Cyrillic script typos in words. Any non-letter (hyphen,
  // digit, symbol) ends a word, so deliberate compounds like "RF-енергія" pass.
  const words = transText.split(WORD_SPLIT);
  for (const word of words) {
    if (word.length >= 2 && HAS_CYRILLIC.test(word) && HAS_LATIN.test(word)) {
      issues.push({
        id: `mixed-scripts-${word}`,
        message: `Змішано латиницю та кирилицю у слові «${word}»`,
        severity: "warning",
      });
      break; // Show once per string to avoid flooding
    }
  }

  // 9. Russian Cyrillic characters in Ukrainian translations
  const russianChars = [...new Set(transText.match(RUSSIAN_CHARS) || [])];
  if (russianChars.length > 0) {
    issues.push({
      id: "russian-chars",
      message: `Російські літери в тексті: ${russianChars.join(", ")}`,
      severity: "warning",
    });
  }

  return issues;
};
