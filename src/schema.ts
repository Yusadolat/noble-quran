import type { DatabaseSync } from "node:sqlite";
import {
  QuranDataIntegrityError,
  isRecord,
  isTranslationKey,
  parseTranslationKey,
  type DatabaseVerificationReport,
  type RemoteTranslationEntry,
  type TranslationKey,
} from "./types.js";

export const EXPECTED_VERSE_COUNT = 6236;
export const EXPECTED_CHAPTER_COUNT = 114;
export const EXPECTED_JUZ_COUNT = 30;
export const QURANENC_SOURCE_NAME = "QuranEnc.com";
export const QURANENC_BROWSE_BASE_URL = "https://quranenc.com/en/browse/";

export const DEFAULT_TRANSLATION_KEYS = [
  "english_saheeh",
  "hausa_gummi",
  "yoruba_mikail",
  "urdu_junagarhi",
] as const;

export const EXTERNAL_TAFSIR_KEYS = [
  "arabic_moyassar",
  "arabic_mokhtasar",
] as const;

export type ExternalTafsirKey = (typeof EXTERNAL_TAFSIR_KEYS)[number];

export const EXTERNAL_TAFSIR_REGISTRY = {
  arabic_moyassar: {
    key: parseTranslationKey("arabic_moyassar"),
    language: "ar",
    direction: "rtl",
    title: "Tafsir Al-Muyassar",
    description:
      "Arabic Tafsir Al-Muyassar, published by King Fahd Complex for the Printing of the Holy Quran",
    version: "1.0",
    lastUpdate: null,
    sourceName: "King Fahd Complex",
    sourceUrl: "https://qurancomplex.gov.sa/",
    databaseUncompressedUrl:
      "https://quranenc.com/downloads/sqlite/arabic_moyassar.sqlite",
  },
  arabic_mokhtasar: {
    key: parseTranslationKey("arabic_mokhtasar"),
    language: "ar",
    direction: "rtl",
    title: "Al-Mukhtasar fi Tafsir Al-Quran",
    description:
      "Al-Mukhtasar fi Tafsir Al-Quran, published by Tafsir Center for Quranic Studies (electronic publishing permitted; print rights reserved)",
    version: "1.0",
    lastUpdate: null,
    sourceName: "Tafsir Center for Quranic Studies",
    sourceUrl: "https://tafsir.net/",
    databaseUncompressedUrl:
      "https://quranenc.com/downloads/sqlite/arabic_mokhtasar.sqlite",
  },
} as const satisfies Readonly<Record<ExternalTafsirKey, RemoteTranslationEntry>>;

export function isExternalTafsirKey(value: string): value is ExternalTafsirKey {
  return Object.prototype.hasOwnProperty.call(EXTERNAL_TAFSIR_REGISTRY, value);
}

export function getExternalTafsir(key: string): RemoteTranslationEntry | undefined {
  return isExternalTafsirKey(key) ? EXTERNAL_TAFSIR_REGISTRY[key] : undefined;
}

export function listExternalTafsirs(): readonly RemoteTranslationEntry[] {
  return EXTERNAL_TAFSIR_KEYS.map((key) => EXTERNAL_TAFSIR_REGISTRY[key]);
}

