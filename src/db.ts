import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveDefaultDbPath } from "./paths.js";
import {
  buildSearchQuery,
  buildSelectVersesQuery,
  normalizeTranslationSelectors,
  resolveTranslationKeys,
  sanitizeFtsQuery,
} from "./query-builder.js";
import { formatAttribution } from "./schema.js";
import {
  QuranDataIntegrityError,
  QuranValidationError,
  isChapterNumber,
  isJuzNumber,
  isRecord,
  isRevelationType,
  isTextDirection,
  isTranslationKey,
  isVerseNumber,
  parseChapterNumber,
  parseJuzNumber,
  parseNonNegativeInt,
  parseVerseNumber,
  type ChapterMeta,
  type ChapterNumber,
  type JuzMeta,
  type QuranOptions,
  type SearchOptions,
  type SearchResult,
  type SelectFilter,
  type SelectOptions,
  type TranslationEntry,
  type TranslationKey,
  type TranslationSource,
  type VerseNumber,
  type VerseQueryOptions,
  type VerseResult,
} from "./types.js";

const DEFAULT_SEARCH_LIMIT = 50;

export { resolveDefaultDbPath };

function parseSourceRow(row: unknown): TranslationSource {
  if (!isRecord(row)) {
    throw new QuranDataIntegrityError("Malformed translation_sources row");
  }

  const key = row.key;
  const language = row.language;
  const title = row.title;
  const description = row.description;
  const direction = row.direction;
  const version = row.version;
  const lastUpdate = row.last_update;
  const sourceName = row.source_name;
  const sourceUrl = row.source_url;

  if (
    !isTranslationKey(key) ||
    typeof language !== "string" ||
    typeof title !== "string" ||
    !isTextDirection(direction) ||
    typeof version !== "string" ||
    typeof sourceName !== "string" ||
    typeof sourceUrl !== "string"
  ) {
    throw new QuranDataIntegrityError("Invalid columns in translation_sources row");
  }

  return {
    key,
    language,
    title,
    description: typeof description === "string" ? description : null,
    direction,
    version,
    lastUpdate: typeof lastUpdate === "number" ? lastUpdate : null,
    sourceName,
    sourceUrl,
    attribution: formatAttribution({ sourceName, title, version }),
  };
}

function parseChapterRow(row: unknown): ChapterMeta {
  if (!isRecord(row)) {
    throw new QuranDataIntegrityError("Malformed chapters row");
  }

  const id = row.id;
  const start = row.start;
  const ayas = row.ayas;
  const ord = row.ord;
  const rukus = row.rukus;
  const arname = row.arname;
  const tname = row.tname;
  const enname = row.enname;
  const type = row.type;

  if (
    !isChapterNumber(id) ||
    typeof start !== "number" ||
    typeof ayas !== "number" ||
    typeof ord !== "number" ||
    typeof rukus !== "number" ||
    typeof arname !== "string" ||
    typeof tname !== "string" ||
    typeof enname !== "string" ||
    !isRevelationType(type)
  ) {
    throw new QuranDataIntegrityError("Invalid columns in chapters row");
  }

  return { id, start, ayas, ord, rukus, arname, tname, enname, type };
}

function parseJuzRow(row: unknown): JuzMeta {
  if (!isRecord(row)) {
    throw new QuranDataIntegrityError("Malformed juz row");
  }

  const id = row.id;
  const surah = row.surah;
  const ayah = row.ayah;

  if (!isJuzNumber(id) || !isChapterNumber(surah) || !isVerseNumber(ayah)) {
    throw new QuranDataIntegrityError("Invalid columns in juz row");
  }

  return { id, surah, ayah };
}

interface RawVerseRow {
  readonly chapter: ChapterNumber;
  readonly verse: VerseNumber;
  readonly arabic: string;
}

function parseVerseRow(row: unknown): RawVerseRow {
  if (!isRecord(row)) {
    throw new QuranDataIntegrityError("Malformed verses row");
  }

  const chapter = row.chapter;
  const verse = row.verse;
  const arabic = row.arabic;

  if (
    !isChapterNumber(chapter) ||
    !isVerseNumber(verse) ||
    typeof arabic !== "string"
  ) {
    throw new QuranDataIntegrityError("Invalid columns in verses row");
  }

  return { chapter, verse, arabic };
}

