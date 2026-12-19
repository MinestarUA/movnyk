// Matches a physical key (e.code) when present so Dvorak/Colemak layouts don't
// collide with e.key; falls back to e.key and legacy keyCode when e.code is empty.
export const matchesKey = (e, code, latinChar, ukChar, keyCode) => {
  if (e.code) return e.code === code;
  if (typeof e.key === "string") {
    const lower = e.key.toLowerCase();
    if (lower === latinChar || lower === ukChar) return true;
  }
  return e.keyCode === keyCode;
};

const isPlainAlt = (e) => e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

// Alt + Q: show a row's QA warning details, press again to apply the fixes.
export const isQaShortcut = (e) => isPlainAlt(e) && matchesKey(e, "KeyQ", "q", "й", 81);

// Alt + 1…9 (digit or numpad): the 1-based index of the original's token to insert.
// Shift is excluded because it produces symbols on the Ukrainian layout.
export const getTokenShortcutIndex = (e) => {
  if (!isPlainAlt(e)) return null;
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
  return match ? Number(match[1]) : null;
};
