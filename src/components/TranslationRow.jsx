import { memo, useRef, useState, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { checkTranslationQA } from "../lib/qa";
import { bookRowLabel, isBookKey } from "../lib/patchouli";
import { isFillable, previewReplacement, splitMatches } from "../lib/searching";
import { tokenizeString } from "../lib/tokens";
import {
  findWordAutocompleteSuggestions,
  getWordAutocompleteContext,
  matchFragmentCase,
} from "../lib/wordAutocomplete";
import { colorOfCode, displayColor } from "../lib/mcFormatting";
import { getCaseShortcutAction, applyCaseShortcut } from "../lib/caseConversion";
import FormattedText from "./FormattedText";
import useCopyToClipboard from "./useCopyToClipboard";

const WORD_AUTOCOMPLETE_CLOSING_KEYS = new Set(["Enter", "Tab", "Escape"]);

const ROW_RULE =
  "linear-gradient(to right, transparent, color-mix(in srgb, var(--color-text) 8%, transparent) 48px, color-mix(in srgb, var(--color-text) 8%, transparent) calc(100% - 48px), transparent) no-repeat bottom / 100% 1px";

// A fill preview is not a translation yet, so it must not read as one.
const FILL_GHOST_STYLE = { opacity: 0.6, fontStyle: "italic" };

export const GRID_COLUMNS = "26px minmax(160px,1.3fr) minmax(160px,1.4fr) 128px";

// Renders text with search query highlighting
const HighlightedText = ({ text, queryRe }) => {
  const chunks = useMemo(() => splitMatches(text, queryRe), [text, queryRe]);
  return (
    <>
      {chunks.map((chunk, i) =>
        chunk.isMatch ? (
          <mark
            key={i}
            className="bg-yellow-400/35 text-yellow-200 px-0.5 rounded font-semibold"
          >
            {chunk.text}
          </mark>
        ) : (
          chunk.text
        )
      )}
    </>
  );
};

// Renders interactive tokens (formatting codes, escapes, placeholders) as clickable chips,
// with Minecraft formatting and colors previewed live.
const InteractiveOriginal = ({ text, onInsertToken, queryRe, syntax }) => {
  return (
    <FormattedText
      text={text}
      queryRe={queryRe}
      showWhitespace={true}
      syntax={syntax}
      renderToken={(run, css, idx) => {
        const token = run.token;
        const extension = token.type === "syntax-code" ? syntax.byId[token.syntax] : null;
        const rawColor =
          token.type === "mc-code" ? colorOfCode(token.value) : (extension?.colorOf?.(token.value) ?? null);
        const codeColor = rawColor && displayColor(rawColor);
        let badgeStyle = "bg-primary/20 text-accent-pink border-primary/30";
        let customStyle = {};

        if (token.type === "mc-code" || codeColor) {
          if (codeColor) {
            badgeStyle = "";
            customStyle = {
              backgroundColor: `color-mix(in srgb, ${codeColor} 20%, transparent)`,
              color: codeColor,
              borderColor: `color-mix(in srgb, ${codeColor} 45%, transparent)`,
            };
          } else {
            badgeStyle = "bg-secondary/25 text-secondary border-secondary/40";
            const char = token.value[1]?.toLowerCase();
            customStyle = {
              fontWeight: char === "l" ? 700 : undefined,
              fontStyle: char === "o" ? "italic" : undefined,
              textDecoration: char === "n" ? "underline" : char === "m" ? "line-through" : undefined,
            };
          }
        } else if (token.type === "escape" || extension?.isLineBreak?.(token.value)) {
          badgeStyle = "bg-accent/20 text-accent border-accent/40";
        }

        return (
          <button
            key={idx}
            type="button"
            title={`Натисніть, щоб вставити «${token.value}» у переклад`}
            onClick={(e) => {
              e.stopPropagation();
              onInsertToken?.(token.value);
            }}
            style={customStyle}
            className={`inline-flex items-center px-1.5 py-px mx-0.5 rounded text-xs font-mono font-bold border transition-transform hover:scale-105 active:scale-95 cursor-pointer ${badgeStyle}`}
          >
            {token.value}
          </button>
        );
      }}
    />
  );
};

const SearchIcon = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="10" cy="10" r="6.5" />
    <line x1="19" y1="19" x2="14.5" y2="14.5" />
  </svg>
);

const CheckIcon = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const CopyIcon = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

const SparklesIcon = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
  </svg>
);

