import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  parseQuranEncRegistry,
  parseTanzilMetadata,
  parseUthmaniCsv,
} from "./parsers.js";
import { resolveDefaultCacheDir, resolveDefaultDbPath } from "./paths.js";
import {
  DEFAULT_TRANSLATION_KEYS,
  EXPECTED_VERSE_COUNT,
  EXTERNAL_TAFSIR_KEYS,
  EXTERNAL_TAFSIR_REGISTRY,
  getExternalTafsir,
  initializeSchema,
  isExternalTafsirKey,
  listExternalTafsirs,
  rebuildTranslationsFts,
  verifyDatabase,
  type ExternalTafsirKey,
} from "./schema.js";
import {
  QuranDataIntegrityError,
  QuranValidationError,
  isChapterNumber,
  isRecord,
  isVerseNumber,
  parseTranslationKey,
  type CheckForUpdatesResult,
  type DatabaseVerificationReport,
  type RemoteTranslationEntry,
  type TranslationKey,
  type UpdateAvailableEntry,
} from "./types.js";
import { extractZipEntry } from "./zip.js";

export {
  EXTERNAL_TAFSIR_KEYS,
  EXTERNAL_TAFSIR_REGISTRY,
  listExternalTafsirs,
  type ExternalTafsirKey,
};

export const HAFS_ZIP_URL = "https://quranenc.com/downloads/assets/Hafs_20.zip";
export const TANZIL_METADATA_URL =
  "https://tanzil.net/res/text/metadata/quran-data.js";
export const QURANENC_LIST_URL =
  "https://quranenc.com/api/v1/translations/list/";

export interface IngestCacheOptions {
  readonly cacheDir?: string;
  readonly forceRefresh?: boolean;
}

export interface BuildDatabaseOptions extends IngestCacheOptions {
  readonly dbPath: string;
  readonly translationKeys?: readonly string[];
}

export interface InitDatabaseOptions extends IngestCacheOptions {
  readonly dbPath?: string;
  readonly translations?: readonly string[];
}

export interface SyncTranslationsResult {
  readonly checked: number;
  readonly updated: readonly {
    readonly key: TranslationKey;
    readonly fromVersion: string;
    readonly toVersion: string;
  }[];
  readonly upToDate: readonly TranslationKey[];
  readonly report: DatabaseVerificationReport;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new QuranDataIntegrityError(
      `Failed to download ${url}: HTTP ${response.status} ${response.statusText}`
    );
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length === 0) {
    throw new QuranDataIntegrityError(`Empty response received from ${url}`);
  }
  return buffer;
}

