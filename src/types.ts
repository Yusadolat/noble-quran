export type ChapterNumber = number & { readonly __brand: "ChapterNumber" };
export type VerseNumber = number & { readonly __brand: "VerseNumber" };
export type JuzNumber = number & { readonly __brand: "JuzNumber" };
export type TranslationKey = string & { readonly __brand: "TranslationKey" };

export type TextDirection = "ltr" | "rtl";
export type RevelationType = "Meccan" | "Medinan";

export class QuranValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuranValidationError";
  }
}

export class QuranDataIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuranDataIntegrityError";
  }
}

const TRANSLATION_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isChapterNumber(value: unknown): value is ChapterNumber {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 114
  );
}

export function isVerseNumber(value: unknown): value is VerseNumber {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export function isJuzNumber(value: unknown): value is JuzNumber {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 30
  );
}

export function isTranslationKey(value: unknown): value is TranslationKey {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    TRANSLATION_KEY_PATTERN.test(value)
  );
}

export function isTextDirection(value: unknown): value is TextDirection {
  return value === "ltr" || value === "rtl";
}

export function isRevelationType(value: unknown): value is RevelationType {
  return value === "Meccan" || value === "Medinan";
}

export function parseChapterNumber(value: unknown): ChapterNumber {
  if (!isChapterNumber(value)) {
    throw new QuranValidationError(
      `Invalid chapter number: expected integer between 1 and 114, received ${String(value)}`
    );
  }
  return value;
}

export function parseVerseNumber(value: unknown): VerseNumber {
  if (!isVerseNumber(value)) {
    throw new QuranValidationError(
      `Invalid verse number: expected positive integer, received ${String(value)}`
    );
  }
  return value;
}

export function parseJuzNumber(value: unknown): JuzNumber {
  if (!isJuzNumber(value)) {
    throw new QuranValidationError(
      `Invalid juz number: expected integer between 1 and 30, received ${String(value)}`
    );
  }
  return value;
}

export function parseTranslationKey(value: unknown): TranslationKey {
  if (!isTranslationKey(value)) {
    throw new QuranValidationError(
      `Invalid translation key: expected lowercase identifier, received ${String(value)}`
    );
  }
  return value;
}

export function parseNonNegativeInt(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new QuranValidationError(
      `Invalid ${fieldName}: expected non-negative integer, received ${String(value)}`
    );
  }
  return value;
}

export function parsePositiveInt(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new QuranValidationError(
      `Invalid ${fieldName}: expected positive integer, received ${String(value)}`
    );
  }
  return value;
}

export interface TranslationSource {
  readonly key: TranslationKey;
  readonly language: string;
  readonly title: string;
  readonly description: string | null;
  readonly direction: TextDirection;
  readonly version: string;
  readonly lastUpdate: number | null;
  readonly sourceName: string;
  readonly sourceUrl: string;
  readonly attribution: string;
}

export interface TranslationEntry {
  readonly key: TranslationKey;
  readonly language: string;
  readonly title: string;
  readonly text: string;
  readonly footnotes: string | null;
  readonly version: string;
  readonly sourceName: string;
  readonly sourceUrl: string;
  readonly attribution: string;
}

export interface VerseResult {
  readonly chapter: ChapterNumber;
  readonly verse: VerseNumber;
  readonly arabic: string;
  readonly translations: Readonly<Record<string, TranslationEntry>>;
}

export interface ChapterMeta {
  readonly id: ChapterNumber;
  readonly start: number;
  readonly ayas: number;
  readonly ord: number;
  readonly rukus: number;
  readonly arname: string;
  readonly tname: string;
  readonly enname: string;
  readonly type: RevelationType;
}

export interface JuzMeta {
  readonly id: JuzNumber;
  readonly surah: ChapterNumber;
  readonly ayah: VerseNumber;
}

export interface SearchResult {
  readonly chapter: ChapterNumber;
  readonly verse: VerseNumber;
  readonly arabic: string;
  readonly translation: TranslationEntry;
}

export type TranslationSelector = string | readonly string[];

export interface VerseQueryOptions {
  readonly translations?: TranslationSelector;
}

export interface SelectFilter {
  readonly chapter?: number;
  readonly verse?: number | readonly number[];
}

export interface SelectOptions {
  readonly translations?: TranslationSelector;
  readonly limit?: number;
  readonly offset?: number;
}

export interface SearchOptions {
  readonly translation?: string;
  readonly language?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface QuranOptions {
  readonly dbPath?: string;
  readonly cacheDir?: string;
  readonly autoDownload?: boolean;
}

export interface RemoteTranslationEntry {
  readonly key: TranslationKey;
  readonly language: string;
  readonly title: string;
  readonly description: string | null;
  readonly direction: TextDirection;
  readonly version: string;
  readonly lastUpdate: number | null;
  readonly sourceName: string;
  readonly sourceUrl: string;
  readonly databaseUncompressedUrl: string;
}

export interface UpdateAvailableEntry {
  readonly key: TranslationKey;
  readonly title: string;
  readonly localVersion: string;
  readonly remoteVersion: string;
}

export interface CheckForUpdatesResult {
  readonly checked: number;
  readonly updatesAvailable: readonly UpdateAvailableEntry[];
  readonly upToDate: readonly TranslationKey[];
}

export interface DatabaseVerificationReport {
  readonly verseCount: number;
  readonly chapterCount: number;
  readonly juzCount: number;
  readonly ftsRowCount: number;
  readonly translations: readonly {
    readonly key: TranslationKey;
    readonly language: string;
    readonly version: string;
    readonly rowCount: number;
    readonly sourceName: string;
    readonly sourceUrl: string;
  }[];
}
