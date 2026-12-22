import { Fragment, useState, useEffect, useRef, useMemo, useCallback } from "react";
import JSZip from "jszip";
import { List } from "react-window";
import TranslationRow, { GRID_COLUMNS, ROW_COLLAPSED, ROW_EXPANDED } from "./TranslationRow";
import Sidebar from "./Sidebar";
import SettingsModal from "./SettingsModal";
import WalkingCat from "./WalkingCat.jsx";
import RewardsLayer from "./RewardsLayer";
import LevelUpScreen from "./LevelUpScreen";
import ConfirmDialog from "./ConfirmDialog";
import { useToast } from "./Toast";
import { loadSettings, saveSettings, hasApiKey, buildSearchPrompt } from "../lib/settings";
import { translateAll, translateSingle } from "../lib/ai";
import { ApiKeyError } from "../lib/apiErrors";
import { mergeLangFile, NO_ROWS_IN_FILE } from "../lib/importing";
import { readJar } from "../lib/jar";
import { collectTranslationFiles, translationsFromArchive } from "../lib/translationArchive";
import { MAX_SESSIONS, saveSession } from "../lib/sessions";
import { loadBookSources } from "../lib/bookSources";
import { levelForProgress } from "../lib/rewards";
import { useLevelUps } from "../lib/useLevelUps";
import { GOOSE_MIN_LEVEL, useGooseEvent } from "../lib/useGooseEvent";
import GooseEvent from "./GooseEvent";
import {
  isTranslatable,
  isGroupSynced,
  toggleGroupSync,
  updateTranslation,
  confirmTranslation,
  applyAutoTranslations,
  applyBulkEdit,
  revertBulkEdit,
  planWithSyncedFollowers,
} from "../lib/translations";
import ProjectReferenceDrawer from "./ProjectReferenceDrawer";
import { applyNewLangOriginal, describeOriginalUpdate } from "../lib/originalUpdate";
import {
  compileQuery,
  isFindShortcut,
  isReferenceSearchShortcut,
  itemMatches,
  translationMatches,
  planOriginalFill,
  planReplaceAll,
} from "../lib/searching";
import { getCaseShortcutAction, applyCaseShortcut } from "../lib/caseConversion";
import { getTokenShortcutIndex, isQaShortcut, matchesKey } from "../lib/keyboardShortcuts";
import { checkTranslationQA } from "../lib/qa";
import { extractTokens } from "../lib/tokens";
import { buildWordAutocompleteWords } from "../lib/wordAutocomplete";
import { activeSyntaxIds, detectSyntaxExtensions, getSyntax } from "../lib/syntaxExtensions";
import { bookFormatOf, isBookKey, rowInScope } from "../lib/patchouli";

// Text the user has selected: inside a text field it is the field's selection,
// elsewhere the page selection. Trimmed, empty string when nothing is selected.
const getSelectedText = (active) => {
  let selected;
  if (
    (active?.tagName === "TEXTAREA" || active?.tagName === "INPUT") &&
    typeof active.selectionStart === "number"
  ) {
    selected = active.value.substring(active.selectionStart, active.selectionEnd);
  } else {
    selected = window.getSelection()?.toString() ?? "";
  }
  return selected.trim();
};

const COLUMN_HEADER = "text-[10px] font-semibold tracking-widest text-gray-500";
const PROGRESS_COUNTER = "whitespace-nowrap text-xs tabular-nums text-gray-400";
const HEADER_ICON_BTN =
  "flex shrink-0 items-center justify-center rounded-lg border border-base-content/15 text-gray-400 transition-colors hover:border-base-content/30 hover:bg-base-200 hover:text-base-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink";
const TEXT_INPUT =
  "h-9 w-full rounded-l-lg border border-r-0 bg-base-200 text-[13px] text-base-content placeholder:text-gray-500 outline-none transition-colors";
// The lighter accent shade keeps small active text above 4:1 on the tinted background.
const ACCENT_TEXT = "text-[color:var(--color-accent-400)]";

// Segmented search toggles: the last one closes the group with a right edge.
const toggleBtnClass = (active, isLast = false) =>
  [
    "h-9 border-y border-l px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-pink",
    isLast ? "rounded-r-lg border-r" : "border-r-0",
    active
      ? `border-accent bg-accent/15 ${ACCENT_TEXT}`
      : "border-base-content/15 bg-base-200 text-gray-400 hover:bg-base-300 hover:text-base-content",
  ].join(" ");

const CHIP_BASE =
  "flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink";
const chipClass = (active, tint) => `${CHIP_BASE} ${active ? tint.on : tint.off}`;
const CHIP_DOT = "size-1.5 shrink-0 rounded-full";
const SKY_CHIP = {
  on: "border-blue-400 bg-blue-400/20 text-blue-300",
  off: "border-blue-400/30 bg-blue-400/10 text-blue-300 hover:border-blue-400/60 hover:bg-blue-400/15",
};
// Pink stays reserved for actions, so the untranslated filter uses the accent.
const ACCENT_CHIP = {
  on: `border-accent bg-accent/20 ${ACCENT_TEXT}`,
  off: `border-accent/30 bg-accent/10 ${ACCENT_TEXT} hover:border-accent/60 hover:bg-accent/15`,
  dot: "bg-accent",
};
const AMBER_CHIP = {
  on: "border-warning bg-warning/20 text-warning",
  off: "border-warning/30 bg-warning/10 text-warning hover:border-warning/60 hover:bg-warning/15",
  dot: "bg-warning",
};
const QA_CHIP = {
  on: "border-orange-400 bg-orange-400/20 text-orange-300",
  off: "border-orange-400/30 bg-orange-400/10 text-orange-300 hover:border-orange-400/60 hover:bg-orange-400/15",
  dot: "bg-orange-400",
};

const MAX_HISTORY = 50;
const NO_HISTORY = { canUndo: false, canRedo: false };

// Below Tailwind's `lg` the side panels lie over the list instead of beside it.
const NARROW_SCREEN = "(max-width: 1023px)";

const diffRows = (prev, next) => {
  if (prev === next || prev.length !== next.length) return null;
  const changes = [];
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (
      a !== b &&
      a.key === b.key &&
      (a.translated !== b.translated || a.confirmed !== b.confirmed || a.unsynced !== b.unsynced)
    ) {
      changes.push({
        key: a.key,
        before: { translated: a.translated, confirmed: a.confirmed, unsynced: a.unsynced },
        after: { translated: b.translated, confirmed: b.confirmed, unsynced: b.unsynced },
      });
    }
  }
  return changes.length > 0 ? changes : null;
};

// The changes a finished batch of edits leaves behind: rows that ended where
// they began are dropped. Null when nothing is left.
const netChanges = (changes) => {
  const changed = [...changes.values()].filter(
    ({ before, after }) =>
      before.translated !== after.translated ||
      before.confirmed !== after.confirmed ||
      before.unsynced !== after.unsynced
  );
  return changed.length > 0 ? changed : null;
};

// Folds later changes into a batch, keeping the state each row had first.
const mergeChanges = (batch, changes) => {
  for (const change of changes) {
    const existing = batch.get(change.key);
    batch.set(change.key, existing ? { ...existing, after: change.after } : change);
  }
};

// What the browser's own undo took back of a pending batch: the way from the
// rows as they are now to the text they had before it. Null when nothing was.
const browserUndoneChanges = ({ changes, beforeBrowserUndo }) =>
  beforeBrowserUndo &&
  netChanges(
    new Map(
      [...beforeBrowserUndo].map(([key, { after }]) => [key, { key, before: changes.get(key).after, after }])
    )
  );

const applyHistoryChanges = (rows, changes, side) => {
  const byKey = new Map(changes.map((c) => [c.key, c[side]]));
  return rows.map((row) => {
    const snap = byKey.get(row.key);
    if (!snap) return row;
    return {
      ...row,
      translated: snap.translated,
      confirmed: snap.confirmed,
      unsynced: snap.unsynced,
    };
  });
};

const buildStructure = (rows) => {
  const bookFormatsSet = new Set();
  const duplicateCounts = new Map();
  for (const t of rows) {
    const fmt = bookFormatOf(t.key);
    if (fmt) bookFormatsSet.add(fmt);
    if (t.original) {
      duplicateCounts.set(t.original, (duplicateCounts.get(t.original) || 0) + 1);
    }
  }
  return { bookFormats: [...bookFormatsSet], duplicateCounts };
};

// Cache QA presence per (syntax, row object): immutable row updates mean only
// the edited row re-runs checkTranslationQA inside the stats pass.
const qaHasIssuesBySyntax = new WeakMap();
const rowHasQaIssues = (item, syntax) => {
  let byRow = qaHasIssuesBySyntax.get(syntax);
  if (!byRow) {
    byRow = new WeakMap();
    qaHasIssuesBySyntax.set(syntax, byRow);
  }
  if (byRow.has(item)) return byRow.get(item);
  const hasIssues = checkTranslationQA(item.original, item.translated, syntax, item.key).length > 0;
  byRow.set(item, hasIssues);
  return hasIssues;
};