function parseSearchRow(row: unknown): SearchResult {
  if (!isRecord(row)) {
    throw new QuranDataIntegrityError("Malformed search row");
  }

  const chapter = row.chapter;
  const verse = row.verse;
  const arabic = row.arabic;
  const translationKey = row.translation_key;
  const text = row.text;
  const footnotes = row.footnotes;
  const language = row.language;
  const title = row.title;
  const version = row.version;
  const sourceName = row.source_name;
  const sourceUrl = row.source_url;

  if (
    !isChapterNumber(chapter) ||
    !isVerseNumber(verse) ||
    typeof arabic !== "string" ||
    !isTranslationKey(translationKey) ||
    typeof text !== "string" ||
    typeof language !== "string" ||
    typeof title !== "string" ||
    typeof version !== "string" ||
    typeof sourceName !== "string" ||
    typeof sourceUrl !== "string"
  ) {
    throw new QuranDataIntegrityError("Invalid columns in search row");
  }

  return {
    chapter,
    verse,
    arabic,
    translation: {
      key: translationKey,
      language,
      title,
      text,
      footnotes: typeof footnotes === "string" ? footnotes : null,
      version,
      sourceName,
      sourceUrl,
      attribution: formatAttribution({ sourceName, title, version }),
    },
  };
}

export interface QuranClient {
  getVerse(
    chapter: number,
    verse: number,
    options?: VerseQueryOptions
  ): Promise<VerseResult | null>;
  getChapter(
    chapter: number,
    options?: VerseQueryOptions
  ): Promise<VerseResult[]>;
  select(
    filter?: SelectFilter,
    options?: SelectOptions
  ): Promise<VerseResult[]>;
  getChapterMeta(): Promise<ChapterMeta[]>;
  getChapterMeta(chapter: number): Promise<ChapterMeta>;
  getJuz(): Promise<JuzMeta[]>;
  getJuz(juz: number): Promise<JuzMeta>;
  search(query: string, options?: SearchOptions): Promise<SearchResult[]>;
  listTranslations(): Promise<TranslationSource[]>;
  close(): void;
}

