// A short history of recent projects in localStorage, so a page reload or a
// switch to another file never wipes translation progress. Sessions hold only
// the editor rows: they carry each key's original text, so the source file is
// not needed to resume.

import { DEFAULT_MC_VERSION, isKnownMcVersion } from "./resourcePack";

const STORAGE_KEY = "movnyk.sessions";
const LEGACY_STORAGE_KEY = "movnyk.autosave";
const LEGACY_SESSION_ID = "legacy";
const LEGACY_SESSION_NAME = "Попередня сесія";
export const MAX_SESSIONS = 5;
// Lang files of unrelated mods share names (nearly every one is en_us.json),
// so a name match alone must not resume another project's progress.
const MIN_KEY_OVERLAP = 0.5;

export const newSessionId = () => {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const isValidSession = (session) =>
  Boolean(session) &&
  typeof session.id === "string" &&
  typeof session.name === "string" &&
  Array.isArray(session.translations) &&
  session.translations.every((row) => typeof row?.key === "string") &&
  typeof session.savedAt === "number";

const isValidPack = (pack) =>
  Boolean(pack) &&
  typeof pack.namespace === "string" &&
  typeof pack.mcVersion === "string" &&
  typeof pack.language === "string";

const isValidBooks = (books) =>
  Array.isArray(books) && books.every((book) => typeof book?.root === "string" && typeof book.name === "string");

// Export settings and the book list are optional extras: a malformed one is
// dropped so it can never cost the translation rows. A version the format
// table does not know falls back to the default rather than breaking export.
const normalize = ({ pack, books, ...session }) => ({
  ...session,
  ...(isValidPack(pack) && {
    pack: isKnownMcVersion(pack.mcVersion) ? pack : { ...pack, mcVersion: DEFAULT_MC_VERSION },
  }),
  ...(isValidBooks(books) && { books }),
});

const withoutDuplicateIds = (sessions) => {
  const seen = new Set();
  return sessions.filter(({ id }) => !seen.has(id) && seen.add(id));
};

const readSessions = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(parsed) ? withoutDuplicateIds(parsed.filter(isValidSession).map(normalize)) : [];
  } catch {
    return [];
  }
};

const writeSessions = (sessions) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    return true;
  } catch (error) {
    console.error("Could not persist sessions:", error);
    return false;
  }
};

const parseLegacySession = (raw) => {
  try {
    const legacy = JSON.parse(raw);
    const session = {
      id: LEGACY_SESSION_ID,
      name: LEGACY_SESSION_NAME,
      translations: legacy?.translations,
      savedAt: legacy?.savedAt,
    };
    return isValidSession(session) ? session : null;
  } catch {
    return null;
  }
};

// The old single-slot autosave joins the history. Its key is only dropped once
// its content is safe in the new store (or is unusable), so a failed write
// retries on the next load.
const mergeLegacyAutosave = (sessions) => {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw === null) return sessions;
    const legacy = parseLegacySession(raw);
    // An existing "legacy" session may have been edited since, so the old
    // payload must never overwrite it.
    if (!legacy || sessions.some(({ id }) => id === legacy.id)) {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return sessions;
    }
    const merged = [...sessions, legacy]
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_SESSIONS);
    if (writeSessions(merged)) localStorage.removeItem(LEGACY_STORAGE_KEY);
    return merged;
  } catch {
    return sessions;
  }
};

// Most recently saved first.
export const loadSessions = () => mergeLegacyAutosave(readSessions());

const hasKeyOverlap = (session, newKeys) => {
  const savedKeys = new Set(session.translations.map((row) => row.key));
  let shared = 0;
  for (const key of newKeys) {
    if (savedKeys.has(key)) shared += 1;
  }
  return shared / newKeys.length >= MIN_KEY_OVERLAP;
};

const jarPathSuffix = (name) => {
  const sep = name.indexOf(" · ");
  return sep === -1 ? null : name.slice(sep + 3);
};

const normalizedModBase = (name) => {
  const file = name.split(" · ")[0].replace(/\.(jar|json|lang)$/i, "").toLowerCase();
  return file
    .replace(
      /[-_.\s]+(?:v?\d+(?:\.\d+)*|forge|neoforge|fabric|quilt|mc\d[\w.]*|alpha|beta|rc\d*|snapshot|universal|all|dev|build\d*)(?=$|[-_+.\s]).*/i,
      ""
    )
    .replace(/[-_.\s]+$/, "");
};

// An unchanged file resumes its session; an edited version or a bumped .jar
// still does when the name, jar lang path suffix, or mod base matches and at
// least MIN_KEY_OVERLAP of the new keys exist in the saved rows.
export const findResumableSession = (sessions, name, content) => {
  const newKeys = Object.keys(content);
  if (newKeys.length === 0) return null;

  const exact = sessions.find((session) => session.name === name && hasKeyOverlap(session, newKeys));
  if (exact) return exact;

  const suffix = jarPathSuffix(name);
  if (suffix) {
    const bySuffix = sessions.find(
      (session) => jarPathSuffix(session.name) === suffix && hasKeyOverlap(session, newKeys)
    );
    if (bySuffix) return bySuffix;
  }

  const base = normalizedModBase(name);
  if (base) {
    const byBase = sessions.find(
      (session) => normalizedModBase(session.name) === base && hasKeyOverlap(session, newKeys)
    );
    if (byBase) return byBase;
  }

  return null;
};

// When the browser's quota is exhausted, older sessions make room for the one
// being edited; the write only fails if that session alone does not fit.
// `dropped` names the sessions this write erased, `outOfSpace` tells whether any
// of them went because of the quota rather than the MAX_SESSIONS limit.
export const saveSession = ({ id, name, translations, pack, books }) => {
  const saved = {
    id,
    name,
    translations,
    savedAt: Date.now(),
    ...(pack && { pack }),
    ...(books?.length > 0 && { books }),
  };
  const others = readSessions().filter((session) => session.id !== id);
  const candidates = [saved, ...others];
  let sessions = candidates.slice(0, MAX_SESSIONS);
  let outOfSpace = false;
  while (!writeSessions(sessions)) {
    if (sessions.length === 1) return { saved: false, dropped: [], outOfSpace: false };
    sessions = sessions.slice(0, -1);
    outOfSpace = true;
  }
  return { saved: true, dropped: candidates.slice(sessions.length).map((session) => session.name), outOfSpace };
};

export const deleteSession = (id) => {
  writeSessions(readSessions().filter((session) => session.id !== id));
};