const pickOriginalLangFile = (langFiles, sessionName, currentKeys) => {
  if (langFiles.length === 0) return null;
  if (langFiles.length === 1) return langFiles[0];
  const sepIdx = sessionName?.lastIndexOf(" · ") ?? -1;
  const preferredPath = sepIdx >= 0 ? sessionName.slice(sepIdx + 3) : null;
  if (preferredPath) {
    const exact = langFiles.find((f) => f.name === preferredPath);
    if (exact) return exact;
  }
  const keyOverlap = (file) => {
    let count = 0;
    for (const k of Object.keys(file.content)) {
      if (currentKeys.has(k)) count += 1;
    }
    return count;
  };
  const english = langFiles.filter((f) => /\/en_us\.(json|lang)$/i.test(f.name));
  const candidates = english.length > 0 ? english : langFiles;
  let best = candidates[0];
  let bestScore = keyOverlap(best);
  for (let i = 1; i < candidates.length; i += 1) {
    const score = keyOverlap(candidates[i]);
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
};

const SHORTCUTS = [
  ["Enter", "затвердити й далі"],
  ["Ctrl+↑/↓", "навігація"],
  ["F8 / Shift+F8", "наступний / попередній рядок уваги"],
  ["Ctrl+F", "пошук"],
  ["Ctrl+Shift+F", "довідник проєкту"],
  ["Ctrl+D", "шукати виділене в довіднику"],
  ["Ctrl+Z / Ctrl+Y", "скасувати / повторити"],
  ["Tab", "прийняти автопідказку"],
  ["Alt+Z/X/C", "регістр"],
  ["Alt+Q", "попередження QA"],
  ["Alt+1…9", "токен з оригіналу"],
  ["Esc", "очистити пошук / до рядка"],
];

const EditorScreen = ({
  initialTranslations,
  initialRemovedRows = [],
  session,
  modalOpen = false,
  onExportJson,
  onExportResourcePack,
  onExportClipboard,
  onHome,
}) => {
  const toast = useToast();
  const [settings, setSettings] = useState(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiState, setAiState] = useState({ running: false, done: 0, total: 0 });
  const abortRef = useRef(null);
  const bulkToastDismissRef = useRef(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const dismissBulkToast = useCallback(() => {
    const dismiss = bulkToastDismissRef.current;
    bulkToastDismissRef.current = null;
    if (typeof dismiss === "function") dismiss();
  }, []);

  useEffect(() => {
    const suggestControllers = suggestControllersRef.current;
    return () => {
      abortRef.current?.abort();
      for (const controller of suggestControllers) controller.abort();
      dismissBulkToast();
    };
  }, [dismissBulkToast]);

  const [translations, setTranslations] = useState(() =>
    initialTranslations.map((t) => ({
      key: t.key,
      original: t.original,
      translated: typeof t.translated === "string" ? t.translated : "",
      confirmed: Boolean(t.confirmed),
      unsynced: Boolean(t.unsynced),
    }))
  );
  const [structure, setStructure] = useState(() => buildStructure(translations));
  const openedTranslationsRef = useRef(translations);
  // An archive import awaits file reads, so it merges into the rows as they are
  // when the read finishes, not as they were when it started.
  const latestTranslationsRef = useRef(translations);
  useEffect(() => {
    latestTranslationsRef.current = translations;
  }, [translations]);

  // Undo/Redo history stack capped at MAX_HISTORY entries: { key, changes },
  // where `key` is the row the edit was made in, null for a bulk change.
  // historyRef avoids stale closures on rapid Ctrl+Z / Ctrl+Y presses.
  const historyRef = useRef({ past: [], future: [] });
  const [historyMeta, setHistoryMeta] = useState(NO_HISTORY);
  const manualBatchRef = useRef(null);
  const [pendingManualMeta, setPendingManualMeta] = useState(NO_HISTORY);

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: historyRef.current.past.length > 0,
      canRedo: historyRef.current.future.length > 0,
    });
  }, []);

  const pushHistory = useCallback(
    (changes, key = null) => {
      if (!changes) return;
      const entry = { key, changes };
      historyRef.current = {
        past: [...historyRef.current.past.slice(-(MAX_HISTORY - 1)), entry],
        future: [],
      };
      syncHistoryMeta();
    },
    [syncHistoryMeta]
  );

  const clearHistory = useCallback(() => {
    manualBatchRef.current = null;
    setPendingManualMeta(NO_HISTORY);
    historyRef.current = { past: [], future: [] };
    syncHistoryMeta();
  }, [syncHistoryMeta]);

  const flushManualBatch = useCallback(() => {
    const batch = manualBatchRef.current;
    if (!batch) return;
    manualBatchRef.current = null;
    setPendingManualMeta(NO_HISTORY);
    pushHistory(netChanges(batch.changes), batch.key);
    const undone = browserUndoneChanges(batch);
    if (undone) {
      // The batch cleared the redo list when it began, so this is its only entry.
      historyRef.current = { ...historyRef.current, future: [{ key: batch.key, changes: undone }] };
      syncHistoryMeta();
    }
  }, [pushHistory, syncHistoryMeta]);

  const applyDiscreteChange = useCallback(
    (transform, key = null) => {
      flushManualBatch();
      const prev = latestTranslationsRef.current;
      const next = transform(prev);
      const changes = diffRows(prev, next);
      if (!changes) return prev;
      latestTranslationsRef.current = next;
      setTranslations(next);
      pushHistory(changes, key);
      return next;
    },
    [flushManualBatch, pushHistory]
  );

  // Detected from the current lang originals, so applying a new original re-detects.
  const [detectedSyntaxIds, setDetectedSyntaxIds] = useState(() =>
    detectSyntaxExtensions(
      Object.fromEntries(translations.filter((t) => !isBookKey(t.key)).map((t) => [t.key, t.original]))
    )
  );
  const books = useMemo(() => session.books ?? [], [session.books]);
  // Book text is always the markup of its format, whatever the settings or
  // detection say; lang rows follow the settings.
  const langSyntaxIds = activeSyntaxIds(settings, detectedSyntaxIds);
  const langSyntax = getSyntax(langSyntaxIds);
  const syntaxFor = useCallback(
    (key) => {
      const format = bookFormatOf(key);
      return format ? getSyntax([format]) : langSyntax;
    },
    [langSyntax]
  );
  const wordSyntax = useMemo(
    () => getSyntax([...new Set([...langSyntax.extensions.map(({ id }) => id), ...structure.bookFormats])]),
    [langSyntax, structure.bookFormats]
  );

  const [query, setQuery] = useState("");
  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  }, [query]);
  // { key, text }: the row whose QA warning details Alt+Q has opened, and the text they were opened for.
  const [qaDetails, setQaDetails] = useState(null);
  const [regexMode, setRegexMode] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [replaceMode, setReplaceMode] = useState(false);
  const [showFillPreview, setShowFillPreview] = useState(false);
  const [replaceValue, setReplaceValue] = useState("");
  const [preserveCase, setPreserveCase] = useState(false);
  const [filterUntranslated, setFilterUntranslated] = useState(false);
  const [filterUnconfirmed, setFilterUnconfirmed] = useState(false);
  const [filterQa, setFilterQa] = useState(false);
  const [scope, setScope] = useState("all"); // "all" | "lang" | a book root
  const [selectedKey, setSelectedKey] = useState(() => translations[0]?.key ?? null);
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia(NARROW_SCREEN).matches);
  const [sidebarOpen, setSidebarOpen] = useState(!isNarrow);
  const [referenceDrawerOpen, setReferenceDrawerOpen] = useState(false);
  const sidebarToggleRef = useRef(null);
  const referenceToggleRef = useRef(null);
  const panelsRef = useRef(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsRef = useRef(null);
  const [referenceQuery, setReferenceQuery] = useState("");
  // Rows dropped from the editor by an original update. Not editable, but the
  // reference panel still finds their translations.
  const [removedRows, setRemovedRows] = useState(initialRemovedRows);
  const [suggestingKeys, setSuggestingKeys] = useState(() => new Set());
  const suggestControllersRef = useRef(new Set());
  const wordAutocompleteEnabled = settings.wordAutocompleteEnabled !== false;
  const qaEnabled = settings.qaChecksEnabled !== false;
  const effectiveFilterQa = qaEnabled && filterQa;

  useEffect(() => {
    const media = window.matchMedia(NARROW_SCREEN);
    const handleChange = () => {
      setIsNarrow(media.matches);
      if (media.matches) setSidebarOpen(false);
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  // On a narrow screen only one side panel fits at a time.
  const openSidebar = () => {
    setSidebarOpen(true);
    if (isNarrow) setReferenceDrawerOpen(false);
  };
  const openReferenceDrawer = useCallback(() => {
    setReferenceDrawerOpen(true);
    if (isNarrow) setSidebarOpen(false);
  }, [isNarrow]);

  const isPanelOverList = isNarrow && (sidebarOpen || referenceDrawerOpen);
  const closePanels = useCallback(() => {
    setSidebarOpen(false);
    setReferenceDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (!isPanelOverList) return undefined;
    const closeOnOutsidePress = (e) => {
      const ownAreas = [panelsRef, sidebarToggleRef, referenceToggleRef];
      if (ownAreas.some(({ current }) => current?.contains(e.target))) return;
      if (e.target.closest("[role='dialog'], [role='alertdialog'], .toast")) return;
      closePanels();
    };
    document.addEventListener("pointerdown", closeOnOutsidePress, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress, true);
  }, [isPanelOverList, closePanels]);

  // Debounce word autocomplete dictionary rebuild so rapid typing stays instant.
  const [deferredTranslationsForWords, setDeferredTranslationsForWords] = useState(translations);
  useEffect(() => {
    if (!wordAutocompleteEnabled) return undefined;
    const id = setTimeout(() => setDeferredTranslationsForWords(translations), 250);
    return () => clearTimeout(id);
  }, [translations, wordAutocompleteEnabled]);
  const wordAutocompleteWords = useMemo(
    () => (wordAutocompleteEnabled ? buildWordAutocompleteWords(deferredTranslationsForWords, wordSyntax) : []),
    [deferredTranslationsForWords, wordAutocompleteEnabled, wordSyntax]
  );

  const duplicateCounts = structure.duplicateCounts;

  const listRef = useRef(null);
  // Only pull focus into a row when the user navigates via keyboard, so typing
  // in the search box (or clicking elsewhere) is never interrupted.
  const focusRequestRef = useRef(true);
  const cursorPositionRef = useRef({ key: null, start: null, end: null });
  const referenceInputRef = useRef(null);
  const wordAutocompleteKeyHandlerRef = useRef(null);

  const { re: queryRe, error: queryError } = useMemo(
    () => compileQuery(query, { regex: regexMode, caseSensitive, wholeWord }),
    [query, regexMode, caseSensitive, wholeWord]
  );

  // Single-pass stats calculation (counts, char-weighted progress, QA warning set).
  const {
    confirmedCount,
    total,
    progress,
    untranslatedCount,
    unconfirmedCount,
    charTotal,
    confirmedChars,
    charProgress,
    qaCount,
    qaIssueKeys,
  } = useMemo(() => {
    let confirmed = 0;
    let totalRows = 0;
    let untranslated = 0;
    let unconfirmed = 0;
    let totalChars = 0;
    let doneChars = 0;
    const qaKeys = new Set();
    for (const t of translations) {
      if (!isTranslatable(t)) continue;
      totalRows += 1;
      const len = t.original.length;
      totalChars += len;
      const hasDraft = Boolean(t.translated.trim());
      if (!hasDraft) {
        untranslated += 1;
      } else {
        if (t.confirmed) {
          confirmed += 1;
          doneChars += len;
        } else {
          unconfirmed += 1;
        }
        if (qaEnabled && rowHasQaIssues(t, syntaxFor(t.key))) {
          qaKeys.add(t.key);
        }
      }
    }
    return {
      confirmedCount: confirmed,
      total: totalRows,
      progress: totalRows ? Math.floor((confirmed / totalRows) * 100) : 0,
      untranslatedCount: untranslated,
      unconfirmedCount: unconfirmed,
      charTotal: totalChars,
      confirmedChars: doneChars,
      charProgress: totalChars ? Math.floor((doneChars / totalChars) * 100) : 0,
      qaCount: qaKeys.size,
      qaIssueKeys: qaKeys,
    };
  }, [translations, qaEnabled, syntaxFor]);

  const rewardsEnabled = settings.rewardsEnabled !== false;
  const { unlockedLevel, celebratingLevel, queuedCount, dismiss, dismissAll } = useLevelUps(
    levelForProgress(confirmedCount, total),
    rewardsEnabled
  );
  const rewardClasses = rewardsEnabled
    ? [5, 6, 10, 14, 27].filter((n) => unlockedLevel >= n).map((n) => `rw-p${n}`).join(" ")
    : "";
  const { stolenKey, returnRow } = useGooseEvent({
    translations,
    selectedKey,
    active: rewardsEnabled && unlockedLevel >= GOOSE_MIN_LEVEL,
  });

  const filtered = useMemo(() => {
    const statusActive = filterUntranslated || filterUnconfirmed || effectiveFilterQa;
    const result = [];
    translations.forEach((item, originalIndex) => {
      if (item.key === stolenKey) return;
      const matchesQuery = queryError ? false : !queryRe || itemMatches(item, queryRe);
      const empty = !item.translated.trim();
      const translatable = isTranslatable(item);
      const matchesStatus =
        !statusActive ||
        (filterUntranslated && empty && translatable) ||
        (filterUnconfirmed && !empty && !item.confirmed && translatable) ||
        (effectiveFilterQa && qaIssueKeys.has(item.key));
      const passes = matchesQuery && matchesStatus && rowInScope(item.key, scope);
      // The selected row is pinned into view even when it fails the query or
      // status filter, so the row being edited never vanishes mid-work.
      const pinned = !passes && item.key === selectedKey;
      if (passes || pinned) result.push({ ...item, originalIndex, pinned });
    });
    return result;
  }, [
    translations,
    queryRe,
    queryError,
    filterUntranslated,
    filterUnconfirmed,
    effectiveFilterQa,
    qaIssueKeys,
    scope,
    selectedKey,
    stolenKey,
  ]);

  // Rows the status filter hides even though they match the search query —
  // surfaced as a banner so a filtered-out search is never a dead end.
  const hiddenMatches = useMemo(() => {
    if (!queryRe || queryError) return 0;
    if (!(filterUntranslated || filterUnconfirmed || effectiveFilterQa)) return 0;
    if (filtered.some((item) => !item.pinned)) return 0;
    return translations.filter((t) => rowInScope(t.key, scope) && itemMatches(t, queryRe)).length;
  }, [translations, queryRe, queryError, filterUntranslated, filterUnconfirmed, effectiveFilterQa, scope, filtered]);

  const shownCount = useMemo(() => filtered.filter((item) => !item.pinned).length, [filtered]);
  // Only the pinned row is left in the list, which must not read as a match.
  const isSearchEmpty = Boolean(queryRe) && shownCount === 0 && hiddenMatches === 0;

  const bulkConfirmCandidates = useMemo(
    () =>
      filtered.filter(
        (item) => !item.pinned && isTranslatable(item) && item.translated.trim() && !item.confirmed
      ),
    [filtered]
  );

  // Derive the effective selection so it stays valid when the filtered set
  // changes, without needing an effect to reconcile state.
  const rawIndex = useMemo(
    () => filtered.findIndex((item) => item.key === selectedKey),
    [filtered, selectedKey]
  );
  const activeIndex = rawIndex >= 0 ? rawIndex : filtered.length > 0 ? 0 : -1;
  const activeKey = activeIndex >= 0 ? filtered[activeIndex].key : null;
  // Warning details stay open only while the row's text is unchanged, so any edit or fix hides them.
  const activeItem = activeIndex >= 0 ? filtered[activeIndex] : null;
  const qaDetailsVisible = Boolean(
    qaDetails && activeItem && qaDetails.key === activeItem.key && qaDetails.text === activeItem.translated
  );

  // Used where the row may already be selected, so the row itself has nothing to react to.
  const focusTranslationField = useCallback((key) => {
    focusRequestRef.current = true;
    requestAnimationFrame(() => {
      const field = document.querySelector(`textarea[data-role="translation"][data-key="${CSS.escape(key)}"]`);
      // A row scrolled out of the list takes the focus itself once it is rendered.
      if (!field) return;
      field.focus();
      focusRequestRef.current = false;
    });
  }, []);

  const showHistoryChange = useCallback(
    ({ key, changes }, focusField) => {
      const isActiveRowChanged = changes.some((change) => change.key === activeKey);
      const target = isActiveRowChanged ? activeKey : (key ?? changes[0].key);
      setSelectedKey(target);
      if (focusField) {
        if (isActiveRowChanged) listRef.current?.scrollToRow({ index: activeIndex, align: "smart" });
        focusTranslationField(target);
      } else {
        focusRequestRef.current = false;
      }
    },
    [activeKey, activeIndex, focusTranslationField]
  );

  // Both report whether there was anything to undo or redo. The shortcut asks for
  // focus in the changed row; the toolbar buttons leave it where it is.
  const undo = useCallback(
    ({ focusField = false } = {}) => {
      const batch = manualBatchRef.current;
      if (historyRef.current.past.length === 0 && !(batch && netChanges(batch.changes))) return false;
      flushManualBatch();
      const { past, future } = historyRef.current;
      const entry = past[past.length - 1];
      const next = applyHistoryChanges(latestTranslationsRef.current, entry.changes, "before");
      latestTranslationsRef.current = next;
      setTranslations(next);
      historyRef.current = { past: past.slice(0, -1), future: [entry, ...future] };
      syncHistoryMeta();
      showHistoryChange(entry, focusField);
      return true;
    },
    [flushManualBatch, syncHistoryMeta, showHistoryChange]
  );

  const redo = useCallback(
    ({ focusField = false } = {}) => {
      flushManualBatch();
      const { past, future } = historyRef.current;
      if (future.length === 0) return false;
      const [entry] = future;
      const next = applyHistoryChanges(latestTranslationsRef.current, entry.changes, "after");
      latestTranslationsRef.current = next;
      setTranslations(next);
      historyRef.current = { past: [...past, entry], future: future.slice(1) };
      syncHistoryMeta();
      showHistoryChange(entry, focusField);
      return true;
    },
    [flushManualBatch, syncHistoryMeta, showHistoryChange]
  );

  // The browser's own undo is finer than the editor's, so it keeps the typing
  // that is still pending. Programmatic changes flush the batch, so a pending
  // one always comes from input events. It is lost with the field itself, which
  // leaves the page when its row is scrolled away.
  const isBrowserUndoActive = (field, isUndo) => {
    const batch = manualBatchRef.current;
    if (batch?.field !== field) return false;
    // Text back at its start by hand, not by undo, can still be brought back.
    const hasTypingLeft = isUndo && !batch.beforeBrowserUndo;
    return hasTypingLeft || field.value !== batch.changes.get(batch.key).before.translated;
  };

  // With the editor's history run out, the browser may still hold steps that no
  // longer fit the text. They are of use only while a batch is pending, to bring
  // back text the user deleted by hand.
  const isBrowserUndoStale = () => {
    const batch = manualBatchRef.current;
    if (batch) return Boolean(batch.beforeBrowserUndo);
    const { past, future } = historyRef.current;
    return past.length > 0 || future.length > 0;
  };

  // Persist progress to this session's slot, debounced so rapid typing does
  // not hammer localStorage. Merely opening a session saves nothing, so it
  // keeps its place in the recent list. Leaving the editor flushes a pending
  // save so the last edit survives.
  const quotaWarnedRef = useRef(false);
  const pendingSaveRef = useRef(null);
  useEffect(() => {
    if (translations === openedTranslationsRef.current) return;
    const save = () => {
      pendingSaveRef.current = null;
      const { saved, dropped, outOfSpace } = saveSession({ ...session, translations });
      setSaveFailed(!saved);
      if (!saved && !quotaWarnedRef.current) {
        quotaWarnedRef.current = true;
        toast("Не вдалося зберегти сесію: вичерпано сховище браузера.", "warning");
      }
      if (dropped.length > 0) {
        const reason = outOfSpace
          ? "Бракує місця в браузері"
          : `Зберігаються лише ${MAX_SESSIONS} останніх сесій`;
        toast(`${reason}, тому видалено: ${dropped.map((name) => `«${name}»`).join(", ")}.`, "warning");
      }
    };
    pendingSaveRef.current = save;
    const id = setTimeout(save, 400);
    return () => clearTimeout(id);
  }, [session, translations, toast]);
  useEffect(() => () => pendingSaveRef.current?.(), []);
  // The home screen reads the sessions before this screen unmounts.
  const handleHome = () => {
    pendingSaveRef.current?.();
    onHome();
  };

  useEffect(() => {
    if (!aiState.running && !saveFailed) return undefined;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [aiState.running, saveFailed]);

  // Scroll the selected row into view.
  useEffect(() => {
    if (listRef.current && activeIndex >= 0) {
      listRef.current.scrollToRow({ index: activeIndex, align: "smart" });
    }
  }, [activeIndex]);

  const move = useCallback(
    (delta) => {
      if (filtered.length === 0) return;
      flushManualBatch();
      const base = activeIndex >= 0 ? activeIndex : 0;
      const next = Math.min(Math.max(base + delta, 0), filtered.length - 1);
      focusRequestRef.current = true;
      setSelectedKey(filtered[next].key);
    },
    [filtered, activeIndex, flushManualBatch]
  );

  const isAttentionItem = useCallback(
    (item) => {
      if (!isTranslatable(item)) return false;
      if (!item.translated.trim()) return true;
      if (!item.confirmed) return true;
      return qaEnabled && qaIssueKeys.has(item.key);
    },
    [qaEnabled, qaIssueKeys]
  );

  const hasAttentionRows = useMemo(
    () => filtered.some(isAttentionItem),
    [filtered, isAttentionItem]
  );

  const jumpToAttention = useCallback(
    (direction) => {
      if (filtered.length === 0) {
        toast("Немає рядків, що потребують уваги.", "info");
        return;
      }
      const start = activeIndex >= 0 ? activeIndex : 0;
      for (let step = 1; step <= filtered.length; step += 1) {
        const idx = (start + step * direction + filtered.length) % filtered.length;
        const candidate = filtered[idx];
        if (isAttentionItem(candidate)) {
          if (idx === activeIndex) {
            toast("Це єдиний рядок, що потребує уваги.", "info");
            return;
          }
          flushManualBatch();
          focusRequestRef.current = true;
          setSelectedKey(candidate.key);
          return;
        }
      }
      toast("Немає рядків, що потребують уваги.", "info");
    },
    [filtered, activeIndex, isAttentionItem, flushManualBatch, toast]
  );

  useEffect(() => {
    const handleKeyDown = (e) => {
      // Dialogs and level-up screen own the keyboard: editor shortcuts must not fire behind them.
      if (modalOpen || settingsOpen || confirmDialog || celebratingLevel) return;

      // Escape closes the shortcut popover and goes no further, so it does not also run the editor's Esc handling.
      if (shortcutsOpen && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setShortcutsOpen(false);
        return;
      }

      const active = document.activeElement;
      const isTranslationField = active?.dataset?.role === "translation";
      const inEditable = active?.tagName === "TEXTAREA" || active?.tagName === "INPUT";
      const inDialog = Boolean(active?.closest?.("dialog, [role='dialog'], [role='alertdialog']"));
      const inReferenceDrawer = Boolean(
        active?.closest?.('[data-reference-drawer="true"]') || active === referenceInputRef.current
      );

      if (e.key === "F8" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        jumpToAttention(e.shiftKey ? -1 : 1);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && (isTranslationField || !inEditable)) {
        const isZ = matchesKey(e, "KeyZ", "z", "я", 90);
        const isUndo = isZ && !e.shiftKey;
        const isRedo = isZ ? e.shiftKey : matchesKey(e, "KeyY", "y", "н", 89);
        if (isUndo || isRedo) {
          if (isTranslationField && isBrowserUndoActive(active, isUndo)) return;
          const isDone = (isUndo ? undo : redo)({ focusField: true });
          if (isDone || isBrowserUndoStale()) e.preventDefault();
          return;
        }
      }

      const caseAction = getCaseShortcutAction(e);
      if (caseAction) {
        e.preventDefault();
        e.stopPropagation();
        const isOtherEditable = inEditable && !isTranslationField;
        if (isOtherEditable) return;

        const targetItem = activeIndex >= 0 ? filtered[activeIndex] : null;
        if (!targetItem) return;

        const el = isTranslationField
          ? active
          : document.querySelector(
              `textarea[data-role="translation"][data-key="${CSS.escape(targetItem.key)}"]`
            );
        const currentText = el ? el.value : targetItem.translated;
        const savedPos =
          cursorPositionRef.current?.key === targetItem.key ? cursorPositionRef.current : null;
        const selStart = el ? el.selectionStart : (savedPos?.start ?? currentText.length);
        const selEnd = el ? el.selectionEnd : (savedPos?.end ?? selStart);

        const { value, selectionStart, selectionEnd, changed } = applyCaseShortcut(
          currentText,
          selStart,
          selEnd,
          caseAction,
          syntaxFor(targetItem.key)
        );
        cursorPositionRef.current = {
          key: targetItem.key,
          start: selectionStart,
          end: selectionEnd,
        };
        if (changed) {
          applyDiscreteChange((prev) =>
            updateTranslation(prev, targetItem.originalIndex, value, {
              syncIdenticalTranslations: settings.syncIdenticalTranslations,
              unconfirmOnEdit: settings.unconfirmOnEdit,
            }),
            targetItem.key
          );
        }
        requestAnimationFrame(() => {
          const targetEl = document.querySelector(
            `textarea[data-role="translation"][data-key="${CSS.escape(targetItem.key)}"]`
          );
          if (targetEl) {
            targetEl.focus();
            targetEl.setSelectionRange(selectionStart, selectionEnd);
          }
        });
        return;
      }

      // Alt+Q: first press shows the active row's QA details, second press applies its fixes.
      if (isQaShortcut(e)) {
        e.preventDefault();
        const item = activeItem;
        if (!item || settings.qaChecksEnabled === false) return;
        const issues = checkTranslationQA(item.original, item.translated, syntaxFor(item.key), item.key);
        if (issues.length === 0) return;
        if (!qaDetailsVisible) {
          setQaDetails({ key: item.key, text: item.translated });
          return;
        }
        const fixed = issues.reduce(
          (text, issue) => (typeof issue.fix === "function" ? issue.fix(text) : text),
          item.translated
        );
        setQaDetails(null);
        if (fixed !== item.translated) {
          applyDiscreteChange((prev) =>
            updateTranslation(prev, item.originalIndex, fixed, {
              syncIdenticalTranslations: settings.syncIdenticalTranslations,
              unconfirmOnEdit: settings.unconfirmOnEdit,
            }),
            item.key
          );
        }
        return;
      }

      // Alt+1…9 inserts the Nth token of the focused row's original at the caret.
      const tokenIndex = getTokenShortcutIndex(e);
      if (tokenIndex !== null && isTranslationField) {
        e.preventDefault();
        const item = filtered.find((row) => row.key === active.dataset.key);
        const token = item && extractTokens(item.original, syntaxFor(item.key))[tokenIndex - 1];
        if (!token) return;
        const next = active.value.slice(0, active.selectionStart) + token.value + active.value.slice(active.selectionEnd);
        const caret = active.selectionStart + token.value.length;
        cursorPositionRef.current = { key: item.key, start: caret, end: caret };
        applyDiscreteChange((prev) =>
          updateTranslation(prev, item.originalIndex, next, {
            syncIdenticalTranslations: settings.syncIdenticalTranslations,
            unconfirmOnEdit: settings.unconfirmOnEdit,
          }),
          item.key
        );
        requestAnimationFrame(() => {
          const el = document.querySelector(
            `textarea[data-role="translation"][data-key="${CSS.escape(item.key)}"]`
          );
          el?.focus();
          el?.setSelectionRange(caret, caret);
        });
        return;
      }

      if (
        isTranslationField &&
        wordAutocompleteKeyHandlerRef.current?.key === active.dataset.key &&
        wordAutocompleteKeyHandlerRef.current.handle(e)
      ) {
        return;
      }

      // Ctrl/Cmd + Shift + F toggles or focuses the independent project reference panel
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "F" || e.code === "KeyF" || e.key === "f")) {
        e.preventDefault();
        if (!referenceDrawerOpen) {
          openReferenceDrawer();
        } else if (!referenceInputRef.current || document.activeElement === referenceInputRef.current) {
          setReferenceDrawerOpen(false);
        } else {
          referenceInputRef.current?.focus();
        }
        return;
      }

      // Ctrl/Cmd + F opens the in-app search instead of the browser's find,
      // carrying the current text selection (key, original or translation)
      // into the search field. Focus moves to search only if enabled in settings.
      // Ctrl/Cmd + D does the same for the reference panel: the selection becomes
      // its query and the panel takes focus.
      if (isReferenceSearchShortcut(e)) {
        e.preventDefault();
        const selected = getSelectedText(active);
        if (selected) setReferenceQuery(selected);
        openReferenceDrawer();
        referenceInputRef.current?.focus();
        return;
      }

      if (isFindShortcut(e)) {
        const selected = getSelectedText(active);

        if (selected) {
          e.preventDefault();
          setQuery(selected);
          if (settings.focusSearchOnFind) {
            const searchInput = document.getElementById("translation-search");
            searchInput?.focus();
            searchInput?.select();
          }
          return;
        }

        if (settings.focusSearchOnFind) {
          e.preventDefault();
          const searchInput = document.getElementById("translation-search");
          searchInput?.focus();
          searchInput?.select();
          return;
        }
        return;
      }

      // Escape inside a dialog or the project reference drawer belongs to them.
      if (e.key === "Escape") {
        // Only a field outside the panel keeps Escape to itself.
        if (isPanelOverList && !inDialog && (panelsRef.current?.contains(active) || !inEditable)) {
          // The reference search field clears its query first.
          if (active === referenceInputRef.current && referenceQuery) return;
          e.preventDefault();
          e.stopPropagation();
          (sidebarOpen ? sidebarToggleRef : referenceToggleRef).current?.focus();
          closePanels();
          return;
        }
        if (inDialog || inReferenceDrawer) return;
        if (queryRef.current) {
          e.preventDefault();
          setQuery("");
          if (isTranslationField && active) {
            focusRequestRef.current = true;
            cursorPositionRef.current = {
              key: activeKey,
              start: active.selectionStart,
              end: active.selectionEnd,
            };
            requestAnimationFrame(() => {
              const el = document.querySelector(
                `textarea[data-role="translation"][data-key="${CSS.escape(activeKey)}"]`
              );
              if (el) {
                el.focus();
                if (cursorPositionRef.current?.start != null) {
                  el.setSelectionRange(
                    cursorPositionRef.current.start,
                    cursorPositionRef.current.end
                  );
                }
              }
            });
          }
          return;
        }

        // Esc outside a field (or with focus on body) returns focus to the last working row.
        if (!isTranslationField && activeKey && !referenceDrawerOpen) {
          e.preventDefault();
          focusRequestRef.current = true;
          listRef.current?.scrollToRow({ index: activeIndex, align: "smart" });
          requestAnimationFrame(() => {
            document
              .querySelector(`textarea[data-role="translation"][data-key="${CSS.escape(activeKey)}"]`)
              ?.focus();
          });
          return;
        }
      }

      // Enter (without Shift) inside a translation field confirms the current
      // entry (when non-empty) and advances to the next one.
      if (e.key === "Enter" && !e.shiftKey && isTranslationField) {
        e.preventDefault();
        if (activeKey) {
          applyDiscreteChange((prev) =>
            confirmTranslation(prev, activeKey, {
              syncIdenticalTranslations: settings.syncIdenticalTranslations,
              toggle: false,
            }),
            activeKey
          );
        }
        move(1);
        return;
      }

      // Ctrl/Cmd + Arrow navigates even while typing.
      if ((e.ctrlKey || e.metaKey) && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        move(e.key === "ArrowDown" ? 1 : -1);
        return;
      }

      // If focus fell to <body> (the focused row was scrolled out of the
      // virtualized window), a printable key scrolls back and refocuses,
      // restoring the caret position.
      if (
        active === document.body &&
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        activeIndex >= 0 &&
        activeKey
      ) {
        e.preventDefault();
        focusRequestRef.current = true;
        listRef.current?.scrollToRow({ index: activeIndex, align: "smart" });
        requestAnimationFrame(() => {
          const el = document.querySelector(
            `textarea[data-role="translation"][data-key="${CSS.escape(activeKey)}"]`
          );
          if (el) {
            el.focus();
            if (
              cursorPositionRef.current?.key === activeKey &&
              cursorPositionRef.current.start != null
            ) {
              el.setSelectionRange(
                cursorPositionRef.current.start,
                cursorPositionRef.current.end
              );
            }
          }
        });
        return;
      }

      // Plain arrows navigate only when focus is not in an editable field.
      if (!inEditable && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        move(e.key === "ArrowDown" ? 1 : -1);
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [
    move,
    jumpToAttention,
    undo,
    redo,
    applyDiscreteChange,
    modalOpen,
    settingsOpen,
    confirmDialog,
    celebratingLevel,
    shortcutsOpen,
    activeKey,
    activeIndex,
    filtered,
    settings.focusSearchOnFind,
    settings.syncIdenticalTranslations,
    settings.unconfirmOnEdit,
    settings.qaChecksEnabled,
    syntaxFor,
    referenceDrawerOpen,
    openReferenceDrawer,
    isPanelOverList,
    sidebarOpen,
    closePanels,
    referenceQuery,
    activeItem,
    qaDetailsVisible,
    qaDetails,
  ]);

  useEffect(() => {
    if (!shortcutsOpen) return;
    const closeOnOutsidePress = (e) => {
      if (!shortcutsRef.current?.contains(e.target)) setShortcutsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress, true);
  }, [shortcutsOpen]);

  // Manual edits optionally drop the confirmed mark and coalesce per active row
  // inside the Undo/Redo history stack.
  const handleTranslationChange = useCallback(
    (index, newValue, { target: field, inputType }) => {
      const prev = latestTranslationsRef.current;
      const target = prev[index];
      if (!target) return;
      if (manualBatchRef.current && manualBatchRef.current.key !== target.key) {
        flushManualBatch();
      }
      const next = updateTranslation(prev, index, newValue, {
        syncIdenticalTranslations: settings.syncIdenticalTranslations,
        unconfirmOnEdit: settings.unconfirmOnEdit,
      });
      const changes = diffRows(prev, next);
      if (!changes) return;
      latestTranslationsRef.current = next;
      setTranslations(next);

      if (!manualBatchRef.current) {
        manualBatchRef.current = {
          key: target.key,
          field,
          changes: new Map(),
          beforeBrowserUndo: null,
          isDeletedByHand: false,
        };
        // Redoing over a new edit would bring back text it was not based on.
        historyRef.current = { ...historyRef.current, future: [] };
        syncHistoryMeta();
      }
      const batch = manualBatchRef.current;
      // An undo from the context menu can open a batch, which then has nothing to restore.
      if (inputType === "historyUndo" && batch.changes.size > 0) {
        const current = batch.changes.get(batch.key);
        if (!batch.beforeBrowserUndo) {
          batch.isDeletedByHand = current.after.translated === current.before.translated;
        }
        // Undoing a deletion first brings the text back, so redo must restore the
        // fullest text on the way, not the empty end of the batch.
        const undoneText = batch.beforeBrowserUndo?.get(batch.key).after.translated;
        const isFuller = batch.isDeletedByHand && current.after.translated.length > undoneText?.length;
        if (!batch.beforeBrowserUndo || isFuller) batch.beforeBrowserUndo = new Map(batch.changes);
      } else if (inputType !== "historyRedo") {
        batch.beforeBrowserUndo = null;
      }
      mergeChanges(batch.changes, changes);
      const isAllRedone = inputType === "historyRedo" && !browserUndoneChanges(batch);
      if (isAllRedone) batch.beforeBrowserUndo = null;
      setPendingManualMeta({
        canUndo: netChanges(batch.changes) !== null,
        canRedo: Boolean(browserUndoneChanges(batch)),
      });
    },
    [settings.unconfirmOnEdit, settings.syncIdenticalTranslations, flushManualBatch, syncHistoryMeta]
  );

  // Inserted tokens, QA fixes, accepted hints: each is an undo step of its own.
  const handleTranslationReplace = useCallback(
    (index, newValue) => {
      applyDiscreteChange(
        (prev) =>
          updateTranslation(prev, index, newValue, {
            syncIdenticalTranslations: settings.syncIdenticalTranslations,
            unconfirmOnEdit: settings.unconfirmOnEdit,
          }),
        latestTranslationsRef.current[index]?.key
      );
    },
    [settings.unconfirmOnEdit, settings.syncIdenticalTranslations, applyDiscreteChange]
  );

  const handleSelect = useCallback(
    (key) => {
      if (manualBatchRef.current && manualBatchRef.current.key !== key) {
        flushManualBatch();
      }
      setSelectedKey(key);
      focusRequestRef.current = true;
      cursorPositionRef.current = { key, start: null, end: null };
      if (!window.getSelection()?.toString()) {
        const el = document.querySelector(
          `textarea[data-role="translation"][data-key="${CSS.escape(key)}"]`
        );
        el?.focus();
      }
    },
    [flushManualBatch]
  );

  const handleConfirmToggle = useCallback(
    (key) => {
      applyDiscreteChange((prev) =>
        confirmTranslation(prev, key, {
          syncIdenticalTranslations: settings.syncIdenticalTranslations,
          toggle: true,
        }),
        key
      );
    },
    [settings.syncIdenticalTranslations, applyDiscreteChange]
  );

  const handleToggleSync = useCallback(
    ({ key, original }) => {
      applyDiscreteChange((prev) => toggleGroupSync(prev, original), key);
    },
    [applyDiscreteChange]
  );

  const handleSuggest = useCallback(
    async (item) => {
      if (!hasApiKey(settings)) {
        toast("Вкажіть API ключ у налаштуваннях для автоматичного перекладу.", "warning");
        setSettingsOpen(true);
        return;
      }
      const { key, original, translated } = item;
      const controller = new AbortController();
      suggestControllersRef.current.add(controller);
      setSuggestingKeys((prev) => new Set(prev).add(key));
      try {
        const suggestion = await translateSingle(original, settings, {
          syntax: syntaxFor(key),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!suggestion?.trim()) {
          toast("Сервіс не повернув переклад.", "warning");
          return;
        }
        // The rows may have been edited or replaced while the request ran.
        const index = latestTranslationsRef.current.findIndex((t) => t.key === key);
        const row = latestTranslationsRef.current[index];
        if (row?.original !== original || row.translated !== translated) {
          toast("Рядок змінився, поки готувався переклад, тому його не застосовано.", "warning");
          return;
        }
        handleTranslationReplace(index, suggestion);
        toast("Переклад застосовано!", "success");
      } catch (err) {
        if (controller.signal.aborted) return;
        toast(err.message || "Не вдалося отримати переклад.", "error");
      } finally {
        suggestControllersRef.current.delete(controller);
        setSuggestingKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [settings, syntaxFor, toast, handleTranslationReplace]
  );

  const handleNavigateFromDrawer = useCallback(
    (key) => {
      // Clear search, filters and scope so the target row is guaranteed to be listed
      flushManualBatch();
      setQuery("");
      setFilterUntranslated(false);
      setFilterUnconfirmed(false);
      setFilterQa(false);
      setScope("all");
      setSelectedKey(key);
      if (isNarrow) closePanels();
      focusTranslationField(key);
    },
    [flushManualBatch, isNarrow, closePanels, focusTranslationField]
  );

  const replaceOptions = useMemo(
    () => ({ regex: regexMode, caseSensitive, wholeWord, preserveCase, syntax: wordSyntax }),
    [regexMode, caseSensitive, wholeWord, preserveCase, wordSyntax]
  );

  const syncIdenticalTranslations = settings.syncIdenticalTranslations !== false;

  // Bulk replacements touch the rows the list shows (a scope or status filter
  // the user set narrows the edit too) and the synced groups they reach.
  // The pinned row is the one being edited and gets no preview, and the
  // goose's row is off the list, so neither changes as a follower.
  const bulkExcludedKeys = useMemo(
    () => [...filtered.filter((item) => item.pinned).map((item) => item.key), ...(stolenKey ? [stolenKey] : [])],
    [filtered, stolenKey]
  );
  const planBulk = useCallback(
    (plan) =>
      planWithSyncedFollowers(filtered, translations, plan, {
        syncIdenticalTranslations,
        excludeKeys: bulkExcludedKeys,
      }),
    [filtered, translations, syncIdenticalTranslations, bulkExcludedKeys]
  );

  const originalFills = useMemo(
    () =>
      replaceMode && queryRe
        ? planBulk((rows) => planOriginalFill(rows, query, replaceValue, replaceOptions))
        : new Map(),
    [replaceMode, queryRe, planBulk, query, replaceValue, replaceOptions]
  );

  const replacePreview = useMemo(
    () =>
      replaceMode && queryRe
        ? { query, replacement: replaceValue, options: replaceOptions, showFill: showFillPreview }
        : null,
    [replaceMode, queryRe, query, replaceValue, replaceOptions, showFillPreview]
  );

  const showUndoToast = useCallback(
    (message, undo) => {
      dismissBulkToast();
      const dismiss = toast(message, "success", 10000, {
        label: "Скасувати",
        onClick: () => applyDiscreteChange((prev) => revertBulkEdit(prev, undo)),
      });
      bulkToastDismissRef.current = typeof dismiss === "function" ? dismiss : null;
    },
    [dismissBulkToast, toast, applyDiscreteChange]
  );

  const applyBulkWithUndo = useCallback(
    (edits, { unconfirm, doneMessage }) => {
      let undo = [];
      applyDiscreteChange((prev) => {
        const result = applyBulkEdit(prev, edits, { unconfirm });
        undo = result.undo;
        return result.next;
      });
      if (undo.length > 0) {
        showUndoToast(doneMessage(undo.length), undo);
      }
    },
    [applyDiscreteChange, showUndoToast]
  );

  const handleRequestBulkConfirm = useCallback(() => {
    const count = bulkConfirmCandidates.length;
    if (count === 0) {
      toast("У поточному списку немає заповнених незатверджених рядків.", "info");
      return;
    }
    const targetKeys = new Set(bulkConfirmCandidates.map((r) => r.key));
    setConfirmDialog({
      title: "Затвердити рядки",
      message: `Позначити як затверджені всі заповнені незатверджені рядки у поточному списку (${count})?`,
      confirmLabel: "Затвердити",
      onConfirm: () => {
        setConfirmDialog(null);
        let undo = [];
        applyDiscreteChange((prev) => {
          const nextUndo = [];
          const next = prev.map((t) => {
            if (!targetKeys.has(t.key) || !t.translated.trim() || t.confirmed) return t;
            nextUndo.push({
              key: t.key,
              translated: t.translated,
              confirmed: t.confirmed,
              applied: t.translated,
              appliedConfirmed: true,
            });
            return { ...t, confirmed: true };
          });
          undo = nextUndo;
          return next;
        });
        if (undo.length > 0) {
          showUndoToast(`Затверджено рядків: ${undo.length}.`, undo);
        }
      },
    });
  }, [bulkConfirmCandidates, toast, applyDiscreteChange, showUndoToast]);

  const handleReplaceAll = useCallback(() => {
    if (!queryRe) return;
    const edits = planBulk((rows) => planReplaceAll(rows, query, replaceValue, replaceOptions));
    if (edits.size === 0) {
      toast("Збігів у перекладах не знайдено.", "info");
      return;
    }
    applyBulkWithUndo(edits, {
      unconfirm: false,
      doneMessage: (count) => `Замінено у рядках: ${count}.`,
    });
  }, [queryRe, planBulk, query, replaceValue, replaceOptions, toast, applyBulkWithUndo]);

  const handleFillFromOriginal = useCallback(() => {
    if (originalFills.size === 0) {
      toast("Порожніх рядків зі збігом в оригіналі не знайдено.", "info");
      return;
    }
    applyBulkWithUndo(originalFills, {
      unconfirm: true,
      doneMessage: (count) => `Заповнено з оригіналу рядків: ${count}.`,
    });
  }, [originalFills, toast, applyBulkWithUndo]);

  const handleReplaceOne = useCallback(() => {
    if (!queryRe || filtered.length === 0) return;
    const start = activeIndex >= 0 ? activeIndex : 0;
    for (let step = 0; step < filtered.length; step++) {
      const i = (start + step) % filtered.length;
      const item = filtered[i];
      if (item.pinned || !translationMatches(item, queryRe)) continue;
      // Planned like "Replace all", so each synced follower is replaced in its own text.
      applyDiscreteChange((prev) => {
        const row = prev.find((t) => t.key === item.key);
        if (!row) return prev;
        const replaceRows = (rows) => planReplaceAll(rows, query, replaceValue, replaceOptions);
        const edits = planWithSyncedFollowers([row], prev, replaceRows, {
          syncIdenticalTranslations,
          excludeKeys: bulkExcludedKeys,
        });
        return applyBulkEdit(prev, edits).next;
      }, item.key);
      // Move the selection to the next row whose translation also matches.
      for (let ahead = 1; ahead < filtered.length; ahead++) {
        const j = (i + ahead) % filtered.length;
        if (!filtered[j].pinned && translationMatches(filtered[j], queryRe)) {
          setSelectedKey(filtered[j].key);
          break;
        }
      }
      return;
    }
    toast("Збігів у перекладах не знайдено.", "info");
  }, [
    queryRe,
    filtered,
    activeIndex,
    query,
    replaceValue,
    replaceOptions,
    syncIdenticalTranslations,
    bulkExcludedKeys,
    applyDiscreteChange,
    toast,
  ]);

  const handleDefinition = useCallback(
    (item) => {
      const draft = item.translated.trim();
      const input = draft
        ? buildSearchPrompt(settings.searchPrompts.correct, { original: item.original, translation: draft })
        : buildSearchPrompt(settings.searchPrompts.translate, { original: item.original });
      window.open(`https://www.google.com/search?q=${encodeURIComponent(input)}&udm=50`, "_blank");
    },
    [settings.searchPrompts.correct, settings.searchPrompts.translate]
  );

  const handleLoadLangFile = useCallback(
    (loaded) => {
      let applied = 0;
      let skipped = 0;
      applyDiscreteChange((prev) => {
        const result = mergeLangFile(prev, loaded, {
          skipIdentical: settings.skipIdenticalImport,
          confirmImported: settings.confirmImport,
          skipApproved: settings.skipApprovedImport,
        });
        applied = result.applied;
        skipped = result.skipped;
        return result.next;
      });
      return { applied, skipped };
    },
    [applyDiscreteChange, settings.skipIdenticalImport, settings.confirmImport, settings.skipApprovedImport]
  );

  const handleLoadArchive = async (file) => {
    const zip = await JSZip.loadAsync(file);
    const language = session.pack.language;
    const paths = collectTranslationFiles(Object.keys(zip.files), language);
    const files = Object.fromEntries(
      await Promise.all(paths.map(async (path) => [path, await zip.file(path).async("string")]))
    );
    const sources = await loadBookSources(session.id);
    const { values, skippedPageCount } = await translationsFromArchive({
      files,
      language,
      rows: latestTranslationsRef.current,
      sources,
    });
    return { ...handleLoadLangFile(values), skippedPageCount };
  };

  const applyOriginal = useCallback(
    (newOriginal) => {
      const { next, removed, stats } = applyNewLangOriginal(latestTranslationsRef.current, newOriginal);
      const nextKeys = new Set(Object.keys(newOriginal));
      dismissBulkToast();
      clearHistory();
      latestTranslationsRef.current = next;
      setTranslations(next);
      setStructure(buildStructure(next));
      setDetectedSyntaxIds(detectSyntaxExtensions(newOriginal));
      // Earlier removals that came back in this original are back in the editor,
      // so they leave the reference panel.
      setRemovedRows((prev) => [...prev.filter((r) => !nextKeys.has(r.key)), ...removed]);
      toast(describeOriginalUpdate(stats), "success");
    },
    [dismissBulkToast, clearHistory, toast]
  );

  // Replacing the rows cannot be undone, so content that is probably not this
  // project's original is refused or confirmed first.
  const handleApplyNewOriginal = useCallback(
    (newOriginal, noRowsMessage = NO_ROWS_IN_FILE) => {
      if (!Object.values(newOriginal).some((text) => String(text).trim())) {
        toast(noRowsMessage, "warning");
        return;
      }
      const langRows = latestTranslationsRef.current.filter(({ key }) => !isBookKey(key));
      if (langRows.length === 0 || langRows.some(({ key }) => Object.hasOwn(newOriginal, key))) {
        applyOriginal(newOriginal);
        return;
      }
      setConfirmDialog({
        title: "Замінити оригінал?",
        message: "Жоден ключ не збігається з проєктом. Усі поточні рядки буде замінено.",
        confirmLabel: "Замінити",
        tone: "error",
        onConfirm: () => {
          setConfirmDialog(null);
          applyOriginal(newOriginal);
        },
      });
    },
    [applyOriginal, toast]
  );

  const handleApplyOriginalFile = useCallback(
    async (file) => {
      const { langFiles } = await readJar(file);
      if (langFiles.length === 0) {
        throw new Error("У цьому .jar файлі не знайдено файлів перекладу.");
      }
      const currentKeys = new Set(latestTranslationsRef.current.map((t) => t.key));
      const chosen = pickOriginalLangFile(langFiles, session.name, currentKeys);
      handleApplyNewOriginal(chosen.content);
    },
    [session.name, handleApplyNewOriginal]
  );

  const referenceEntries = useMemo(
    () => [...translations, ...removedRows],
    [translations, removedRows]
  );

  const handleSkipIdenticalChange = useCallback((value) => {
    setSettings((prev) => {
      const next = { ...prev, skipIdenticalImport: value };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleConfirmImportChange = useCallback((value) => {
    setSettings((prev) => {
      const next = { ...prev, confirmImport: value };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSkipApprovedChange = useCallback((value) => {
    setSettings((prev) => {
      const next = { ...prev, skipApprovedImport: value };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSaveSettings = useCallback(
    (next) => {
      setSettings((prev) => {
        const merged = { ...prev, ...next };
        saveSettings(merged);
        return merged;
      });
      toast("Налаштування збережено.", "success");
    },
    [toast]
  );

  const handleCancelAutoTranslate = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleAutoTranslate = useCallback(async () => {
    // Snapshot the entries still needing a translation up front.
    // Empty lines without original are excluded.
    const targets = translations
      .filter((t) => !t.translated.trim() && isTranslatable(t))
      .map((t) => ({ key: t.key, original: t.original }));

    if (targets.length === 0) {
      toast("Усі рядки вже перекладені.", "info");
      return;
    }

    // Each syntax needs its own prompt hints, so targets go out in one run per syntax.
    const groups = Map.groupBy(targets, ({ key }) => syntaxFor(key));

    const controller = new AbortController();
    abortRef.current = controller;
    setAiState({ running: true, done: 0, total: targets.length });
    const runChanges = new Map();

    try {
      let succeeded = 0;
      let failed = 0;
      let firstError = null;
      for (const [syntax, group] of groups) {
        try {
          const result = await translateAll(group, settings, {
            signal: controller.signal,
            syntax,
            onBatch: (batchResult, batch) => {
              // Fill only rows that are still empty, so manual edits made while the
              // run is in flight are never overwritten.
              flushManualBatch();
              const prev = latestTranslationsRef.current;
              const next = applyAutoTranslations(prev, batchResult);
              const changes = diffRows(prev, next);
              if (changes) {
                latestTranslationsRef.current = next;
                setTranslations(next);
                mergeChanges(runChanges, changes);
              }
              setAiState((s) => ({ ...s, done: Math.min(s.done + batch.length, s.total) }));
            },
          });
          succeeded += result.succeeded;
          failed += result.failed;
        } catch (error) {
          // A refused key, invalid model (404), or exhausted quota (456) fails
          // every group the same way; any other failure belongs to this group.
          if (
            controller.signal.aborted ||
            error instanceof ApiKeyError ||
            error?.status === 404 ||
            error?.status === 456
          ) {
            throw error;
          }
          failed += group.length;
          firstError ??= error;
        }
      }
      if (succeeded === 0 && firstError) throw firstError;

      if (failed > 0) {
        toast(`Переклад завершено, але деякі рядки не вдалося обробити (${failed}).`, "warning");
      } else {
        toast("Автопереклад завершено.", "success");
      }
    } catch (error) {
      if (controller.signal.aborted) {
        toast("Автопереклад скасовано.", "info");
      } else {
        console.error("Auto-translate failed:", error);
        toast(error.message || "Не вдалося виконати автопереклад.", "error");
      }
    } finally {
      // A row corrected or approved during the run stays as it is when the run is undone or redone.
      const latestRows = new Map(latestTranslationsRef.current.map((t) => [t.key, t]));
      const kept = [...runChanges.values()].filter(({ key, after }) => {
        const row = latestRows.get(key);
        return row?.translated === after.translated && row.confirmed === after.confirmed;
      });
      if (kept.length > 0) {
        flushManualBatch();
        pushHistory(kept);
      }
      abortRef.current = null;
      setAiState((s) => ({ ...s, running: false }));
    }
  }, [translations, settings, syntaxFor, toast, flushManualBatch, pushHistory]);

  // Only the selected row differs from the collapsed height, so row heights are
  // derived from the selection during render. Offsets then move in the same
  // render as the selection, instead of a frame later through a measured cache.
  // The expanded height is measured from the selected row itself.
  const [expandedRowHeight, setExpandedRowHeight] = useState(ROW_EXPANDED);
  const getRowHeight = useCallback(
    (index) => (index === activeIndex ? expandedRowHeight : ROW_COLLAPSED),
    [activeIndex, expandedRowHeight]
  );

  const layoutKey = `${sidebarOpen}:${referenceDrawerOpen}`;
  const visibleBooks = useMemo(
    () => (scope === "all" && books.length > 1 ? books : null),
    [scope, books]
  );
  const rowProps = useMemo(
    () => ({
      filtered,
      selectedKey: activeKey,
      qaDetailsVisible,
      queryRe,
      replacePreview,
      syntaxFor,
      qaEnabled,
      wordAutocompleteEnabled,
      wordAutocompleteWords,
      wordAutocompleteKeyHandlerRef,
      syncIdenticalTranslations,
      duplicateCounts,
      suggestingKeys,
      focusRequestRef,
      cursorPositionRef,
      handleTranslationChange,
      handleTranslationReplace,
      handleSelect,
      handleConfirmToggle,
      handleToggleSync,
      handleDefinition,
      handleSuggest,
      setExpandedRowHeight,
      layoutKey,
      books: visibleBooks,
    }),
    [
      filtered,
      activeKey,
      qaDetailsVisible,
      queryRe,
      replacePreview,
      syntaxFor,
      qaEnabled,
      wordAutocompleteEnabled,
      wordAutocompleteWords,
      syncIdenticalTranslations,
      duplicateCounts,
      suggestingKeys,
      handleTranslationChange,
      handleTranslationReplace,
      handleSelect,
      handleConfirmToggle,
      handleToggleSync,
      handleDefinition,
      handleSuggest,
      layoutKey,
      visibleBooks,
    ]
  );

  const canUndo = pendingManualMeta.canUndo || historyMeta.canUndo;
  const canRedo = pendingManualMeta.canRedo || historyMeta.canRedo;

  const scopeChips = [
    { id: "all", label: "Усе" },
    { id: "lang", label: "Мовний файл" },
    ...books.map(({ root, name }) => ({ id: root, label: name })),
  ];

  return (
    <div
      className={`flex h-screen w-full animate-fade-in flex-col overflow-hidden bg-base-100 text-base-content ${rewardClasses}`}
    >
      <div className="flex shrink-0 flex-col gap-2 px-4 pb-2 pt-3">
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={handleHome}
            title="На головну"
            aria-label="На головну"
            className={`${HEADER_ICON_BTN} h-9 w-9`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 10.5L12 3l9 7.5" />
              <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
            </svg>
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <div className="rw-title shrink-0 text-xl font-semibold tracking-tight">Мовник</div>
            {session?.name && (
              <>
                <span aria-hidden="true" className="hidden text-base-content/25 sm:inline">/</span>
                <span
                  className="hidden max-w-[240px] truncate text-sm font-medium text-base-content/65 sm:inline"
                  title={session.name}
                >
                  {session.name}
                </span>
              </>
            )}
          </div>

          <div className="flex-1" />

          <div className="hidden shrink-0 items-center gap-4 sm:flex">
            <div className="flex min-w-0 items-center gap-2">
              <WalkingCat progress={progress} confirmedCount={confirmedCount} total={total} />
              <span className={PROGRESS_COUNTER}>
                <span className="text-gray-500">рядки</span> {confirmedCount} / {total} · {progress}%
              </span>
            </div>
            <div className="hidden xl:flex min-w-0 items-center gap-2">
              <WalkingCat
                tone="teal"
                label="Прогрес за символами"
                progress={charProgress}
                confirmedCount={confirmedChars}
                total={charTotal}
              />
              <span className={PROGRESS_COUNTER}>
                <span className="text-gray-500">символи</span> {confirmedChars} / {charTotal} · {charProgress}%
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => undo()}
              disabled={!canUndo}
              title="Скасувати дію (Ctrl+Z)"
              aria-label="Скасувати дію"
              className={`${HEADER_ICON_BTN} h-8 w-8 disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 14 4 9l5-5" />
                <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => redo()}
              disabled={!canRedo}
              title="Повторити дію (Ctrl+Y / Ctrl+Shift+Z)"
              aria-label="Повторити дію"
              className={`${HEADER_ICON_BTN} h-8 w-8 disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 14 5-5-5-5" />
                <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
              </svg>
            </button>
          </div>

          <button
            type="button"
            ref={referenceToggleRef}
            onClick={() => (referenceDrawerOpen ? setReferenceDrawerOpen(false) : openReferenceDrawer())}
            title="Довідник проєкту / Швидкий пошук (Ctrl+Shift+F)"
            aria-pressed={referenceDrawerOpen}
            className={`btn btn-sm gap-1.5 px-2.5 text-xs ${referenceDrawerOpen ? "btn-primary" : "btn-neutral"}`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
            <span className="hidden sm:inline">Довідник</span>
          </button>

          <div
            ref={shortcutsRef}
            className="relative shrink-0"
            // Keyboard users can tab away to a control that opens a modal; the
            // pointerdown listener alone would leave the popover open behind it.
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setShortcutsOpen(false);
            }}
          >
            <button
              type="button"
              onClick={() => setShortcutsOpen((v) => !v)}
              title="Комбінації клавіш"
              aria-label="Комбінації клавіш"
              aria-expanded={shortcutsOpen}
              aria-controls="editor-shortcuts"
              className={`${HEADER_ICON_BTN} h-8 w-8 ${shortcutsOpen ? "border-accent bg-accent/15 text-base-content" : ""}`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7" />
                <line x1="12" y1="17" x2="12" y2="17.01" />
              </svg>
            </button>
            {shortcutsOpen && (
              <div
                id="editor-shortcuts"
                className="absolute right-0 top-full z-30 mt-2 w-72 rounded-box border border-base-content/15 bg-base-200 p-3.5 shadow-2xl animate-fade-in"
              >
                <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  Комбінації клавіш
                </div>
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs">
                  {SHORTCUTS.map(([keys, description]) => (
                    <Fragment key={keys}>
                      <dt>
                        <kbd className="kbd kbd-xs font-mono">{keys}</kbd>
                      </dt>
                      <dd className="text-gray-300">{description}</dd>
                    </Fragment>
                  ))}
                </dl>
              </div>
            )}
          </div>

          <button
            type="button"
            ref={sidebarToggleRef}
            onClick={() => (sidebarOpen ? setSidebarOpen(false) : openSidebar())}
            title={sidebarOpen ? "Сховати панель дій" : "Показати панель дій"}
            aria-label={sidebarOpen ? "Сховати панель дій" : "Показати панель дій"}
            aria-pressed={sidebarOpen}
            className={`${HEADER_ICON_BTN} h-8 w-8 ${sidebarOpen ? "border-base-content/25 bg-base-200 text-base-content" : ""}`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="15" y1="4" x2="15" y2="20" />
            </svg>
          </button>
        </div>

        {/* Narrow screens stack the filters above the search, so the replace row
            that opens under the search field never moves them. */}
        <div className="flex flex-col-reverse gap-2 xl:flex-row xl:items-start xl:gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 max-w-[560px] flex-1 basis-[420px]">
              <div className="flex items-center rounded-lg focus-within:ring-2 focus-within:ring-accent/60">
                <div className="relative flex min-w-0 flex-1 items-center">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    className="pointer-events-none absolute left-3 text-gray-500"
                    aria-hidden="true"
                  >
                    <circle cx="10" cy="10" r="7" />
                    <line x1="21" y1="21" x2="15.5" y2="15.5" />
                  </svg>
                  <input
                    id="translation-search"
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Пошук за ключем, оригіналом або перекладом…"
                    aria-label="Пошук перекладів"
                    aria-invalid={Boolean(queryError)}
                    aria-describedby={queryError ? "translation-search-error" : undefined}
                    className={`${TEXT_INPUT} pl-8 ${query ? "pr-8" : "pr-3"} ${queryError ? "border-error" : "border-base-content/15"}`}
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label="Очистити пошук"
                      title="Очистити пошук (Esc)"
                      className="absolute right-2 flex h-5 w-5 items-center justify-center rounded text-gray-400 transition-colors hover:bg-base-300 hover:text-base-content"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className={`mono ${toggleBtnClass(caseSensitive)}`}
                  onClick={() => setCaseSensitive((v) => !v)}
                  title="Враховувати регістр"
                  aria-label="Враховувати регістр"
                  aria-pressed={caseSensitive}
                >
                  Aa
                </button>
                <button
                  type="button"
                  className={`mono ${toggleBtnClass(wholeWord)}`}
                  onClick={() => setWholeWord((v) => !v)}
                  title="Цілі слова"
                  aria-label="Цілі слова"
                  aria-pressed={wholeWord}
                >
                  \b
                </button>
                <button
                  type="button"
                  className={`mono ${toggleBtnClass(regexMode)}`}
                  onClick={() => setRegexMode((v) => !v)}
                  title="Пошук за регулярним виразом"
                  aria-label="Пошук за регулярним виразом"
                  aria-pressed={regexMode}
                >
                  .*
                </button>
                <button
                  type="button"
                  className={toggleBtnClass(replaceMode, true)}
                  onClick={() => setReplaceMode((v) => !v)}
                  title="Режим заміни"
                  aria-pressed={replaceMode}
                >
                  Заміна
                </button>
              </div>
            </div>

            {query && activeKey && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  focusRequestRef.current = true;
                }}
                className="btn btn-xs btn-outline btn-warning order-1 ml-1 shrink-0 gap-1 sm:order-none"
                title="Очистити пошук та повернутися до робочого рядка"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 17v5" />
                  <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z" />
                </svg>
                До рядка ({activeKey.length > 20 ? activeKey.slice(0, 20) + "…" : activeKey})
              </button>
            )}

            {replaceMode && (
              <div className="flex w-full flex-wrap items-center gap-1.5">
                <div className="flex min-w-[240px] max-w-[560px] flex-1 basis-full items-center sm:basis-0">
                  <input
                    type="text"
                    value={replaceValue}
                    onChange={(e) => setReplaceValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (e.ctrlKey || e.metaKey || e.shiftKey) {
                          handleReplaceAll();
                        } else {
                          handleReplaceOne();
                        }
                      }
                    }}
                    placeholder="Замінити на…"
                    aria-label="Текст заміни"
                    className={`${TEXT_INPUT} border-base-content/15 px-3`}
                  />
                  <button
                    type="button"
                    className={`mono ${toggleBtnClass(preserveCase)}`}
                    onClick={() => setPreserveCase((v) => !v)}
                    title="Зберігати регістр при заміні"
                    aria-label="Зберігати регістр при заміні"
                    aria-pressed={preserveCase}
                  >
                    AB
                  </button>
                  <button
                    type="button"
                    className={`whitespace-nowrap ${toggleBtnClass(showFillPreview, true)}`}
                    onClick={() => setShowFillPreview((v) => !v)}
                    title="Показувати в порожніх рядках, чим їх заповнить «З оригіналу»"
                    aria-pressed={showFillPreview}
                  >
                    Заповнення
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-neutral h-9 px-3 text-xs"
                  onClick={handleReplaceOne}
                  disabled={!queryRe}
                >
                  Замінити
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-neutral h-9 px-3 text-xs"
                  onClick={handleReplaceAll}
                  disabled={!queryRe}
                >
                  Замінити все
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-neutral h-9 px-3 text-xs"
                  onClick={handleFillFromOriginal}
                  disabled={!queryRe}
                  title="Застосувати заміну до оригіналу й записати результат у порожні переклади"
                >
                  З оригіналу ({originalFills.size})
                </button>
              </div>
            )}

            {queryError && (
              <p id="translation-search-error" role="alert" className="w-full text-xs text-error">
                Некоректний регулярний вираз: {queryError}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 xl:min-h-9 xl:max-w-[55%] xl:justify-end">
            <span className="whitespace-nowrap text-xs text-gray-500">Показано: {shownCount}</span>

            {books.length > 0 && (
              <div role="group" aria-label="Область" className="flex flex-wrap items-center gap-1.5">
                {scopeChips.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setScope(id)}
                    aria-pressed={scope === id}
                    className={chipClass(scope === id, SKY_CHIP)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterUntranslated((v) => !v)}
                title="Показати лише неперекладені"
                aria-pressed={filterUntranslated}
                className={chipClass(filterUntranslated, ACCENT_CHIP)}
              >
                <span className={`${CHIP_DOT} ${ACCENT_CHIP.dot}`} />
                Неперекладені {untranslatedCount}
              </button>
              <button
                type="button"
                onClick={() => setFilterUnconfirmed((v) => !v)}
                title="Показати лише незатверджені"
                aria-pressed={filterUnconfirmed}
                className={chipClass(filterUnconfirmed, AMBER_CHIP)}
              >
                <span className={`${CHIP_DOT} ${AMBER_CHIP.dot}`} />
                Незатверджені {unconfirmedCount}
              </button>
              {qaEnabled && (
                <button
                  type="button"
                  onClick={() => setFilterQa((v) => !v)}
                  title="Показати лише рядки з попередженнями QA"
                  aria-pressed={filterQa}
                  className={chipClass(filterQa, QA_CHIP)}
                >
                  <span className={`${CHIP_DOT} ${QA_CHIP.dot}`} />
                  QA {qaCount}
                </button>
              )}
              <div className="flex shrink-0 items-center gap-0.5 pl-1" role="group" aria-label="Навігація рядками уваги">
                <button
                  type="button"
                  onClick={() => jumpToAttention(-1)}
                  disabled={!hasAttentionRows}
                  title="Попередній рядок уваги (Shift+F8)"
                  aria-label="Попередній рядок уваги"
                  className={`${HEADER_ICON_BTN} h-7 w-7 disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="18 15 12 9 6 15" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => jumpToAttention(1)}
                  disabled={!hasAttentionRows}
                  title="Наступний рядок уваги (F8)"
                  aria-label="Наступний рядок уваги"
                  className={`${HEADER_ICON_BTN} h-7 w-7 disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="h-px bg-base-content/15" />
      </div>

      <div className="relative flex flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
          <div className="flex min-h-0 min-w-[600px] flex-1 flex-col overflow-hidden">
            <div
              className="grid h-7 shrink-0 items-center gap-[var(--space-6)] px-4"
              style={{ gridTemplateColumns: GRID_COLUMNS }}
            >
              <div />
              <div className={COLUMN_HEADER}>ОРИГІНАЛ ТА КЛЮЧ</div>
              <div className={COLUMN_HEADER}>ПЕРЕКЛАД</div>
              <div className={`${COLUMN_HEADER} text-right`}>ДІЇ</div>
            </div>

            {hiddenMatches > 0 && (
              <div className="mx-4 mb-2 flex items-center justify-center gap-3 rounded-lg border border-warning/40 bg-base-200 px-4 py-2 text-sm">
                <span>
                  Фільтр приховує збігів: <span className="font-semibold tabular-nums">{hiddenMatches}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-xs btn-primary"
                  onClick={() => {
                    setFilterUntranslated(false);
                    setFilterUnconfirmed(false);
                    setFilterQa(false);
                  }}
                >
                  Зняти фільтри й показати
                </button>
              </div>
            )}

            {isSearchEmpty && filtered.length > 0 && (
              <div
                role="status"
                // The list is wider than a phone screen; the banner must fit without scrolling it.
                className="mx-4 mb-2 flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-x-3 gap-y-2 self-start rounded-lg border border-base-content/20 bg-base-200 px-4 py-2 text-sm"
              >
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-1">
                  <span>За запитом</span>
                  <span className="inline-flex min-w-0 max-w-[240px]" title={query}>
                    «<span className="truncate font-semibold">{query}</span>»
                  </span>
                  <span>нічого не знайдено{scope === "all" ? "" : " в обраній області"}. Нижче — поточний рядок.</span>
                </span>
                <button
                  type="button"
                  className="btn btn-xs btn-primary shrink-0"
                  onClick={() => {
                    setQuery("");
                    focusTranslationField(activeKey);
                  }}
                >
                  Очистити пошук
                </button>
              </div>
            )}

            {filtered.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-gray-400">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-base-200 text-gray-500">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </div>
                <p className="m-0 max-w-sm text-sm">
                  {queryError
                    ? "Виправте синтаксис регулярного виразу в полі пошуку."
                    : "Нічого не знайдено. Спробуйте змінити запит або зняти активні фільтри."}
                </p>
                {!queryError && (query || filterUntranslated || filterUnconfirmed || effectiveFilterQa || scope !== "all") && (
                  <button
                    type="button"
                    className="btn btn-sm btn-neutral"
                    onClick={() => {
                      setQuery("");
                      setFilterUntranslated(false);
                      setFilterUnconfirmed(false);
                      setFilterQa(false);
                      setScope("all");
                    }}
                  >
                    Скинути пошук і фільтри
                  </button>
                )}
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 px-4">
                <List
                  listRef={listRef}
                  rowComponent={Row}
                  rowCount={filtered.length}
                  rowHeight={getRowHeight}
                  className="h-full w-full"
                  rowProps={rowProps}
                />
              </div>
            )}
          </div>
        </div>

        <div
          ref={panelsRef}
          className={`flex h-full shrink-0 ${isNarrow ? "absolute inset-y-0 right-0 z-20 max-w-full" : ""}`}
        >
          <ProjectReferenceDrawer
            isOverlay={isNarrow}
            isOpen={referenceDrawerOpen}
            onClose={() => setReferenceDrawerOpen(false)}
            translations={referenceEntries}
            onNavigateToRow={handleNavigateFromDrawer}
            activeKey={activeKey}
            referenceInputRef={referenceInputRef}
            query={referenceQuery}
            onQueryChange={setReferenceQuery}
          />

          <Sidebar
            open={sidebarOpen}
            isOverlay={isNarrow}
            canDropFile={!(aiState.running || modalOpen || settingsOpen || confirmDialog || celebratingLevel)}
            confirmedCount={confirmedCount}
            total={total}
            onExportJson={() => onExportJson(translations)}
            onExportResourcePack={() => onExportResourcePack(translations)}
            onExportClipboard={() => onExportClipboard(translations)}
            onLoadLang={handleLoadLangFile}
            onLoadArchive={handleLoadArchive}
            onApplyNewOriginal={handleApplyNewOriginal}
            onApplyOriginalFile={handleApplyOriginalFile}
            unconfirmedFilteredCount={bulkConfirmCandidates.length}
            onBulkConfirm={handleRequestBulkConfirm}
            skipApproved={settings.skipApprovedImport !== false}
            onSkipApprovedChange={handleSkipApprovedChange}
            skipIdentical={settings.skipIdenticalImport}
            onSkipIdenticalChange={handleSkipIdenticalChange}
            confirmImport={settings.confirmImport}
            onConfirmImportChange={handleConfirmImportChange}
            settings={settings}
            onOpenSettings={() => setSettingsOpen(true)}
            onAutoTranslate={handleAutoTranslate}
            onCancelAutoTranslate={handleCancelAutoTranslate}
            aiState={aiState}
          />
        </div>
      </div>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          detectedSyntaxIds={detectedSyntaxIds}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          tone={confirmDialog.tone}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {rewardsEnabled && <RewardsLayer level={unlockedLevel} />}
      {stolenKey && <GooseEvent stolenKey={stolenKey} onReturn={returnRow} />}
      {celebratingLevel && (
        <LevelUpScreen
          level={celebratingLevel}
          queuedCount={queuedCount}
          confirmed={confirmedCount}
          total={total}
          onDismiss={dismiss}
          onDismissAll={dismissAll}
        />
      )}
    </div>
  );
};

const Row = ({
  index,
  style,
  filtered,
  selectedKey,
  qaDetailsVisible,
  queryRe,
  replacePreview,
  syntaxFor,
  qaEnabled,
  wordAutocompleteEnabled,
  wordAutocompleteWords,
  wordAutocompleteKeyHandlerRef,
  syncIdenticalTranslations,
  duplicateCounts,
  suggestingKeys,
  focusRequestRef,
  cursorPositionRef,
  handleTranslationChange,
  handleTranslationReplace,
  handleSelect,
  handleConfirmToggle,
  handleToggleSync,
  handleDefinition,
  handleSuggest,
  setExpandedRowHeight,
  layoutKey,
  books,
}) => {
  const item = filtered[index];
  const isSelected = item.key === selectedKey;

  return (
    <TranslationRow
      rowStyle={style}
      onHeight={setExpandedRowHeight}
      layoutKey={layoutKey}
      item={item}
      bookName={books?.find(({ root }) => rowInScope(item.key, root))?.name}
      isSelected={isSelected}
      showQaDetails={isSelected && qaDetailsVisible}
      queryRe={queryRe}
      replacePreview={replacePreview}
      syntax={syntaxFor(item.key)}
      qaEnabled={qaEnabled}
      wordAutocompleteEnabled={wordAutocompleteEnabled}
      wordAutocompleteWords={wordAutocompleteWords}
      wordAutocompleteKeyHandlerRef={wordAutocompleteKeyHandlerRef}
      duplicateCount={duplicateCounts?.get(item.original) || 1}
      isSynced={isGroupSynced(item, syncIdenticalTranslations)}
      isSuggesting={suggestingKeys.has(item.key)}
      focusRequestRef={focusRequestRef}
      cursorPositionRef={cursorPositionRef}
      onSelect={handleSelect}
      onTranslate={handleTranslationChange}
      onReplace={handleTranslationReplace}
      onConfirmToggle={handleConfirmToggle}
      onToggleSync={handleToggleSync}
      onDefinition={handleDefinition}
      onSuggest={handleSuggest}
    />
  );
};

export default EditorScreen;