export function createQuran(options: QuranOptions = {}): QuranClient {
  const dbPath = options.dbPath ? resolve(options.dbPath) : resolveDefaultDbPath();
  let db: DatabaseSync | null = null;
  let cachedSources: TranslationSource[] | null = null;

  function openDb(): DatabaseSync {
    if (db !== null) {
      return db;
    }
    if (!existsSync(dbPath)) {
      throw new QuranDataIntegrityError(
        `Quran SQLite database not found at "${dbPath}". Run "npm run build:db" or specify a valid dbPath.`
      );
    }
    db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    return db;
  }

  function loadSources(): TranslationSource[] {
    if (cachedSources !== null) {
      return cachedSources;
    }
    const conn = openDb();
    const rows = conn
      .prepare(
        `SELECT key, language, title, description, direction, version, last_update, source_name, source_url
         FROM translation_sources
         ORDER BY key ASC`
      )
      .all();
    cachedSources = rows.map(parseSourceRow);
    return cachedSources;
  }

  function hydrateVerses(
    verses: readonly RawVerseRow[],
    translationKeys: readonly TranslationKey[],
    sources: readonly TranslationSource[]
  ): VerseResult[] {
    if (verses.length === 0) {
      return [];
    }

    if (translationKeys.length === 0) {
      return verses.map((row) => ({
        chapter: row.chapter,
        verse: row.verse,
        arabic: row.arabic,
        translations: {},
      }));
    }

    const sourceByKey = new Map<TranslationKey, TranslationSource>();
    for (const source of sources) {
      sourceByKey.set(source.key, source);
    }

    const conn = openDb();
    const keyPlaceholders = translationKeys.map(() => "?").join(", ");
    const lookupStmt = conn.prepare(
      `SELECT translation_key, text, footnotes
       FROM translations
       WHERE chapter = ? AND verse = ? AND translation_key IN (${keyPlaceholders})
       ORDER BY translation_key ASC`
    );

    return verses.map((verseRow) => {
      const rawEntries = lookupStmt.all(
        verseRow.chapter,
        verseRow.verse,
        ...translationKeys
      );
      const translations: Record<string, TranslationEntry> = {};

      for (const rawEntry of rawEntries) {
        if (!isRecord(rawEntry)) {
          continue;
        }
        const key = rawEntry.translation_key;
        const text = rawEntry.text;
        const footnotes = rawEntry.footnotes;
        if (!isTranslationKey(key) || typeof text !== "string") {
          throw new QuranDataIntegrityError("Invalid columns in translations row");
        }
        const source = sourceByKey.get(key);
        if (!source) {
          throw new QuranDataIntegrityError(
            `Missing translation_sources record for "${key}"`
          );
        }
        translations[key] = {
          key,
          language: source.language,
          title: source.title,
          text,
          footnotes: typeof footnotes === "string" ? footnotes : null,
          version: source.version,
          sourceName: source.sourceName,
          sourceUrl: source.sourceUrl,
          attribution: source.attribution,
        };
      }

      return {
        chapter: verseRow.chapter,
        verse: verseRow.verse,
        arabic: verseRow.arabic,
        translations,
      };
    });
  }

  async function select(
    filter: SelectFilter = {},
    selectOptions: SelectOptions = {}
  ): Promise<VerseResult[]> {
    const selectors = normalizeTranslationSelectors(selectOptions.translations);
    const query = buildSelectVersesQuery(filter, selectOptions);
    if (query === null) {
      return [];
    }

    const sources = selectors.length > 0 ? loadSources() : [];
    const translationKeys = resolveTranslationKeys(selectors, sources);

    const conn = openDb();
    const rows = conn.prepare(query.sql).all(...query.params).map(parseVerseRow);
    return hydrateVerses(rows, translationKeys, sources);
  }

  async function getVerse(
    chapter: number,
    verse: number,
    verseOptions: VerseQueryOptions = {}
  ): Promise<VerseResult | null> {
    const validChapter = parseChapterNumber(chapter);
    const validVerse = parseVerseNumber(verse);
    const results = await select(
      { chapter: validChapter, verse: validVerse },
      { translations: verseOptions.translations, limit: 1 }
    );
    return results[0] ?? null;
  }

  async function getChapter(
    chapter: number,
    chapterOptions: VerseQueryOptions = {}
  ): Promise<VerseResult[]> {
    const validChapter = parseChapterNumber(chapter);
    return select(
      { chapter: validChapter },
      { translations: chapterOptions.translations }
    );
  }

  async function getChapterMeta(): Promise<ChapterMeta[]>;
  async function getChapterMeta(chapter: number): Promise<ChapterMeta>;
  async function getChapterMeta(
    chapter?: number
  ): Promise<ChapterMeta | ChapterMeta[]> {
    const conn = openDb();
    if (chapter === undefined) {
      const rows = conn
        .prepare(
          "SELECT id, start, ayas, ord, rukus, arname, tname, enname, type FROM chapters ORDER BY id ASC"
        )
        .all();
      return rows.map(parseChapterRow);
    }

    const validChapter = parseChapterNumber(chapter);
    const row = conn
      .prepare(
        "SELECT id, start, ayas, ord, rukus, arname, tname, enname, type FROM chapters WHERE id = ?"
      )
      .get(validChapter);
    if (!row) {
      throw new QuranDataIntegrityError(`Chapter metadata missing for ${validChapter}`);
    }
    return parseChapterRow(row);
  }

  async function getJuz(): Promise<JuzMeta[]>;
  async function getJuz(juz: number): Promise<JuzMeta>;
  async function getJuz(juz?: number): Promise<JuzMeta | JuzMeta[]> {
    const conn = openDb();
    if (juz === undefined) {
      const rows = conn
        .prepare("SELECT id, surah, ayah FROM juz ORDER BY id ASC")
        .all();
      return rows.map(parseJuzRow);
    }

    const validJuz = parseJuzNumber(juz);
    const row = conn
      .prepare("SELECT id, surah, ayah FROM juz WHERE id = ?")
      .get(validJuz);
    if (!row) {
      throw new QuranDataIntegrityError(`Juz metadata missing for ${validJuz}`);
    }
    return parseJuzRow(row);
  }

  async function search(
    query: string,
    searchOptions: SearchOptions = {}
  ): Promise<SearchResult[]> {
    const ftsQuery = sanitizeFtsQuery(query);
    const limit =
      searchOptions.limit !== undefined
        ? parseNonNegativeInt(searchOptions.limit, "limit")
        : DEFAULT_SEARCH_LIMIT;
    const offset =
      searchOptions.offset !== undefined
        ? parseNonNegativeInt(searchOptions.offset, "offset")
        : 0;

    if (searchOptions.translation !== undefined && searchOptions.language !== undefined) {
      throw new QuranValidationError(
        'Pass either "translation" or "language" in search options, not both'
      );
    }

    const sources = loadSources();
    let translationKeys: readonly TranslationKey[] = [];

    if (searchOptions.translation !== undefined) {
      const selectors = normalizeTranslationSelectors(searchOptions.translation);
      translationKeys = resolveTranslationKeys(selectors, sources);
    } else if (searchOptions.language !== undefined) {
      const selectors = normalizeTranslationSelectors(searchOptions.language);
      translationKeys = resolveTranslationKeys(selectors, sources);
    }

    const built = buildSearchQuery(ftsQuery, translationKeys, limit, offset);
    const conn = openDb();
    const rows = conn.prepare(built.sql).all(...built.params);
    return rows.map(parseSearchRow);
  }

  async function listTranslations(): Promise<TranslationSource[]> {
    return [...loadSources()];
  }

  function close(): void {
    if (db !== null) {
      db.close();
      db = null;
    }
    cachedSources = null;
  }

  return {
    getVerse,
    getChapter,
    select,
    getChapterMeta,
    getJuz,
    search,
    listTranslations,
    close,
  };
}