export function formatAttribution(source: {
  readonly sourceName: string;
  readonly title: string;
  readonly version: string;
}): string {
  if (source.sourceName === QURANENC_SOURCE_NAME) {
    return `Source: ${QURANENC_SOURCE_NAME} (${source.title}, v${source.version})`;
  }
  return `Source: ${source.sourceName} (${source.title})`;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS verses (
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  arabic TEXT NOT NULL,
  PRIMARY KEY (chapter, verse)
);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY,
  start INTEGER NOT NULL,
  ayas INTEGER NOT NULL,
  ord INTEGER NOT NULL,
  rukus INTEGER NOT NULL,
  arname TEXT NOT NULL,
  tname TEXT NOT NULL,
  enname TEXT NOT NULL,
  type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS juz (
  id INTEGER PRIMARY KEY,
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS translation_sources (
  key TEXT PRIMARY KEY,
  language TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  direction TEXT NOT NULL,
  version TEXT NOT NULL,
  last_update INTEGER,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS translations (
  translation_key TEXT NOT NULL REFERENCES translation_sources(key) ON DELETE CASCADE,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  text TEXT NOT NULL,
  footnotes TEXT,
  PRIMARY KEY (translation_key, chapter, verse)
);

CREATE INDEX IF NOT EXISTS idx_translations_chapter_verse
  ON translations (chapter, verse);

CREATE VIRTUAL TABLE IF NOT EXISTS translations_fts USING fts5(
  translation_key UNINDEXED,
  chapter UNINDEXED,
  verse UNINDEXED,
  text,
  content='translations',
  content_rowid='rowid'
);
`;

export function initializeSchema(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);
}

export function rebuildTranslationsFts(db: DatabaseSync): void {
  db.exec("INSERT INTO translations_fts(translations_fts) VALUES('rebuild');");
}

function readSingleInt(db: DatabaseSync, sql: string, ...params: (string | number)[]): number {
  const row = db.prepare(sql).get(...params);
  if (!isRecord(row)) {
    throw new QuranDataIntegrityError(`Expected count row for query: ${sql}`);
  }
  const value = row.count;
  if (typeof value !== "number") {
    throw new QuranDataIntegrityError(`Expected numeric count for query: ${sql}`);
  }
  return value;
}

export function verifyDatabase(
  db: DatabaseSync,
  expectedTranslationKeys?: readonly string[]
): DatabaseVerificationReport {
  const errors: string[] = [];

  const verseCount = readSingleInt(db, "SELECT COUNT(*) AS count FROM verses");
  if (verseCount !== EXPECTED_VERSE_COUNT) {
    errors.push(`verses count is ${verseCount}, expected ${EXPECTED_VERSE_COUNT}`);
  }

  const emptyArabicCount = readSingleInt(
    db,
    "SELECT COUNT(*) AS count FROM verses WHERE TRIM(arabic) = ''"
  );
  if (emptyArabicCount > 0) {
    errors.push(`verses contains ${emptyArabicCount} empty Arabic rows`);
  }

  const chapterCount = readSingleInt(db, "SELECT COUNT(*) AS count FROM chapters");
  if (chapterCount !== EXPECTED_CHAPTER_COUNT) {
    errors.push(`chapters count is ${chapterCount}, expected ${EXPECTED_CHAPTER_COUNT}`);
  }

  const chapterVerseSum = readSingleInt(
    db,
    "SELECT COALESCE(SUM(ayas), 0) AS count FROM chapters"
  );
  if (chapterVerseSum !== EXPECTED_VERSE_COUNT) {
    errors.push(
      `sum of chapters.ayas is ${chapterVerseSum}, expected ${EXPECTED_VERSE_COUNT}`
    );
  }

  const juzCount = readSingleInt(db, "SELECT COUNT(*) AS count FROM juz");
  if (juzCount !== EXPECTED_JUZ_COUNT) {
    errors.push(`juz count is ${juzCount}, expected ${EXPECTED_JUZ_COUNT}`);
  }

  const rawSources = db
    .prepare(
      `SELECT key, language, version, source_name, source_url
       FROM translation_sources
       ORDER BY key ASC`
    )
    .all();

  const allowEmptyTranslations =
    expectedTranslationKeys !== undefined && expectedTranslationKeys.length === 0;

  if (rawSources.length === 0 && !allowEmptyTranslations) {
    errors.push("translation_sources is empty");
  }

  const verifiedTranslations: {
    readonly key: TranslationKey;
    readonly language: string;
    readonly version: string;
    readonly rowCount: number;
    readonly sourceName: string;
    readonly sourceUrl: string;
  }[] = [];

  const presentKeys = new Set<string>();

  for (const row of rawSources) {
    if (!isRecord(row)) {
      errors.push("Malformed row in translation_sources");
      continue;
    }

    const key = row.key;
    const language = row.language;
    const version = row.version;
    const sourceName = row.source_name;
    const sourceUrl = row.source_url;

    if (!isTranslationKey(key)) {
      errors.push(`Invalid translation_sources.key: ${String(key)}`);
      continue;
    }

    presentKeys.add(key);

    if (typeof language !== "string" || language.trim().length === 0) {
      errors.push(`Translation ${key} has empty language`);
    }
    if (typeof version !== "string" || version.trim().length === 0) {
      errors.push(`Translation ${key} has empty version`);
    }
    if (typeof sourceName !== "string" || sourceName.trim().length === 0) {
      errors.push(`Translation ${key} has empty source_name`);
    }
    if (typeof sourceUrl !== "string" || !sourceUrl.startsWith("https://")) {
      errors.push(
        `Translation ${key} has invalid source_url "${String(sourceUrl)}", expected https:// URL`
      );
    }

    const externalTafsir = getExternalTafsir(key);
    if (externalTafsir !== undefined) {
      if (sourceName === QURANENC_SOURCE_NAME) {
        errors.push(
          `External tafsir ${key} must not be attributed to "${QURANENC_SOURCE_NAME}", expected "${externalTafsir.sourceName}"`
        );
      } else if (sourceName !== externalTafsir.sourceName) {
        errors.push(
          `External tafsir ${key} has source_name "${String(sourceName)}", expected "${externalTafsir.sourceName}"`
        );
      }
      if (sourceUrl !== externalTafsir.sourceUrl) {
        errors.push(
          `External tafsir ${key} has source_url "${String(sourceUrl)}", expected "${externalTafsir.sourceUrl}"`
        );
      }
    } else {
      if (sourceName !== QURANENC_SOURCE_NAME) {
        errors.push(
          `Translation ${key} has source_name "${String(sourceName)}", expected "${QURANENC_SOURCE_NAME}"`
        );
      }
      const expectedUrl = `${QURANENC_BROWSE_BASE_URL}${key}`;
      if (sourceUrl !== expectedUrl) {
        errors.push(
          `Translation ${key} has source_url "${String(sourceUrl)}", expected "${expectedUrl}"`
        );
      }
    }

    const rowCount = readSingleInt(
      db,
      "SELECT COUNT(*) AS count FROM translations WHERE translation_key = ?",
      key
    );
    if (rowCount !== EXPECTED_VERSE_COUNT) {
      errors.push(
        `Translation ${key} has ${rowCount} rows, expected ${EXPECTED_VERSE_COUNT}`
      );
    }

    verifiedTranslations.push({
      key,
      language: typeof language === "string" ? language : "",
      version: typeof version === "string" ? version : "",
      rowCount,
      sourceName: typeof sourceName === "string" ? sourceName : "",
      sourceUrl: typeof sourceUrl === "string" ? sourceUrl : "",
    });
  }

  if (expectedTranslationKeys) {
    for (const expectedKey of expectedTranslationKeys) {
      if (!presentKeys.has(expectedKey)) {
        errors.push(`Expected translation key "${expectedKey}" is missing`);
      }
    }
  }

  const totalTranslationRows = readSingleInt(
    db,
    "SELECT COUNT(*) AS count FROM translations"
  );
  const expectedTotalRows = verifiedTranslations.length * EXPECTED_VERSE_COUNT;
  if (totalTranslationRows !== expectedTotalRows) {
    errors.push(
      `Total translations count is ${totalTranslationRows}, expected ${expectedTotalRows}`
    );
  }

  const ftsRowCount = readSingleInt(
    db,
    "SELECT COUNT(*) AS count FROM translations_fts"
  );
  if (ftsRowCount !== totalTranslationRows) {
    errors.push(
      `translations_fts count is ${ftsRowCount}, expected ${totalTranslationRows}`
    );
  }

  const ftsMatchedCount = readSingleInt(
    db,
    `SELECT COUNT(*) AS count
     FROM translations_fts
     INNER JOIN translations t ON t.rowid = translations_fts.rowid`
  );
  if (ftsMatchedCount !== totalTranslationRows) {
    errors.push(
      `translations_fts rowid join count is ${ftsMatchedCount}, expected ${totalTranslationRows}`
    );
  }

  try {
    db.exec(
      "INSERT INTO translations_fts(translations_fts) VALUES('integrity-check');"
    );
  } catch (error: unknown) {
    const isReadOnlyError =
      isRecord(error) &&
      error.errcode === 8 &&
      typeof error.message === "string" &&
      error.message.includes("readonly");
    if (!isReadOnlyError) {
      const detail = error instanceof Error ? error.message : String(error);
      errors.push(`translations_fts integrity check failed: ${detail}`);
    }
  }

  if (errors.length > 0) {
    throw new QuranDataIntegrityError(
      `Database verification failed:\n- ${errors.join("\n- ")}`
    );
  }

  return {
    verseCount,
    chapterCount,
    juzCount,
    ftsRowCount,
    translations: verifiedTranslations,
  };
}
