import { CORE_SYNTAX, tokenizeString } from "./tokens";
import { matchesKey } from "./keyboardShortcuts";

const isWordChar = (ch) => Boolean(ch && /[\p{L}\p{M}\p{N}]/u.test(ch));

const isInternalApostrophe = (str, i) =>
  Boolean(str[i] && /^['’ʼ]$/u.test(str[i]) && isWordChar(str[i - 1]) && isWordChar(str[i + 1]));

const isWordIndex = (str, i) => isWordChar(str[i]) || isInternalApostrophe(str, i);

// Detects case conversion keyboard shortcuts in a layout-independent way:
// Conflict-free Alt shortcuts (no browser View Source, Linux IBus, or OS Alt+Shift conflicts):
// - Alt + Z or Alt + L  → "lower"
// - Alt + X or Alt + U  → "upper"
// - Alt + C             → "sentence" (first letter uppercase, rest lowercase)
// Also intercepts U-based combinations:
// - Ctrl/Cmd + U        → "lower"
// - Ctrl/Cmd + Shift + U → "upper"
// - Shift + Alt + U     → "sentence"
export const getCaseShortcutAction = (e) => {
  const hasPrimary = Boolean(e.ctrlKey || e.metaKey);

  // Conflict-free single-Alt shortcuts:
  if (!hasPrimary && !e.shiftKey && e.altKey) {
    if (matchesKey(e, "KeyZ", "z", "я", 90) || matchesKey(e, "KeyL", "l", "д", 76)) {
      return "lower";
    }
    if (matchesKey(e, "KeyX", "x", "ч", 88) || matchesKey(e, "KeyU", "u", "г", 85)) {
      return "upper";
    }
    if (matchesKey(e, "KeyC", "c", "с", 67)) {
      return "sentence";
    }
  }

  if (matchesKey(e, "KeyU", "u", "г", 85)) {
    if (hasPrimary && !e.shiftKey && !e.altKey) return "lower";
    if (hasPrimary && e.shiftKey && !e.altKey) return "upper";
    if (!hasPrimary && e.shiftKey && e.altKey) return "sentence";
  }

  return null;
};

// Finds the word boundaries touching `caret` while ignoring formatting tokens.
export const findWordRangeAtCaret = (text, caret, syntax = CORE_SYNTAX) => {
  if (!text) return { start: 0, end: 0 };
  const blanked = tokenizeString(text, syntax)
    .map((seg) => (seg.type === "text" ? seg.value : " ".repeat(seg.value.length)))
    .join("");

  const pos = Math.max(0, Math.min(caret, blanked.length));
  let start = pos;
  let end = pos;

  while (start > 0 && isWordIndex(blanked, start - 1)) {
    start -= 1;
  }
  while (end < blanked.length && isWordIndex(blanked, end)) {
    end += 1;
  }

  return { start, end };
};

// Transforms the case of `text` according to `action` ("lower" | "upper" | "sentence"),
// leaving Minecraft/Patchouli formatting tokens and placeholders untouched.
export const transformCase = (text, action, syntax = CORE_SYNTAX) => {
  if (!text) return "";
  const segments = tokenizeString(text, syntax);

  if (action === "lower") {
    return segments
      .map((seg) => (seg.type === "text" ? seg.value.toLowerCase() : seg.value))
      .join("");
  }

  if (action === "upper") {
    return segments
      .map((seg) => (seg.type === "text" ? seg.value.toUpperCase() : seg.value))
      .join("");
  }

  if (action === "sentence") {
    let capitalizedFirst = false;
    return segments
      .map((seg) => {
        if (seg.type !== "text") return seg.value;
        const lower = seg.value.toLowerCase();
        if (capitalizedFirst) return lower;
        return lower.replace(/\p{L}/u, (ch) => {
          capitalizedFirst = true;
          return ch.toUpperCase();
        });
      })
      .join("");
  }

  return text;
};

// Applies `action` to either the current selection or the word touching the caret.
export const applyCaseShortcut = (text, selectionStart, selectionEnd, action, syntax = CORE_SYNTAX) => {
  const str = String(text ?? "");
  const startSel = Math.max(0, Math.min(selectionStart ?? 0, str.length));
  const endSel = Math.max(startSel, Math.min(selectionEnd ?? startSel, str.length));
  const collapsed = startSel === endSel;

  const { start, end } = collapsed
    ? findWordRangeAtCaret(str, startSel, syntax)
    : { start: startSel, end: endSel };

  if (start === end) {
    return {
      value: str,
      selectionStart: startSel,
      selectionEnd: endSel,
      changed: false,
    };
  }

  // Tokenize the full string and intersect with [start, end) so partial
  // selections inside tokens (like "$s" in "%1$s") are never altered.
  let offset = 0;
  let delta = 0;
  let capitalizedFirst = false;
  const value = tokenizeString(str, syntax)
    .map((seg) => {
      const segStart = offset;
      const segEnd = segStart + seg.value.length;
      offset = segEnd;
      if (seg.type !== "text" || segEnd <= start || segStart >= end) {
        return seg.value;
      }
      const overlapStart = Math.max(start, segStart) - segStart;
      const overlapEnd = Math.min(end, segEnd) - segStart;
      const before = seg.value.slice(0, overlapStart);
      const middle = seg.value.slice(overlapStart, overlapEnd);
      const after = seg.value.slice(overlapEnd);

      let transformed = middle;
      if (action === "lower") {
        transformed = middle.toLowerCase();
      } else if (action === "upper") {
        transformed = middle.toUpperCase();
      } else if (action === "sentence") {
        const lower = middle.toLowerCase();
        transformed = capitalizedFirst
          ? lower
          : lower.replace(/\p{L}/u, (ch) => {
              capitalizedFirst = true;
              return ch.toUpperCase();
            });
      }

      delta += transformed.length - middle.length;
      return before + transformed + after;
    })
    .join("");

  const nextEndBound = end + delta;
  const nextStart = collapsed ? Math.min(startSel, nextEndBound) : start;
  const nextEnd = collapsed ? nextStart : nextEndBound;

  return {
    value,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
    changed: value !== str,
  };
};
