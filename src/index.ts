import {
  createQuran,
  resolveDefaultDbPath,
  type QuranClient,
} from "./db.js";
import type {
  ChapterMeta,
  JuzMeta,
  SearchOptions,
  SearchResult,
  SelectFilter,
  SelectOptions,
  TranslationSource,
  VerseQueryOptions,
  VerseResult,
} from "./types.js";

let defaultClient: QuranClient | null = null;

function getDefaultClient(): QuranClient {
  if (defaultClient === null) {
    defaultClient = createQuran();
  }
  return defaultClient;
}

export async function getVerse(
  chapter: number,
  verse: number,
  options?: VerseQueryOptions
): Promise<VerseResult | null> {
  return getDefaultClient().getVerse(chapter, verse, options);
}

export async function getChapter(
  chapter: number,
  options?: VerseQueryOptions
): Promise<VerseResult[]> {
  return getDefaultClient().getChapter(chapter, options);
}

export async function select(
  filter?: SelectFilter,
  options?: SelectOptions
): Promise<VerseResult[]> {
  return getDefaultClient().select(filter, options);
}

export function getChapterMeta(): Promise<ChapterMeta[]>;
export function getChapterMeta(chapter: number): Promise<ChapterMeta>;
export function getChapterMeta(
  chapter?: number
): Promise<ChapterMeta | ChapterMeta[]> {
  if (chapter === undefined) {
    return getDefaultClient().getChapterMeta();
  }
  return getDefaultClient().getChapterMeta(chapter);
}

export function getJuz(): Promise<JuzMeta[]>;
export function getJuz(juz: number): Promise<JuzMeta>;
export function getJuz(juz?: number): Promise<JuzMeta | JuzMeta[]> {
  if (juz === undefined) {
    return getDefaultClient().getJuz();
  }
  return getDefaultClient().getJuz(juz);
}

export async function search(
  query: string,
  options?: SearchOptions
): Promise<SearchResult[]> {
  return getDefaultClient().search(query, options);
}

export async function listTranslations(): Promise<TranslationSource[]> {
  return getDefaultClient().listTranslations();
}

export function close(): void {
  if (defaultClient !== null) {
    defaultClient.close();
    defaultClient = null;
  }
}

export { createQuran, resolveDefaultDbPath, type QuranClient };
export {
  DEFAULT_TRANSLATION_KEYS,
  EXPECTED_CHAPTER_COUNT,
  EXPECTED_JUZ_COUNT,
  EXPECTED_VERSE_COUNT,
  QURANENC_BROWSE_BASE_URL,
  QURANENC_SOURCE_NAME,
  SCHEMA_SQL,
  initializeSchema,
  rebuildTranslationsFts,
  verifyDatabase,
} from "./schema.js";
export {
  QuranDataIntegrityError,
  QuranValidationError,
  isChapterNumber,
  isJuzNumber,
  isRevelationType,
  isTextDirection,
  isTranslationKey,
  isVerseNumber,
  parseChapterNumber,
  parseJuzNumber,
  parseTranslationKey,
  parseVerseNumber,
  type ChapterMeta,
  type ChapterNumber,
  type DatabaseVerificationReport,
  type JuzMeta,
  type JuzNumber,
  type QuranOptions,
  type RemoteTranslationEntry,
  type RevelationType,
  type SearchOptions,
  type SearchResult,
  type SelectFilter,
  type SelectOptions,
  type TextDirection,
  type TranslationEntry,
  type TranslationKey,
  type TranslationSelector,
  type TranslationSource,
  type VerseNumber,
  type VerseQueryOptions,
  type VerseResult,
} from "./types.js";