async function downloadWithCache(
  url: string,
  cachePath: string,
  forceRefresh = false
): Promise<Buffer> {
  if (!forceRefresh && existsSync(cachePath) && statSync(cachePath).size > 0) {
    return readFileSync(cachePath);
  }

  mkdirSync(dirname(cachePath), { recursive: true });
  const payload = await fetchBuffer(url);
  const tmpPath = `${cachePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, payload);
  renameSync(tmpPath, cachePath);
  return payload;
}

export async function fetchRemoteTranslations(
  languageFilter?: string
): Promise<readonly RemoteTranslationEntry[]> {
  const response = await fetch(QURANENC_LIST_URL);
  if (!response.ok) {
    throw new QuranDataIntegrityError(
      `Failed to fetch QuranEnc registry: HTTP ${response.status} ${response.statusText}`
    );
  }
  const payload: unknown = await response.json();
  const all = parseQuranEncRegistry(payload);

  if (languageFilter === undefined) {
    return all;
  }

  const normalized = languageFilter.trim().toLowerCase();
  if (normalized.length === 0) {
    throw new QuranValidationError("Language filter cannot be empty");
  }

  return all.filter((entry) => entry.language === normalized);
}

function readExternalTranslationRows(
  sqlitePath: string,
  key: TranslationKey
): readonly {
  readonly chapter: number;
  readonly verse: number;
  readonly text: string;
  readonly footnotes: string | null;
}[] {
  const sourceDb = new DatabaseSync(sqlitePath, { open: true, readOnly: true });
  try {
    const rawRows = sourceDb
      .prepare(
        "SELECT sura, aya, translation, footnotes FROM translations ORDER BY sura ASC, aya ASC"
      )
      .all();

    const parsed: {
      readonly chapter: number;
      readonly verse: number;
      readonly text: string;
      readonly footnotes: string | null;
    }[] = [];

    for (const row of rawRows) {
      if (!isRecord(row)) {
        throw new QuranDataIntegrityError(
          `Malformed translation row in ${key} SQLite source`
        );
      }

      const sura = row.sura;
      const aya = row.aya;
      const text = row.translation;
      const rawFootnotes = row.footnotes;

      if (!isChapterNumber(sura) || !isVerseNumber(aya) || typeof text !== "string") {
        throw new QuranDataIntegrityError(
          `Invalid verse coordinates or text in ${key} SQLite source`
        );
      }

      const footnotes =
        typeof rawFootnotes === "string" && rawFootnotes.trim().length > 0
          ? rawFootnotes
          : null;

      parsed.push({
        chapter: sura,
        verse: aya,
        text,
        footnotes,
      });
    }

    if (parsed.length !== EXPECTED_VERSE_COUNT) {
      throw new QuranDataIntegrityError(
        `Translation source "${key}" contained ${parsed.length} rows, expected ${EXPECTED_VERSE_COUNT}`
      );
    }

    return parsed;
  } finally {
    sourceDb.close();
  }
}

export async function ingestTranslationEntry(
  db: DatabaseSync,
  entry: RemoteTranslationEntry,
  options: IngestCacheOptions = {}
): Promise<void> {
  const cacheDir = options.cacheDir ?? resolveDefaultCacheDir();
  const safeVersion = entry.version.replace(/[^a-zA-Z0-9._-]/g, "_");
  const sqliteCachePath = join(
    cacheDir,
    "translations",
    `${entry.key}_v${safeVersion}.sqlite`
  );

  await downloadWithCache(
    entry.databaseUncompressedUrl,
    sqliteCachePath,
    options.forceRefresh ?? false
  );

  const rows = readExternalTranslationRows(sqliteCachePath, entry.key);

  const upsertSource = db.prepare(`
    INSERT INTO translation_sources (
      key, language, title, description, direction, version, last_update, source_name, source_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      language = excluded.language,
      title = excluded.title,
      description = excluded.description,
      direction = excluded.direction,
      version = excluded.version,
      last_update = excluded.last_update,
      source_name = excluded.source_name,
      source_url = excluded.source_url
  `);

  const deleteExisting = db.prepare(
    "DELETE FROM translations WHERE translation_key = ?"
  );

  const insertTranslation = db.prepare(`
    INSERT INTO translations (translation_key, chapter, verse, text, footnotes)
    VALUES (?, ?, ?, ?, ?)
  `);

  db.exec("BEGIN");
  try {
    upsertSource.run(
      entry.key,
      entry.language,
      entry.title,
      entry.description,
      entry.direction,
      entry.version,
      entry.lastUpdate,
      entry.sourceName,
      entry.sourceUrl
    );
    deleteExisting.run(entry.key);
    for (const row of rows) {
      insertTranslation.run(
        entry.key,
        row.chapter,
        row.verse,
        row.text,
        row.footnotes
      );
    }
    db.exec("COMMIT");
  } catch (error: unknown) {
    db.exec("ROLLBACK");
    throw error;
  }
}

async function resolveEntriesForKeys(
  keys: readonly string[],
  allowEmpty = false
): Promise<readonly RemoteTranslationEntry[]> {
  const uniqueKeys = [...new Set(keys.map((key) => parseTranslationKey(key)))];
  if (uniqueKeys.length === 0) {
    if (allowEmpty) {
      return [];
    }
    throw new QuranValidationError("At least one translation key is required");
  }

  const needsQuranEncRegistry = uniqueKeys.some(
    (key) => getExternalTafsir(key) === undefined
  );

  const byKey = new Map<string, RemoteTranslationEntry>();
  if (needsQuranEncRegistry) {
    const registry = await fetchRemoteTranslations();
    for (const item of registry) {
      byKey.set(item.key, item);
    }
  }

  const resolved: RemoteTranslationEntry[] = [];
  const missing: string[] = [];

  for (const key of uniqueKeys) {
    const match = getExternalTafsir(key) ?? byKey.get(key);
    if (!match) {
      missing.push(key);
    } else {
      resolved.push(match);
    }
  }

  if (missing.length > 0) {
    throw new QuranValidationError(
      `Unknown translation key(s): ${missing.join(", ")}`
    );
  }

  return resolved;
}

export async function buildDatabase(
  options: BuildDatabaseOptions
): Promise<DatabaseVerificationReport> {
  const dbPath = resolve(options.dbPath);
  const cacheDir = options.cacheDir ?? resolveDefaultCacheDir();
  const forceRefresh = options.forceRefresh ?? false;
  const requestedKeys =
    options.translationKeys === undefined
      ? [...DEFAULT_TRANSLATION_KEYS]
      : options.translationKeys;

  const [hafsZip, tanzilJs, selectedEntries] = await Promise.all([
    downloadWithCache(HAFS_ZIP_URL, join(cacheDir, "Hafs_20.zip"), forceRefresh),
    downloadWithCache(
      TANZIL_METADATA_URL,
      join(cacheDir, "quran-data.js"),
      forceRefresh
    ),
    resolveEntriesForKeys(requestedKeys, true),
  ]);

  const csvBuffer = extractZipEntry(hafsZip, "Quran_text.csv");
  const verses = parseUthmaniCsv(csvBuffer.toString("utf8"));
  const { chapters, juz } = parseTanzilMetadata(tanzilJs.toString("utf8"));

  mkdirSync(dirname(dbPath), { recursive: true });
  const tmpDbPath = `${dbPath}.${process.pid}.tmp`;
  if (existsSync(tmpDbPath)) {
    unlinkSync(tmpDbPath);
  }

  const db = new DatabaseSync(tmpDbPath);
  let report: DatabaseVerificationReport;

  try {
    initializeSchema(db);

    const insertVerse = db.prepare(
      "INSERT INTO verses (chapter, verse, arabic) VALUES (?, ?, ?)"
    );
    const insertChapter = db.prepare(
      `INSERT INTO chapters (id, start, ayas, ord, rukus, arname, tname, enname, type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertJuz = db.prepare(
      "INSERT INTO juz (id, surah, ayah) VALUES (?, ?, ?)"
    );

    db.exec("BEGIN");
    try {
      for (const verse of verses) {
        insertVerse.run(verse.chapter, verse.verse, verse.arabic);
      }
      for (const chapter of chapters) {
        insertChapter.run(
          chapter.id,
          chapter.start,
          chapter.ayas,
          chapter.ord,
          chapter.rukus,
          chapter.arname,
          chapter.tname,
          chapter.enname,
          chapter.type
        );
      }
      for (const item of juz) {
        insertJuz.run(item.id, item.surah, item.ayah);
      }
      db.exec("COMMIT");
    } catch (error: unknown) {
      db.exec("ROLLBACK");
      throw error;
    }

    for (const entry of selectedEntries) {
      await ingestTranslationEntry(db, entry, { cacheDir, forceRefresh });
    }

    rebuildTranslationsFts(db);
    db.exec("VACUUM;");
    db.exec("PRAGMA optimize;");

    report = verifyDatabase(
      db,
      selectedEntries.map((entry) => entry.key)
    );
  } catch (error: unknown) {
    db.close();
    if (existsSync(tmpDbPath)) {
      unlinkSync(tmpDbPath);
    }
    throw error;
  }

  db.close();
  renameSync(tmpDbPath, dbPath);
  return report;
}

export async function initDatabase(
  options: InitDatabaseOptions = {}
): Promise<DatabaseVerificationReport> {
  const dbPath = options.dbPath ? resolve(options.dbPath) : resolveDefaultDbPath();
  const cacheDir = options.cacheDir ?? resolveDefaultCacheDir();
  const forceRefresh = options.forceRefresh ?? false;
  const requestedKeys =
    options.translations === undefined
      ? [...DEFAULT_TRANSLATION_KEYS]
      : options.translations;

  const normalizedKeys = [
    ...new Set(requestedKeys.map((key) => parseTranslationKey(key))),
  ];

  if (!existsSync(dbPath)) {
    return buildDatabase({
      dbPath,
      cacheDir,
      forceRefresh,
      translationKeys: normalizedKeys,
    });
  }

  const readDb = new DatabaseSync(dbPath, { open: true, readOnly: true });
  const existingKeys = new Set<string>();
  try {
    const rawRows = readDb
      .prepare("SELECT key FROM translation_sources ORDER BY key ASC")
      .all();
    for (const row of rawRows) {
      if (isRecord(row) && typeof row.key === "string") {
        existingKeys.add(row.key);
      }
    }
  } finally {
    readDb.close();
  }

  const keysToInstall = forceRefresh
    ? normalizedKeys
    : normalizedKeys.filter((key) => !existingKeys.has(key));

  const entriesToInstall =
    keysToInstall.length > 0
      ? await resolveEntriesForKeys(keysToInstall, false)
      : [];

  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    for (const entry of entriesToInstall) {
      await ingestTranslationEntry(db, entry, { cacheDir, forceRefresh });
    }
    if (entriesToInstall.length > 0) {
      rebuildTranslationsFts(db);
    }

    const expectedKeys =
      normalizedKeys.length > 0
        ? normalizedKeys
        : existingKeys.size === 0
          ? []
          : undefined;
    return verifyDatabase(db, expectedKeys);
  } finally {
    db.close();
  }
}

