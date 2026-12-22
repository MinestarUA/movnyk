import { useRef } from "react";
import { useToast } from "./Toast";
import { hasApiKey } from "../lib/settings";
import { NO_ROWS_IN_CLIPBOARD, parseLangContent } from "../lib/importing";
import FileDropOverlay from "./FileDropOverlay";
import useFileDrop from "./useFileDrop";

const DIVIDER = "h-px shrink-0 bg-base-content/15";
const SECTION_LABEL = "text-[10px] font-semibold uppercase tracking-widest text-gray-500";
const IMPORT_BTN =
  "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-base-content/15 bg-base-100/40 px-2.5 py-1.5 text-center text-xs font-medium leading-snug text-base-content transition-colors hover:border-base-content/30 hover:bg-base-300/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink disabled:cursor-not-allowed disabled:opacity-50";
const CHECKBOX_LABEL = "flex cursor-pointer items-start gap-2 text-xs leading-snug text-gray-400 transition-colors hover:text-base-content/90";
const CHECKBOX = "mt-0.5 size-3.5 shrink-0 accent-accent";
const EXPORT_BTN =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-primary/40 px-2.5 text-xs font-semibold text-accent-pink transition-colors hover:border-primary/70 hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink";

const Sidebar = ({
  open = true,
  isOverlay = false,
  canDropFile,
  confirmedCount,
  total,
  onExportJson,
  onExportResourcePack,
  onExportClipboard,
  onLoadLang,
  onLoadArchive,
  onApplyNewOriginal,
  onApplyOriginalFile,
  unconfirmedFilteredCount = 0,
  onBulkConfirm,
  skipApproved,
  onSkipApprovedChange,
  skipIdentical,
  onSkipIdenticalChange,
  confirmImport,
  onConfirmImportChange,
  settings,
  onOpenSettings,
  onAutoTranslate,
  onCancelAutoTranslate,
  aiState,
}) => {
  const fileInputRef = useRef(null);
  const originalFileInputRef = useRef(null);
  const toast = useToast();

  const handleLoadClick = () => {
    fileInputRef.current?.click();
  };

  const handleOriginalFileClick = () => {
    originalFileInputRef.current?.click();
  };

  const handleOriginalFileChange = async (e) => {
    const file = e.target.files[0];
    e.target.value = null;
    if (!file) return;
    try {
      if (/\.(jar)$/i.test(file.name)) {
        await onApplyOriginalFile(file);
      } else {
        onApplyNewOriginal(parseLangContent(await file.text()));
      }
    } catch (error) {
      console.error("Error updating original from file:", error);
      toast(
        error?.message && /\.jar$/i.test(file.name)
          ? error.message
          : "Не вдалося обробити файл оригіналу. Переконайтеся, що це коректний JSON, .lang або .jar файл.",
        "error"
      );
    }
  };

  const toastLoadResult = ({ applied, skipped }, extra = "") => {
    if (applied > 0) {
      toast(`Застосовано перекладів: ${applied}.` + (skipped > 0 ? ` Пропущено: ${skipped}.` : "") + extra, "success");
    } else if (skipped > 0) {
      toast("Усі збіги пропущено." + extra, "warning");
    } else {
      toast("Жоден ключ із цього файлу не збігся з поточним проєктом." + extra, "warning");
    }
  };

  const handleArchive = async (file) => {
    let result;
    try {
      result = await onLoadArchive(file);
    } catch (error) {
      console.error("Error reading archive:", error);
      toast("Не вдалося прочитати архів. Можливо, він пошкоджений.", "error");
      return;
    }
    const { skippedPageCount } = result;
    toastLoadResult(
      result,
      skippedPageCount > 0 ? ` Сторінок посібника з іншою структурою пропущено: ${skippedPageCount}.` : ""
    );
  };

  const importTranslationFile = (file) => {
    if (/\.(zip|jar)$/i.test(file.name)) {
      handleArchive(file);
    } else {
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          toastLoadResult(onLoadLang(parseLangContent(event.target.result)));
        } catch (error) {
          console.error("Error parsing lang file:", error);
          toast("Не вдалося обробити файл. Переконайтеся, що це коректний JSON або .lang файл.", "error");
        }
      };
      reader.onerror = () => toast("Не вдалося прочитати файл.", "error");
      reader.readAsText(file);
    }
  };

  const isDraggingFile = useFileDrop(importTranslationFile, canDropFile);

  const handleFileChange = (e) => {
    const [file] = e.target.files;
    if (file) importTranslationFile(file);
    // Reset file input to allow loading the same file again
    e.target.value = null;
  };

  const handlePasteLangClipboard = async () => {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch (error) {
      console.error("Clipboard read failed:", error);
      toast("Не вдалося прочитати буфер обміну. Дозвольте доступ до буфера обміну.", "error");
      return;
    }
    if (!text || !text.trim()) {
      toast("Буфер обміну порожній.", "warning");
      return;
    }
    try {
      const content = parseLangContent(text);
      const { applied, skipped } = onLoadLang(content);
      if (applied > 0) {
        toast(
          `Застосовано перекладів: ${applied}.` +
            (skipped > 0 ? ` Пропущено: ${skipped}.` : ""),
          "success"
        );
      } else if (skipped > 0) {
        toast("Усі збіги з буфера пропущено.", "warning");
      } else {
        toast("Жоден ключ із буфера не збігся з поточним проєктом.", "warning");
      }
    } catch (error) {
      console.error("Error parsing clipboard lang:", error);
      toast("Не вдалося обробити вміст буфера обміну. Переконайтеся, що це коректний JSON або .lang файл.", "error");
    }
  };

  const handlePasteOriginalClipboard = async () => {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch (error) {
      console.error("Clipboard read failed:", error);
      toast("Не вдалося прочитати буфер обміну. Дозвольте доступ до буфера обміну.", "error");
      return;
    }
    if (!text || !text.trim()) {
      toast("Буфер обміну порожній.", "warning");
      return;
    }
    try {
      onApplyNewOriginal(parseLangContent(text), NO_ROWS_IN_CLIPBOARD);
    } catch (error) {
      console.error("Error parsing clipboard original:", error);
      toast("Не вдалося обробити вміст буфера обміну. Переконайтеся, що це коректний JSON або .lang файл.", "error");
    }
  };

  const keyReady = hasApiKey(settings);
  const running = aiState?.running;
  const aiProgress = running && aiState.total ? Math.floor((aiState.done / aiState.total) * 100) : 0;
  const progressPct = total ? Math.floor((confirmedCount / total) * 100) : 0;

  return (
    <aside
      inert={!open}
      aria-hidden={!open ? "true" : undefined}
      className={`relative z-10 h-full shrink-0 overflow-hidden transition-[width,min-width] duration-200 ${
        isOverlay ? "bg-base-200" : "bg-base-200/70 backdrop-blur-[14px]"
      } ${
        open
          ? "w-[260px] min-w-[260px] border-l border-base-content/15 shadow-[-4px_0_16px_rgba(0,0,0,0.25)]"
          : "w-0 min-w-0"
      }`}
    >
      {isDraggingFile && <FileDropOverlay>Відпустіть файл, щоб імпортувати переклад</FileDropOverlay>}
      {/* The column scrolls; without shrink-0 it would first squash the controls of fixed height */}
      <div className="flex h-full w-[260px] flex-col gap-3 overflow-y-auto px-3 pb-4 pt-3 [&>*]:shrink-0">
        <div className="flex items-center justify-between">
          <div className="text-base font-semibold tracking-tight">Дії</div>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Налаштування"
            aria-label="Налаштування"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-base-content/15 text-gray-400 transition-colors hover:border-base-content/30 hover:bg-base-300 hover:text-base-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>

        <div className="flex flex-col gap-1.5 rounded-lg border border-base-content/10 bg-base-100/50 p-3">
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-2xl font-bold leading-[1.1] tabular-nums">
              {confirmedCount}{" "}
              <span className="text-sm font-medium text-gray-500">/ {total}</span>
            </div>
            <span className="text-xs font-semibold tabular-nums text-accent-pink">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-base-300">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${progressPct}%`,
                background: progressPct === 100 ? "var(--status-confirmed)" : "var(--accent-gradient)",
              }}
            />
          </div>
          <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Затверджено</div>
        </div>

        {onBulkConfirm && (
          <button
            type="button"
            className={IMPORT_BTN}
            onClick={onBulkConfirm}
            disabled={running || unconfirmedFilteredCount === 0}
            title="Затвердити всі заповнені незатверджені рядки у поточному списку"
          >
            <svg className="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            Затвердити показані ({unconfirmedFilteredCount})
          </button>
        )}

        {!keyReady && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="p-0 text-left text-xs text-gray-500 underline decoration-dotted transition-colors hover:text-accent-pink"
          >
            Додайте ключ API ШІ, щоб перекладати автоматично
          </button>
        )}

        {keyReady &&
          (running ? (
            <div className="rounded-lg border border-primary/40 bg-base-100 p-3">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <span className="loading loading-spinner loading-sm text-accent-pink" />
                Перекладаю через ШІ…
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-gray-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-accent-pink to-secondary transition-[width] duration-200"
                  style={{ width: `${aiProgress}%` }}
                />
              </div>
              <div className="mt-1 text-[11px] tabular-nums text-gray-500">
                {aiState.done} / {aiState.total} ({aiProgress}%)
              </div>
              <button
                type="button"
                onClick={onCancelAutoTranslate}
                className="mt-2.5 h-8 w-full rounded-lg border border-error text-xs font-semibold text-error transition-colors hover:bg-error/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error"
              >
                Скасувати
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onAutoTranslate}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[image:var(--accent-gradient)] text-[13px] font-bold text-white shadow-[shadow:var(--accent-glow)] transition-all hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z" />
              </svg>
              Автопереклад через ШІ
            </button>
          ))}

        <div className={DIVIDER} />

        <div className="flex flex-col gap-2">
          <div className={SECTION_LABEL}>Експорт</div>
          <button type="button" className={`${EXPORT_BTN} bg-primary/15`} onClick={onExportJson}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12" />
              <path d="M7 11l5 5 5-5" />
              <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            Експортувати як JSON
          </button>
          <button type="button" className={EXPORT_BTN} onClick={onExportResourcePack}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
              <line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
            Експортувати як ресурспак
          </button>
          <button type="button" className={EXPORT_BTN} onClick={onExportClipboard}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            Копіювати JSON до буфера
          </button>
          <p className="text-xs leading-snug text-gray-500">Порожні переклади не потрапляють до експорту.</p>
        </div>

        <div className={DIVIDER} />

        <div className="flex flex-col gap-2">
          <div className={SECTION_LABEL}>Імпорт</div>
          <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileChange} accept=".json,.lang,.zip,.jar" />
          <input type="file" ref={originalFileInputRef} className="hidden" onChange={handleOriginalFileChange} accept=".json,.lang,.jar" />
          <button type="button" className={IMPORT_BTN} onClick={handleLoadClick} disabled={running}>
            <svg className="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12" />
              <path d="M7 8l5-5 5 5" />
              <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            Імпортувати переклад з файлу
          </button>
          <button type="button" className={IMPORT_BTN} onClick={handlePasteLangClipboard} disabled={running}>
            <svg className="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            Імпортувати переклад з буфера
          </button>
          <div className={DIVIDER} />
          <button
            type="button"
            className={IMPORT_BTN}
            onClick={handleOriginalFileClick}
            disabled={running}
            aria-describedby="update-original-help"
          >
            <svg className="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 4v5h-5" />
            </svg>
            Оновити оригінал з файлу
          </button>
          <button
            type="button"
            className={IMPORT_BTN}
            onClick={handlePasteOriginalClipboard}
            disabled={running}
            aria-describedby="update-original-help"
          >
            <svg className="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 4v5h-5" />
            </svg>
            Оновити оригінал з буфера
          </button>
          <p id="update-original-help" className="text-xs leading-snug text-gray-500">
            Виберіть файл (.json, .lang, .jar) або вставте новий оригінал в буфер. Затвердження зі змінених рядків знімається, видалені лишаються в довіднику.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className={SECTION_LABEL}>Під час імпорту</div>
          <label className={CHECKBOX_LABEL}>
            <input
              type="checkbox"
              checked={skipApproved}
              onChange={(e) => onSkipApprovedChange(e.target.checked)}
              className={CHECKBOX}
            />
            Пропускати вже затверджені переклади
          </label>
          <label className={CHECKBOX_LABEL}>
            <input
              type="checkbox"
              checked={skipIdentical}
              onChange={(e) => onSkipIdenticalChange(e.target.checked)}
              className={CHECKBOX}
            />
            Пропускати переклади, що збігаються з оригіналом
          </label>
          <label className={CHECKBOX_LABEL}>
            <input
              type="checkbox"
              checked={confirmImport}
              onChange={(e) => onConfirmImportChange(e.target.checked)}
              className={CHECKBOX}
            />
            Позначати імпортовані рядки як затверджені
          </label>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
