import { useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import LangSelectionScreen from "./components/LangSelectionScreen";
import EditorScreen from "./components/EditorScreen";
import ExportPackModal from "./components/ExportPackModal";
import WelcomeScreen from "./components/WelcomeScreen";
import ErrorBoundary from "./components/ErrorBoundary";
import { useToast } from "./components/Toast";
import useCopyToClipboard from "./components/useCopyToClipboard";
import { useFileDropGuard } from "./components/useFileDrop";
import { deleteSession, loadSessions, newSessionId } from "./lib/sessions";
import { describeOriginalUpdate } from "./lib/originalUpdate";
import { openSessionRows } from "./lib/openSession";
import { createTranslationObject } from "./lib/exporting";
import { readJar } from "./lib/jar";
import { mergeLangFile, NO_ROWS_IN_CLIPBOARD, NO_ROWS_IN_FILE, parseLangContent, parseLangJson } from "./lib/importing";
import { translationsFromArchive } from "./lib/translationArchive";
import { isTranslatable } from "./lib/translations";
import { loadBookSources, pruneBookSources, saveBookSources } from "./lib/bookSources";
import {
  bookSourcesWarning,
  buildResourcePackFiles,
  DEFAULT_LANGUAGE,
  defaultPack,
  invalidGuidePagesWarning,
  packFileBase,
  packTitle,
} from "./lib/resourcePack";

const CLIPBOARD_SESSION_NAME = "З буфера обміну";

const App = () => {
  const [screen, setScreen] = useState("welcome"); // welcome, lang-selection, editor
  const [langFiles, setLangFiles] = useState([]);
  const [sessions, setSessions] = useState(() => loadSessions());
  const [session, setSession] = useState(null); // { id, name, pack, books } of the open editor
  const [jar, setJar] = useState(null); // { mcVersion, books, bookFiles, bookJson, guideUnits, translationFiles } of a jar waiting for a lang file choice
  const [bookSources, setBookSources] = useState(null); // raw book files of the open session; null when unavailable
  const [packExport, setPackExport] = useState(null); // { translations, sources, summary } while the export dialog is open
  const [initialTranslations, setInitialTranslations] = useState(null);
  const [initialRemovedRows, setInitialRemovedRows] = useState([]);
  const toast = useToast();
  const copyToClipboard = useCopyToClipboard();
  useFileDropGuard();

  useEffect(() => {
    pruneBookSources(loadSessions().map(({ id }) => id));
  }, []);

  // Bumped by every open, so a slower earlier open can tell it was superseded.
  const openRequestRef = useRef(0);

  const openEditor = async (
    content,
    name,
    {
      resumable = true,
      noRowsMessage = NO_ROWS_IN_FILE,
      mcVersion = null,
      books = [],
      bookFiles = null,
      bookJson = {},
      guideUnits = {},
      translationFiles = {},
    } = {}
  ) => {
    const request = ++openRequestRef.current;
    const {
      existing,
      next,
      removed,
      stats,
      books: sessionBooks,
    } = openSessionRows({
      savedSessions: loadSessions(),
      name,
      content,
      resumable,
      books,
      bookJson,
      guideUnits,
    });
    if (!next.some(isTranslatable)) {
      toast(noRowsMessage, "warning");
      return;
    }
    // A version inferred from the jar wins over the remembered one.
    const pack = {
      ...defaultPack(name, Object.keys(content)),
      ...existing?.pack,
      ...(mcVersion && { mcVersion }),
    };
    const id = existing?.id ?? newSessionId();

    // Everything that needs the await happens before any state is set, so a
    // file dropped meanwhile cannot interleave with this one.
    let rows = next;
    let prefill = null; // { applied, skippedPageCount } or { failed: true }
    const hasOwnTranslation = Object.keys(translationFiles).length > 0;
    if (hasOwnTranslation && !existing) {
      try {
        const { values, skippedPageCount } = await translationsFromArchive({
          files: translationFiles,
          language: DEFAULT_LANGUAGE,
          rows,
        });
        const merged = mergeLangFile(rows, values, { skipIdentical: true, confirmImported: false, skipApproved: true });
        rows = merged.next;
        prefill = { applied: merged.applied, skippedPageCount };
      } catch (error) {
        console.error("Could not pre-fill from the mod's translation:", error);
        prefill = { failed: true };
      }
    }
    if (request !== openRequestRef.current) return;

    const changedCount = stats.changed + stats.renamed + stats.added + stats.removed;
    if (existing && changedCount > 0) toast(describeOriginalUpdate(stats), "success");
    setSession({ id, name, pack, books: sessionBooks.map(({ root, name }) => ({ root, name })) });
    setJar(null);
    setLangFiles([]);
    setPackExport(null);
    setBookSources(sessionBooks.length > 0 ? bookFiles : null);
    if (sessionBooks.length > 0) {
      saveBookSources(id, bookFiles).then((saved) => {
        if (!saved) {
          toast(
            "Не вдалося зберегти файли книги в браузері. Для експорту книги після перезавантаження знову перетягніть .jar.",
            "warning"
          );
        }
      });
      const summary = sessionBooks.map((book) => `«${book.name}» (рядків: ${book.rowCount})`).join(", ");
      toast(`Додано книги: ${summary}.`, "success");
    }
    if (hasOwnTranslation && existing) {
      toast(
        "У моді є власний переклад uk_ua. Щоб підставити його, імпортуйте цей .jar на бічній панелі (Імпорт).",
        "info"
      );
    } else if (prefill?.failed) {
      toast("Не вдалося підставити переклад uk_ua з моду. Редактор відкрито без нього.", "warning");
    } else if (prefill?.applied > 0) {
      toast(
        `У моді вже є переклад uk_ua: підставлено рядків — ${prefill.applied}, їх не затверджено.` +
          (prefill.skippedPageCount > 0
            ? ` Сторінок посібника з іншою структурою пропущено: ${prefill.skippedPageCount}.`
            : ""),
        "info"
      );
    }
    setInitialTranslations(rows);
    setInitialRemovedRows(removed);
    setScreen("editor");
  };

  const handleResume = (saved) => {
    openRequestRef.current += 1;
    const keys = saved.translations.map((row) => row.key);
    setSession({
      id: saved.id,
      name: saved.name,
      pack: saved.pack ?? defaultPack(saved.name, keys),
      books: saved.books ?? [],
    });
    setJar(null);
    setLangFiles([]);
    setPackExport(null);
    setBookSources(null);
    setInitialTranslations(saved.translations);
    setInitialRemovedRows([]);
    setScreen("editor");
  };

  const handleDeleteSession = (id) => {
    deleteSession(id);
    const remaining = loadSessions();
    setSessions(remaining);
    pruneBookSources(remaining.map((remainingSession) => remainingSession.id));
  };

  const handleHome = () => {
    openRequestRef.current += 1;
    setSessions(loadSessions());
    setSession(null);
    setJar(null);
    setLangFiles([]);
    setBookSources(null);
    setPackExport(null);
    setInitialTranslations(null);
    setInitialRemovedRows([]);
    setScreen("welcome");
  };

  const handleFileDrop = async (file) => {
    if (!file) return;

    const extension = file.name.match(/\.(json|lang|jar)$/i)?.[1].toLowerCase();
    if (extension === "json" || extension === "lang") {
      let text;
      try {
        text = await file.text();
      } catch (error) {
        console.error("Error reading file:", error);
        toast("Не вдалося прочитати файл.", "error");
        return;
      }
      try {
        const parse = extension === "json" ? parseLangJson : parseLangContent;
        await openEditor(text.trim() ? parse(text) : {}, file.name);
      } catch (error) {
        console.error("Error parsing lang file:", error);
        toast("Не вдалося обробити файл. Переконайтеся, що це коректний lang-файл .json або .lang.", "error");
      }
    } else if (extension === "jar") {
      try {
        const {
          langFiles: foundFiles,
          mcVersion,
          books,
          unsupportedBooks,
          bookFiles,
          bookJson,
          guideUnits,
          skippedGuidePages,
          translationFiles,
        } = await readJar(file);
        for (const id of unsupportedBooks) {
          toast(
            `Книга «${id}» зберігається в data/ (Minecraft до 1.20), тому ресурспак не може її перекласти.`,
            "info"
          );
        }

        if (skippedGuidePages > 0) {
          toast(`Не вдалося розібрати сторінок посібника: ${skippedGuidePages} — їх пропущено.`, "warning");
        }

        if (foundFiles.length === 0 && books.length === 0) {
          toast("У цьому файлі .jar не знайдено мовних файлів.", "warning");
        } else if (foundFiles.length <= 1) {
          // A jar may carry only a guidebook, with no lang file of its own.
          const [langFile] = foundFiles;
          await openEditor(langFile?.content ?? {}, langFile?.sessionName ?? file.name, {
            mcVersion,
            books,
            bookFiles,
            bookJson,
            guideUnits,
            translationFiles,
          });
        } else {
          setLangFiles(foundFiles);
          setJar({ mcVersion, books, bookFiles, bookJson, guideUnits, translationFiles });
          setScreen("lang-selection");
        }
      } catch (error) {
        console.error("Error reading .jar file:", error);
        toast("Не вдалося прочитати файл .jar. Можливо, він пошкоджений.", "error");
      }
    } else {
      toast("Непідтримуваний тип файлу. Перетягніть файл .jar, .json або .lang.", "warning");
    }
  };

  const handleLangSelect = async (langFile) => {
    if (!langFile || !jar) return;
    await openEditor(langFile.content, langFile.sessionName, jar);
  };


  const triggerDownload = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportJson = (translations) => {
    if (!session) return;
    const translationObject = createTranslationObject(translations);
    if (Object.keys(translationObject).length === 0) {
      toast("Немає перекладів для експорту.", "warning");
      return;
    }
    const jsonString = JSON.stringify(translationObject, null, 2);
    const blob = new Blob([jsonString], { type: "application/json" });
    triggerDownload(blob, `${session.pack?.language ?? DEFAULT_LANGUAGE}.json`);
    toast("Файл JSON завантажено.", "success");
  };

  const handleExportClipboard = async (translations) => {
    const translationObject = createTranslationObject(translations);
    if (Object.keys(translationObject).length === 0) {
      toast("Немає перекладів для експорту.", "warning");
      return;
    }
    const jsonString = JSON.stringify(translationObject, null, 2);
    if (await copyToClipboard(jsonString)) toast("JSON скопійовано до буфера обміну.", "success");
  };

  const handlePasteClipboard = async () => {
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
      await openEditor(parseLangJson(text), CLIPBOARD_SESSION_NAME, {
        resumable: false,
        noRowsMessage: NO_ROWS_IN_CLIPBOARD,
      });
    } catch (error) {
      console.error("Error parsing clipboard JSON:", error);
      toast("Не вдалося обробити вміст буфера обміну. Переконайтеся, що це коректний lang-файл JSON.", "error");
    }
  };

  const buildPackFiles = ({ translations, sources }, pack, name) =>
    buildResourcePackFiles({
      translations,
      pack,
      description: `Переклад: ${packTitle(name)} (Movnyk)`,
      bookSources: sources,
    });

  const handleExportResourcePack = async (translations) => {
    if (!session) return;
    const activeSession = session;
    const request = openRequestRef.current;
    try {
      const sources =
        bookSources ?? (activeSession.books.length > 0 ? await loadBookSources(activeSession.id) : null);
      if (request !== openRequestRef.current) return;
      const { files, ...summary } = await buildPackFiles(
        { translations, sources },
        activeSession.pack,
        activeSession.name
      );
      if (request !== openRequestRef.current) return;
      if (Object.keys(files).every((path) => path === "pack.mcmeta")) {
        toast(
          bookSourcesWarning(summary) ?? invalidGuidePagesWarning(summary) ?? "Немає перекладів для експорту.",
          "warning"
        );
        return;
      }
      setPackExport({ translations, sources, summary });
    } catch (error) {
      if (request !== openRequestRef.current) return;
      console.error("Resource pack preparation failed:", error);
      toast("Не вдалося підготувати ресурспак.", "error");
    }
  };

  const handleConfirmResourcePack = async (pack) => {
    if (!session || !packExport) return;
    const activeSession = session;
    const activeExport = packExport;
    const request = openRequestRef.current;
    let blob;
    try {
      const { files } = await buildPackFiles(activeExport, pack, activeSession.name);
      const zip = new JSZip();
      for (const [path, content] of Object.entries(files)) zip.file(path, content);
      blob = await zip.generateAsync({ type: "blob" });
    } catch (error) {
      if (request !== openRequestRef.current) return;
      console.error("Resource pack generation failed:", error);
      toast("Не вдалося створити ресурспак.", "error");
      return;
    }
    if (request !== openRequestRef.current) return;
    setSession((prev) => (prev ? { ...prev, pack } : prev));
    setPackExport(null);
    triggerDownload(blob, `${packFileBase(activeSession.name)}-${pack.language}.zip`);
    toast("Ресурспак завантажено.", "success");
  };

  const renderScreen = () => {
    switch (screen) {
      case "lang-selection":
        return (
          <LangSelectionScreen
            langFiles={langFiles}
            onLangSelect={handleLangSelect}
            onBack={handleHome}
          />
        );
      case "editor":
        return initialTranslations && session ? (
          <EditorScreen
            modalOpen={packExport !== null}
            initialTranslations={initialTranslations}
            initialRemovedRows={initialRemovedRows}
            session={session}
            onExportJson={handleExportJson}
            onExportResourcePack={handleExportResourcePack}
            onExportClipboard={handleExportClipboard}
            onHome={handleHome}
          />
        ) : null; // Or a loading spinner
      case "welcome":
      default:
        return (
          <WelcomeScreen
            onFileDrop={handleFileDrop}
            onPasteClipboard={handlePasteClipboard}
            sessions={sessions}
            onResume={handleResume}
            onDeleteSession={handleDeleteSession}
          />
        );
    }
  };

  return (
    <div className={"movnyk h-full w-full"}>
      <ErrorBoundary>{renderScreen()}</ErrorBoundary>
      {packExport && session && (
        <ExportPackModal
          pack={session.pack}
          summary={packExport.summary}
          onConfirm={handleConfirmResourcePack}
          onClose={() => setPackExport(null)}
        />
      )}
    </div>
  );
};

export default App;