export async function installTranslations(
  dbPath: string,
  keys: readonly string[],
  options: IngestCacheOptions = {}
): Promise<DatabaseVerificationReport> {
  const resolvedDbPath = resolve(dbPath);
  const uniqueKeys = [...new Set(keys.map((key) => parseTranslationKey(key)))];
  if (uniqueKeys.length === 0) {
    throw new QuranValidationError("At least one translation key is required");
  }

  if (!existsSync(resolvedDbPath)) {
    return buildDatabase({
      dbPath: resolvedDbPath,
      cacheDir: options.cacheDir,
      forceRefresh: options.forceRefresh,
      translationKeys: uniqueKeys,
    });
  }

  const entries = await resolveEntriesForKeys(uniqueKeys, false);
  const db = new DatabaseSync(resolvedDbPath);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    for (const entry of entries) {
      await ingestTranslationEntry(db, entry, options);
    }
    rebuildTranslationsFts(db);
    return verifyDatabase(
      db,
      entries.map((entry) => entry.key)
    );
  } finally {
    db.close();
  }
}

export async function checkForUpdates(
  dbPath: string
): Promise<CheckForUpdatesResult> {
  const resolvedDbPath = resolve(dbPath);
  if (!existsSync(resolvedDbPath)) {
    throw new QuranDataIntegrityError(
      `Quran SQLite database not found at "${resolvedDbPath}". Initialize it with await init() or "npx noble-quran init".`
    );
  }

  const db = new DatabaseSync(resolvedDbPath, { open: true, readOnly: true });
  let rawInstalled: readonly unknown[];
  try {
    rawInstalled = db
      .prepare(
        "SELECT key, title, version, last_update FROM translation_sources ORDER BY key ASC"
      )
      .all();
  } finally {
    db.close();
  }

  const registry = await fetchRemoteTranslations();
  const byKey = new Map<string, RemoteTranslationEntry>();
  for (const item of registry) {
    byKey.set(item.key, item);
  }

  const updatesAvailable: UpdateAvailableEntry[] = [];
  const upToDate: TranslationKey[] = [];

  for (const row of rawInstalled) {
    if (!isRecord(row)) {
      continue;
    }
    const key = parseTranslationKey(row.key);
    if (isExternalTafsirKey(key)) {
      continue;
    }

    const localTitle = typeof row.title === "string" ? row.title : key;
    const localVersion = typeof row.version === "string" ? row.version : "";
    const localLastUpdate =
      typeof row.last_update === "number" ? row.last_update : null;

    const remote = byKey.get(key);
    if (!remote) {
      upToDate.push(key);
      continue;
    }

    const needsUpdate =
      remote.version !== localVersion ||
      (remote.lastUpdate !== null && remote.lastUpdate !== localLastUpdate);

    if (needsUpdate) {
      updatesAvailable.push({
        key,
        title: remote.title || localTitle,
        localVersion,
        remoteVersion: remote.version,
      });
    } else {
      upToDate.push(key);
    }
  }

  return {
    checked: updatesAvailable.length + upToDate.length,
    updatesAvailable,
    upToDate,
  };
}