const SyncIcon = ({ size = 11 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
    <path d="M16 16h5v5" />
  </svg>
);

const WarningIcon = ({ size = 12 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

const InfoIcon = ({ size = 12 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);

const BoltIcon = ({ size = 10 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </svg>
);

const STATUS_LABELS = {
  confirmed: "Затверджено",
  pending: "Незатверджено",
  empty: "Не перекладено",
};

const statusDotStyle = (status) => {
  const base = { width: "8px", height: "8px", borderRadius: "50%", display: "block" };
  if (status === "confirmed")
    return { ...base, background: "var(--status-confirmed)", boxShadow: "0 0 0 3px rgba(99,214,138,0.15)" };
  if (status === "pending") return { ...base, border: "1.5px solid var(--status-pending)" };
  return { ...base, border: "1.5px solid var(--color-neutral-700)" };
};

const TranslationRow = ({
  rowStyle,
  item,
  bookName,
  isSelected,
  focusRequestRef,
  cursorPositionRef,
  queryRe,
  replacePreview = null,
  syntax,
  qaEnabled = true,
  wordAutocompleteEnabled = true,
  wordAutocompleteWords = [],
  wordAutocompleteKeyHandlerRef,
  duplicateCount = 1,
  isSynced = true,
  onSelect,
  onTranslate,
  onReplace,
  onConfirmToggle,
  onToggleSync,
  onDefinition,
  onSuggest,
  onHeight,
  layoutKey,
  isSuggesting = false,
  showQaDetails = false,
}) => {
  const textareaRef = useRef(null);
  const rowRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const copiedTimer = useRef(null);
  const copiedKeyTimer = useRef(null);
  const copyToClipboard = useCopyToClipboard();
  const [wordAutocompleteContext, setWordAutocompleteContext] = useState(null);
  const [activeWordSuggestionIndex, setActiveWordSuggestionIndex] = useState(0);
  const [wordAutocompletePosition, setWordAutocompletePosition] = useState(null);
  const wordAutocompletePopupRef = useRef(null);
  const composingRef = useRef(false);
  const wordAutocompleteListId = `word-autocomplete-${encodeURIComponent(item.key)}`;
  const wordAutocompleteSuggestions = useMemo(
    () =>
      wordAutocompleteContext
        ? findWordAutocompleteSuggestions(wordAutocompleteWords, wordAutocompleteContext.word)
        : [],
    [wordAutocompleteContext, wordAutocompleteWords]
  );
  const selectedWordSuggestionIndex = Math.min(
    activeWordSuggestionIndex,
    Math.max(wordAutocompleteSuggestions.length - 1, 0)
  );
  const wordAutocompleteOpen =
    wordAutocompleteEnabled &&
    isSelected &&
    Boolean(wordAutocompleteContext) &&
    wordAutocompleteSuggestions.length > 0;

  const refreshWordAutocomplete = useCallback(
    (textarea) => {
      if (!wordAutocompleteEnabled || !isSelected || composingRef.current) {
        setWordAutocompleteContext(null);
        return;
      }

      const context = getWordAutocompleteContext(
        textarea.value,
        textarea.selectionStart,
        textarea.selectionEnd
      );
      if (!context || !findWordAutocompleteSuggestions(wordAutocompleteWords, context.word).length) {
        setWordAutocompleteContext(null);
        return;
      }

      // Keep the highlight when the caret re-reports the same word (e.g. on keyup after ArrowDown).
      const isSameWord =
        wordAutocompleteContext?.start === context.start &&
        wordAutocompleteContext?.word === context.word;
      setWordAutocompleteContext(context);
      if (!isSameWord) setActiveWordSuggestionIndex(0);
    },
    [isSelected, wordAutocompleteContext, wordAutocompleteEnabled, wordAutocompleteWords]
  );

  const updateWordAutocompletePosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const textarea = textareaRef.current;
    if (!textarea) return;

    const bounds = textarea.getBoundingClientRect();
    const textareaStyle = window.getComputedStyle(textarea);
    const mirror = document.createElement("div");
    const mirroredProperties = [
      "boxSizing",
      "fontFamily",
      "fontSize",
      "fontWeight",
      "fontStyle",
      "letterSpacing",
      "lineHeight",
      "textAlign",
      "textIndent",
      "textTransform",
      "paddingTop",
      "paddingRight",
      "paddingBottom",
      "paddingLeft",
      "borderTopWidth",
      "borderRightWidth",
      "borderBottomWidth",
      "borderLeftWidth",
    ];
    for (const property of mirroredProperties) {
      mirror.style[property] = textareaStyle[property];
    }
    mirror.style.position = "fixed";
    mirror.style.left = `${bounds.left}px`;
    mirror.style.top = `${bounds.top}px`;
    mirror.style.width = `${bounds.width}px`;
    mirror.style.minHeight = "0";
    mirror.style.maxHeight = "none";
    mirror.style.visibility = "hidden";
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.overflowWrap = "break-word";
    mirror.style.wordBreak = "break-word";
    mirror.textContent = textarea.value.slice(0, textarea.selectionStart ?? textarea.value.length);
    const caretMarker = document.createElement("span");
    caretMarker.textContent = "\u200b";
    mirror.appendChild(caretMarker);
    document.body.appendChild(mirror);
    const caretBounds = caretMarker.getBoundingClientRect();
    mirror.remove();

    const popupHeight = Math.min(
      wordAutocompletePopupRef.current?.offsetHeight || 156,
      Math.max(window.innerHeight - 16, 0)
    );
    const popupWidth = Math.min(320, Math.max(window.innerWidth - 16, 0));
    const left = Math.max(8, Math.min(caretBounds.left, window.innerWidth - popupWidth - 8));
    const spaceBelow = window.innerHeight - caretBounds.bottom;
    const openAbove = spaceBelow < popupHeight + 8 && caretBounds.top > popupHeight + 8;
    const top = openAbove
      ? Math.max(8, caretBounds.top - popupHeight - 4)
      : Math.min(caretBounds.bottom + 4, window.innerHeight - popupHeight - 8);

    setWordAutocompletePosition({ left, top });
  }, []);

  const acceptWordSuggestion = useCallback(
    (word) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      const context = getWordAutocompleteContext(
        textarea.value,
        textarea.selectionStart,
        textarea.selectionEnd
      );
      if (!context) {
        setWordAutocompleteContext(null);
        return;
      }

      const insertedWord = matchFragmentCase(word, context.word);
      const nextValue =
        textarea.value.slice(0, context.start) + insertedWord + textarea.value.slice(context.end);
      const caret = context.start + insertedWord.length;
      onReplace(item.originalIndex, nextValue);
      if (cursorPositionRef) {
        cursorPositionRef.current = { key: item.key, start: caret, end: caret };
      }
      setWordAutocompleteContext(null);
      requestAnimationFrame(() => {
        const currentTextarea = textareaRef.current;
        if (!currentTextarea) return;
        currentTextarea.focus();
        currentTextarea.setSelectionRange(caret, caret);
      });
    },
    [cursorPositionRef, item.key, item.originalIndex, onReplace]
  );

  const handleWordAutocompleteKeyDown = useCallback(
    (event) => {
      if (
        !wordAutocompleteOpen ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        composingRef.current
      ) {
        return false;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setActiveWordSuggestionIndex((current) =>
          (current + direction + wordAutocompleteSuggestions.length) %
          wordAutocompleteSuggestions.length
        );
        return true;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setWordAutocompleteContext(null);
        return true;
      }

      if (event.key === "Enter") {
        // Enter belongs to the editor: it confirms the row and advances. Dismiss
        // the popup and let the editor handle the key, so the hint never
        // swallows it. Tab is the suggestion-accepting key.
        setWordAutocompleteContext(null);
        return false;
      }

      if (event.key === "Tab" && !event.shiftKey) {
        const word = wordAutocompleteSuggestions[selectedWordSuggestionIndex];
        if (!word) return false;
        event.preventDefault();
        event.stopPropagation();
        acceptWordSuggestion(word);
        return true;
      }

      return false;
    },
    [
      acceptWordSuggestion,
      selectedWordSuggestionIndex,
      wordAutocompleteOpen,
      wordAutocompleteSuggestions,
    ]
  );

  useLayoutEffect(() => {
    if (wordAutocompleteOpen) updateWordAutocompletePosition();
  }, [
    item.translated,
    wordAutocompleteOpen,
    wordAutocompleteSuggestions.length,
    updateWordAutocompletePosition,
  ]);

  useEffect(() => {
    if (!wordAutocompleteOpen) return undefined;

    let rafId = null;
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateWordAutocompletePosition();
      });
    };
    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("scroll", scheduleUpdate, true);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scroll", scheduleUpdate, true);
    };
  }, [updateWordAutocompletePosition, wordAutocompleteOpen]);

  useLayoutEffect(() => {
    if (!wordAutocompleteOpen || !wordAutocompleteKeyHandlerRef) return undefined;

    wordAutocompleteKeyHandlerRef.current = {
      key: item.key,
      handle: handleWordAutocompleteKeyDown,
    };
    return () => {
      if (wordAutocompleteKeyHandlerRef.current?.key === item.key) {
        wordAutocompleteKeyHandlerRef.current = null;
      }
    };
  }, [
    handleWordAutocompleteKeyDown,
    item.key,
    wordAutocompleteKeyHandlerRef,
    wordAutocompleteOpen,
  ]);

  const handleCopyClick = async () => {
    if (!(await copyToClipboard(item.original))) return;
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  const handleCopyKey = async (e) => {
    e.stopPropagation();
    if (!(await copyToClipboard(item.key))) return;
    setCopiedKey(true);
    clearTimeout(copiedKeyTimer.current);
    copiedKeyTimer.current = setTimeout(() => setCopiedKey(false), 1500);
  };

  const handleToggleSync = (e) => {
    e.stopPropagation();
    onToggleSync?.(item);
  };

  useEffect(() => () => {
    clearTimeout(copiedTimer.current);
    clearTimeout(copiedKeyTimer.current);
  }, []);

  useEffect(() => {
    if (isSelected && focusRequestRef?.current) {
      // A stale request (left by a row that unmounted while focused) must not
      // steal focus from a field the user has since moved to, e.g. search.
      const active = document.activeElement;
      const isOtherField =
        active?.matches?.("input, textarea, select, [contenteditable]") &&
        active.dataset.role !== "translation";
      if (isOtherField) {
        focusRequestRef.current = false;
        return;
      }
      const el = textareaRef.current;
      if (el) {
        el.focus();
        focusRequestRef.current = false;
        if (
          cursorPositionRef?.current?.key === item.key &&
          cursorPositionRef.current.start != null
        ) {
          const { start, end } = cursorPositionRef.current;
          el.setSelectionRange(start, end);
        } else if (el.value) {
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }
    }
  }, [isSelected, item.key, focusRequestRef, cursorPositionRef]);

  const hasDraft = Boolean(item.translated.trim());

  // Run QA checks
  const qaIssues = useMemo(() => {
    if (!qaEnabled || !hasDraft) return [];
    return checkTranslationQA(item.original, item.translated, syntax, item.key);
  }, [qaEnabled, hasDraft, item.original, item.translated, item.key, syntax]);

  const minTextareaHeight = qaIssues.length > 0 ? TEXTAREA_WITH_QA_HEIGHT : ACTION_STACK_HEIGHT;
  const qaDetailsListId = `qa-details-${encodeURIComponent(item.key)}`;

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!isSelected || !el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, minTextareaHeight)}px`;
  }, [isSelected, minTextareaHeight]);

  useLayoutEffect(() => {
    resizeTextarea();
  }, [resizeTextarea, item.key, item.translated, layoutKey]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    return () => {
      if (el && document.activeElement === el) {
        focusRequestRef.current = true;
        if (cursorPositionRef) {
          cursorPositionRef.current = {
            key: item.key,
            start: el.selectionStart,
            end: el.selectionEnd,
          };
        }
      }
    };
  }, [item.key, focusRequestRef, cursorPositionRef]);

  const handleInsertToken = (tokenValue) => {
    const el = textareaRef.current;
    if (!el) {
      onReplace(item.originalIndex, (item.translated || "") + tokenValue);
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const val = el.value || "";
    const next = val.slice(0, start) + tokenValue + val.slice(end);
    onReplace(item.originalIndex, next);
    setTimeout(() => {
      el.focus();
      const newPos = start + tokenValue.length;
      el.setSelectionRange(newPos, newPos);
    }, 0);
  };

  const handleTextareaKeyDown = (e) => {
    if (e.defaultPrevented) return;
    const action = getCaseShortcutAction(e);
    if (!action) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { value, selectionStart, selectionEnd, changed } = applyCaseShortcut(
      el.value,
      el.selectionStart,
      el.selectionEnd,
      action,
      syntax
    );
    if (!changed) return;
    if (cursorPositionRef) {
      cursorPositionRef.current = {
        key: item.key,
        start: selectionStart,
        end: selectionEnd,
      };
    }
    onReplace(item.originalIndex, value);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(selectionStart, selectionEnd);
      }
    });
  };

  const hasCodes = useMemo(
    () => tokenizeString(item.translated || "", syntax).some((t) => t.type === "mc-code" && t.value[0] === "§"),
    [item.translated, syntax]
  );
  const status = item.confirmed ? "confirmed" : hasDraft ? "pending" : "empty";

  // What "Replace" would make of this row's translation or, for an empty row
  // with the fill preview on, what "Fill from original" would write into it.
  // Bulk actions leave the pinned row out, so it gets no preview.
  const fillable = isFillable(item);
  const preview = useMemo(() => {
    if (!replacePreview || item.pinned) return null;
    const { query, replacement, options, showFill } = replacePreview;
    if (hasDraft) {
      const replaced = previewReplacement(item.translated, query, replacement, options);
      return replaced && { ...replaced, kind: "replace" };
    }
    if (!showFill || !fillable) return null;
    const filled = previewReplacement(String(item.original), query, replacement, options);
    return filled && { ...filled, kind: "fill" };
  }, [replacePreview, hasDraft, fillable, item.pinned, item.translated, item.original]);
  const expanded = isSelected;
  const stop = (e) => e.stopPropagation();

  // Report the expanded row's real height before paint, after the textarea has
  // been sized above, so the list never lays out a stale height for this row.
  useLayoutEffect(() => {
    if (expanded && rowRef.current && onHeight) {
      const nextHeight = rowRef.current.offsetHeight;
      if (nextHeight > 0) onHeight(nextHeight);
    }
  }, [expanded, item.key, item.original, item.translated, preview, qaIssues, showQaDetails, layoutKey, onHeight]);

  // Re-measure the expanded row when its width changes (window resize, sidebar
  // or reference drawer toggle, font load, wrapping changes).
  useEffect(() => {
    if (!expanded || typeof ResizeObserver === "undefined") return undefined;
    const rowEl = rowRef.current;
    if (!rowEl) return undefined;
    let rafId = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        resizeTextarea();
        const nextHeight = rowEl.offsetHeight;
        if (onHeight && nextHeight > 0) onHeight(nextHeight);
      });
    });
    observer.observe(rowEl);
    return () => {
      observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [expanded, resizeTextarea, onHeight]);

  const outerStyle = {
    ...rowStyle,
    // The list assigns the expanded row the height it last reported; sizing to
    // content instead lets offsetHeight measure the real height so it can grow.
    ...(expanded && { height: "auto" }),
    display: "grid",
    gridTemplateColumns: GRID_COLUMNS,
    gap: "var(--space-6)",
    padding: expanded ? "9px var(--space-2)" : "0 var(--space-2)",
    alignItems: expanded ? "start" : "center",
    minHeight: expanded ? ROW_EXPANDED : ROW_COLLAPSED,
    background: expanded ? "var(--color-surface)" : ROW_RULE,
    borderRadius: expanded ? "var(--radius-md)" : "0",
    borderStyle: "solid",
    borderTopWidth: "1px",
    borderRightWidth: "1px",
    borderBottomWidth: "1px",
    borderLeftWidth: "2px",
    borderColor: expanded
      ? "var(--color-neutral-800) var(--color-neutral-800) var(--color-neutral-800) var(--accent-pink)"
      : "transparent",
    boxShadow: expanded ? "0 4px 16px rgba(0, 0, 0, 0.25)" : undefined,
    cursor: "pointer",
    boxSizing: "border-box",
  };

  const wordAutocompleteMenu =
    wordAutocompleteOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={wordAutocompletePopupRef}
            id={wordAutocompleteListId}
            role="listbox"
            aria-label="Підказки слів"
            className="rounded-lg border border-base-content/20 bg-base-200 py-1 shadow-xl"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => event.stopPropagation()}
            style={{
              position: "fixed",
              left: wordAutocompletePosition?.left ?? 8,
              top: wordAutocompletePosition?.top ?? 8,
              zIndex: 2000,
              minWidth: "144px",
              maxWidth: "min(320px, calc(100vw - 16px))",
              maxHeight: "min(160px, calc(100vh - 16px))",
              overflowY: "auto",
              visibility: wordAutocompletePosition ? "visible" : "hidden",
            }}
          >
            {wordAutocompleteSuggestions.map((word, index) => (
              <div
                key={`${word}-${index}`}
                id={`${wordAutocompleteListId}-option-${index}`}
                role="option"
                aria-selected={index === selectedWordSuggestionIndex}
                className={`cursor-pointer px-3 py-1 text-sm ${
                  index === selectedWordSuggestionIndex
                    ? "bg-primary/20 text-accent-pink"
                    : "text-base-content hover:bg-base-300"
                }`}
                onMouseEnter={() => setActiveWordSuggestionIndex(index)}
                onClick={() => acceptWordSuggestion(word)}
              >
                {word}
              </div>
            ))}
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={rowRef} className={!expanded ? "row-collapsed" : undefined} style={outerStyle} onClick={() => onSelect(item.key)}>
      {/* 1. Status Dot */}
      <div style={{ display: "flex", alignItems: expanded ? "flex-start" : "center", paddingTop: expanded ? "4px" : 0 }}>
        <span
          role="img"
          aria-label={STATUS_LABELS[status]}
          title={STATUS_LABELS[status]}
          style={statusDotStyle(status)}
        />
      </div>

      {/* 2. Source Column: Original String on top, Key underneath (Compact 2-row layout) */}
      <div className="flex flex-col justify-center min-w-0 pr-2">
        {/* Top: Original text */}
        <div
          style={{
            fontSize: "13px",
            color: "var(--color-neutral-200)",
            lineHeight: 1.4,
            whiteSpace: expanded ? "pre-wrap" : "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {expanded ? (
            <InteractiveOriginal
              text={item.original}
              onInsertToken={handleInsertToken}
              queryRe={queryRe}
              syntax={syntax}
            />
          ) : (
            <FormattedText text={item.original} queryRe={queryRe} syntax={syntax} />
          )}
        </div>

        {/* Bottom: Key with optional duplicate badge */}
        <div className="flex items-center gap-1.5 mt-0.5 min-w-0 text-[11px] text-base-content/40 font-mono">
          <span
            className="truncate select-text hover:text-base-content/70 transition-colors"
            title={item.key}
          >
            <HighlightedText text={isBookKey(item.key) ? bookRowLabel(item.key, bookName) : item.key} queryRe={queryRe} />
          </span>
          {expanded && (
            <button
              type="button"
              onClick={handleCopyKey}
              className="inline-flex shrink-0 items-center justify-center rounded bg-base-300/80 p-1 text-base-content/60 transition-colors hover:bg-base-300 hover:text-base-content"
              title="Скопіювати ключ"
              aria-label="Скопіювати ключ"
            >
              {copiedKey ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            </button>
          )}
          {duplicateCount > 1 && (
            <button
              type="button"
              onClick={handleToggleSync}
              aria-pressed={isSynced}
              className={
                isSynced
                  ? "badge badge-xs badge-info shrink-0 cursor-pointer gap-1 border-0 font-sans transition-opacity hover:opacity-80"
                  : "badge badge-xs badge-ghost shrink-0 cursor-pointer gap-1 font-sans line-through opacity-55 transition-opacity hover:opacity-100"
              }
              title={
                isSynced
                  ? `Цей вихідний текст повторюється у ${duplicateCount} ключах. Зміни синхронізуються автоматично. Натисніть, щоб вимкнути синхронізацію для цієї групи.`
                  : `Цей вихідний текст повторюється у ${duplicateCount} ключах. Синхронізацію для цієї групи вимкнено. Натисніть, щоб увімкнути.`
              }
            >
              <SyncIcon size={10} />
              {duplicateCount}
            </button>
          )}
        </div>
      </div>

      {/* 3. Translation Column */}
      <div className="flex flex-col justify-center min-w-0">
        {expanded ? (
          <div>
            <div
              className="transition-colors"
              style={{
                width: "100%",
                background: "var(--color-bg)",
                border: "1px solid var(--color-divider)",
                borderRadius: "var(--radius-md)",
              }}
              onFocusCapture={(e) => (e.currentTarget.style.borderColor = "var(--color-accent)")}
              onBlurCapture={(e) => (e.currentTarget.style.borderColor = "var(--color-divider)")}
            >
              <div className="relative" style={{ minHeight: `${minTextareaHeight}px` }}>
                {/* Mirror overlay displaying formatted preview while editing */}
                {hasCodes && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      inset: 0,
                      padding: "8px 10px",
                      color: "var(--color-text)",
                      fontSize: "13px",
                      fontFamily: "var(--font-body)",
                      lineHeight: 1.4,
                      whiteSpace: "pre-wrap",
                      overflowWrap: "break-word",
                      wordBreak: "break-word",
                      overflow: "hidden",
                      pointerEvents: "none",
                      boxSizing: "border-box",
                    }}
                  >
                    <FormattedText text={item.translated} widthNeutral={true} syntax={syntax} />
                    {item.translated.endsWith("\n") && "\u200b"}
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  data-role="translation"
                  data-key={item.key}
                  value={item.translated}
                  lang="uk"
                  spellCheck={true}
                  aria-autocomplete={wordAutocompleteEnabled ? "list" : undefined}
                  aria-controls={wordAutocompleteOpen ? wordAutocompleteListId : undefined}
                  aria-expanded={wordAutocompleteOpen}
                  aria-activedescendant={
                    wordAutocompleteOpen
                      ? `${wordAutocompleteListId}-option-${selectedWordSuggestionIndex}`
                      : undefined
                  }
                  onKeyDown={handleTextareaKeyDown}
                  onChange={(e) => {
                    onTranslate(item.originalIndex, e.target.value, e.nativeEvent);
                    if (cursorPositionRef) {
                      cursorPositionRef.current = {
                        key: item.key,
                        start: e.target.selectionStart,
                        end: e.target.selectionEnd,
                      };
                    }
                    refreshWordAutocomplete(e.target);
                  }}
                  onSelect={(e) => {
                    if (cursorPositionRef) {
                      cursorPositionRef.current = {
                        key: item.key,
                        start: e.target.selectionStart,
                        end: e.target.selectionEnd,
                      };
                    }
                    refreshWordAutocomplete(e.target);
                  }}
                  onKeyUp={(e) => {
                    if (cursorPositionRef) {
                      cursorPositionRef.current = {
                        key: item.key,
                        start: e.target.selectionStart,
                        end: e.target.selectionEnd,
                      };
                    }
                    // Enter confirms the row, Tab accepts a hint and Escape closes the
                    // popup on keydown; refreshing here would reopen it.
                    if (!WORD_AUTOCOMPLETE_CLOSING_KEYS.has(e.key)) {
                      refreshWordAutocomplete(e.target);
                    }
                  }}
                  onMouseUp={(e) => {
                    if (cursorPositionRef) {
                      cursorPositionRef.current = {
                        key: item.key,
                        start: e.target.selectionStart,
                        end: e.target.selectionEnd,
                      };
                    }
                    refreshWordAutocomplete(e.target);
                  }}
                  onFocus={(e) => {
                    onSelect(item.key);
                    if (cursorPositionRef) {
                      cursorPositionRef.current = {
                        key: item.key,
                        start: e.target.selectionStart,
                        end: e.target.selectionEnd,
                      };
                    }
                    refreshWordAutocomplete(e.target);
                  }}
                  onBlur={() => setWordAutocompleteContext(null)}
                  onCompositionStart={() => {
                    composingRef.current = true;
                    setWordAutocompleteContext(null);
                  }}
                  onCompositionEnd={(e) => {
                    composingRef.current = false;
                    refreshWordAutocomplete(e.target);
                  }}
                  onClick={stop}
                  placeholder="Введіть український переклад…"
                  aria-label={`Переклад для ${item.key}`}
                  aria-describedby={showQaDetails && qaIssues.length > 0 ? qaDetailsListId : undefined}
                  style={{
                    position: "relative",
                    display: "block",
                    width: "100%",
                    minHeight: `${minTextareaHeight}px`,
                    background: "transparent",
                    border: "none",
                    borderRadius: "var(--radius-md)",
                    padding: "8px 10px",
                    color: hasCodes ? "transparent" : "var(--color-text)",
                    caretColor: "var(--color-text)",
                    fontSize: "13px",
                    fontFamily: "var(--font-body)",
                    lineHeight: 1.4,
                    resize: "none",
                    overflow: "hidden",
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              {/* QA Warnings with Quick Fix buttons */}
              {qaIssues.length > 0 && (
                <div className="flex flex-col gap-1.5 border-t border-base-content/10 px-2 py-1.5">
                  <div className="flex flex-wrap gap-1.5">
                    {qaIssues.map((issue, idx) => {
                      const isInfo = issue.severity === "info";
                      const badgeClass = isInfo
                        ? "bg-info/15 text-info border-info/30"
                        : "bg-warning/15 text-warning border-warning/30";
                      const icon = isInfo ? <InfoIcon size={12} /> : <WarningIcon size={12} />;

                      return (
                        <span
                          key={idx}
                          className={`${!showQaDetails ? "qa-tip" : ""} inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] pl-2 pr-1.5 py-0.5 rounded border font-medium bg-base-200 ${badgeClass}`}
                          data-tip={!showQaDetails ? issue.message : undefined}
                        >
                          <span className="inline-flex items-center" aria-hidden="true">{icon}</span>
                          {!showQaDetails && <span className="sr-only">{issue.message}</span>}
                          {typeof issue.fix === "function" && (
                            <button
                              type="button"
                              aria-label={`Виправити: ${issue.message}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const fixed = issue.fix(item.translated);
                                if (fixed !== item.translated) {
                                  onReplace(item.originalIndex, fixed);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-base-100/70 hover:bg-base-100 hover:scale-105 active:scale-95 transition-all cursor-pointer border border-current/20 shadow-xs"
                            >
                              Виправити
                              <BoltIcon size={10} />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                  {showQaDetails && (
                    <ul id={qaDetailsListId} role="status" aria-live="polite" className="space-y-1 text-[11px] leading-snug">
                      {qaIssues.map((issue, idx) => (
                        <li
                          key={idx}
                          className={`flex items-start gap-1.5 ${issue.severity === "info" ? "text-info" : "text-warning"}`}
                        >
                          <span className="mt-0.5 inline-flex shrink-0" aria-hidden="true">
                            {issue.severity === "info" ? <InfoIcon size={12} /> : <WarningIcon size={12} />}
                          </span>
                          <span>{issue.message}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            {preview && (
              <div
                className="mt-1.5 text-neutral-400"
                style={{ fontSize: "13px", lineHeight: 1.4, whiteSpace: "pre-wrap", overflowWrap: "break-word" }}
              >
                <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                  {preview.kind === "fill" ? "Заповнення:" : "Після заміни:"}
                </span>
                <span style={preview.kind === "fill" ? FILL_GHOST_STYLE : undefined}>
                  <FormattedText text={preview.text} changes={preview.changes} syntax={syntax} />
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0">
            <div
              style={{
                fontSize: "13px",
                color: hasDraft ? "var(--color-neutral-200)" : "var(--color-neutral-500)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {preview ? (
                <span style={preview.kind === "fill" ? FILL_GHOST_STYLE : undefined}>
                  <FormattedText text={preview.text} changes={preview.changes} syntax={syntax} />
                </span>
              ) : hasDraft ? (
                <FormattedText text={item.translated} queryRe={queryRe} syntax={syntax} />
              ) : (
                "Переклади…"
              )}
            </div>
            {qaIssues.length > 0 && (
              <span
                className={`${qaIssues.every((i) => i.severity === "info") ? "text-info" : "text-warning"} inline-flex shrink-0 cursor-help items-center`}
                title={qaIssues.map((i) => i.message).join("\n")}
              >
                {qaIssues.every((i) => i.severity === "info") ? <InfoIcon size={13} /> : <WarningIcon size={13} />}
              </span>
            )}
          </div>
        )}
      </div>

      {/* 4. Actions Column */}
      {expanded ? (
        <div
          onClick={stop}
          style={{ display: "flex", flexDirection: "column", gap: "6px", alignItems: "stretch" }}
        >
          {/* AI Suggestion Button */}
          {onSuggest && (
            <button
              type="button"
              className="btn btn-sm btn-ghost border-base-content/20 hover:border-base-content/20 text-xs"
              onClick={() => onSuggest(item)}
              disabled={isSuggesting}
              title="Запропонувати автоматичний переклад через ШІ"
            >
              {isSuggesting ? (
                <span className="loading loading-spinner loading-xs text-accent-pink" aria-hidden="true" />
              ) : (
                <span className="text-accent-pink">
                  <SparklesIcon size={14} />
                </span>
              )}
              {isSuggesting ? "Переклад..." : "ШІ-переклад"}
            </button>
          )}

          <button
            type="button"
            className={`btn btn-sm flex-nowrap whitespace-nowrap text-xs ${
              item.confirmed ? "btn-success" : "btn-primary"
            }`}
            onClick={() => onConfirmToggle(item.key)}
            disabled={!hasDraft}
            title={item.confirmed ? "Зняти затвердження" : "Затвердити переклад"}
          >
            <CheckIcon size={14} />
            {item.confirmed ? "Затверджено" : "Затвердити"}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-ghost text-xs"
            onClick={handleCopyClick}
            title="Копіювати оригінальний текст"
          >
            {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
            {copied ? "Скопійовано" : "Копіювати"}
          </button>

          {onDefinition && (
            <button
              type="button"
              className="btn btn-sm btn-ghost text-xs opacity-70 hover:opacity-100"
              onClick={() => onDefinition(item)}
              title="Пошук перекладу в Google"
            >
              <SearchIcon size={13} />
              Google
            </button>
          )}
        </div>
      ) : (
        <div onClick={stop} className="flex justify-end gap-2">
          {onSuggest && (
            <button
              type="button"
              className="btn btn-xs btn-ghost text-accent-pink"
              onClick={() => onSuggest(item)}
              disabled={isSuggesting}
              title="Запропонувати ШІ-переклад"
              aria-label="Запропонувати ШІ-переклад"
            >
              {isSuggesting ? (
                <span className="loading loading-spinner loading-xs" aria-hidden="true" />
              ) : (
                <SparklesIcon size={13} />
              )}
            </button>
          )}
          <button
            type="button"
            className={`btn btn-xs ${
              item.confirmed ? "btn-success" : "btn-ghost text-base-content/50"
            }`}
            onClick={() => onConfirmToggle(item.key)}
            disabled={!hasDraft}
            title={item.confirmed ? "Зняти затвердження" : "Затвердити переклад"}
            aria-label={item.confirmed ? "Зняти затвердження" : "Затвердити переклад"}
          >
            <CheckIcon size={13} />
          </button>
          <button
            type="button"
            className="btn btn-xs btn-ghost text-base-content/50"
            onClick={handleCopyClick}
            title={copied ? "Скопійовано" : "Копіювати оригінал"}
            aria-label={copied ? "Скопійовано" : "Копіювати оригінал"}
          >
            {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          </button>
        </div>
      )}
      {wordAutocompleteMenu}
    </div>
  );
};

// Four btn-sm buttons (32px) plus three 6px gaps.
const ACTION_STACK_HEIGHT = 146;
// Leaves room for the inline QA footer so the combined box matches ACTION_STACK_HEIGHT.
const TEXTAREA_WITH_QA_HEIGHT = 110;
export const ROW_COLLAPSED = 52;
export const ROW_EXPANDED = 168;

const isSameStyle = (a, b) => {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
};

const isSameItem = (a, b) =>
  a === b ||
  (Boolean(a && b) &&
    a.key === b.key &&
    a.original === b.original &&
    a.translated === b.translated &&
    a.confirmed === b.confirmed &&
    a.unsynced === b.unsynced &&
    a.pinned === b.pinned &&
    a.originalIndex === b.originalIndex);

const areRowPropsEqual = (prev, next) =>
  isSameItem(prev.item, next.item) &&
  isSameStyle(prev.rowStyle, next.rowStyle) &&
  prev.bookName === next.bookName &&
  prev.isSelected === next.isSelected &&
  prev.showQaDetails === next.showQaDetails &&
  prev.queryRe === next.queryRe &&
  prev.replacePreview === next.replacePreview &&
  prev.syntax === next.syntax &&
  prev.qaEnabled === next.qaEnabled &&
  prev.wordAutocompleteEnabled === next.wordAutocompleteEnabled &&
  prev.wordAutocompleteWords === next.wordAutocompleteWords &&
  prev.wordAutocompleteKeyHandlerRef === next.wordAutocompleteKeyHandlerRef &&
  prev.focusRequestRef === next.focusRequestRef &&
  prev.cursorPositionRef === next.cursorPositionRef &&
  prev.duplicateCount === next.duplicateCount &&
  prev.isSynced === next.isSynced &&
  prev.isSuggesting === next.isSuggesting &&
  prev.layoutKey === next.layoutKey &&
  prev.onSelect === next.onSelect &&
  prev.onTranslate === next.onTranslate &&
  prev.onReplace === next.onReplace &&
  prev.onConfirmToggle === next.onConfirmToggle &&
  prev.onToggleSync === next.onToggleSync &&
  prev.onDefinition === next.onDefinition &&
  prev.onSuggest === next.onSuggest &&
  prev.onHeight === next.onHeight;

export default memo(TranslationRow, areRowPropsEqual);