export async function syncTranslations(
  dbPath: string,
  options: IngestCacheOptions = {}
): Promise<SyncTranslationsResult> {
  const resolvedDbPath = resolve(dbPath);
  if (!existsSync(resolvedDbPath)) {
    throw new QuranDataIntegrityError(
      `Quran SQLite database not found at "${resolvedDbPath}". Initialize it with await init() or "npx noble-quran init".`
    );
  }

  const registry = await fetchRemoteTranslations();
  const byKey = new Map<string, RemoteTranslationEntry>();
  for (const item of registry) {
    byKey.set(item.key, item);
  }

  const db = new DatabaseSync(resolvedDbPath);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    const rawInstalled = db
      .prepare(
        "SELECT key, version, last_update FROM translation_sources ORDER BY key ASC"
      )
      .all();

    const updated: {
      readonly key: TranslationKey;
      readonly fromVersion: string;
      readonly toVersion: string;
    }[] = [];
    const upToDate: TranslationKey[] = [];

    for (const row of rawInstalled) {
      if (!isRecord(row)) {
        continue;
      }
      const key = parseTranslationKey(row.key);
      if (isExternalTafsirKey(key)) {
        continue;
      }

      const localVersion = typeof row.version === "string" ? row.version : "";
      const localLastUpdate =
        typeof row.last_update === "number" ? row.last_update : null;

      const remote = byKey.get(key);
      if (!remote) {
        upToDate.push(key);
        continue;
      }

      const needsUpdate =
        remote.version !== localVersion ||
        (remote.lastUpdate !== null && remote.lastUpdate !== localLastUpdate);

      if (needsUpdate) {
        await ingestTranslationEntry(db, remote, options);
        updated.push({
          key,
          fromVersion: localVersion,
          toVersion: remote.version,
        });
      } else {
        upToDate.push(key);
      }
    }

    if (updated.length > 0) {
      rebuildTranslationsFts(db);
    }

    const report = verifyDatabase(
      db,
      rawInstalled.length === 0 ? [] : undefined
    );
    return {
      checked: updated.length + upToDate.length,
      updated,
      upToDate,
      report,
    };
  } finally {
    db.close();
  }
}
