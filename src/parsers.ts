import {
  EXPECTED_CHAPTER_COUNT,
  EXPECTED_JUZ_COUNT,
  EXPECTED_VERSE_COUNT,
  QURANENC_BROWSE_BASE_URL,
  QURANENC_SOURCE_NAME,
} from "./schema.js";
import {
  QuranDataIntegrityError,
  isChapterNumber,
  isJuzNumber,
  isRecord,
  isRevelationType,
  isTextDirection,
  isTranslationKey,
  isVerseNumber,
  type ChapterMeta,
  type ChapterNumber,
  type JuzMeta,
  type RemoteTranslationEntry,
  type VerseNumber,
} from "./types.js";

export interface UthmaniVerseRow {
  readonly chapter: ChapterNumber;
  readonly verse: VerseNumber;
  readonly arabic: string;
}

function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === undefined) {
      continue;
    }

    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      if (row.length > 1 || (row.length === 1 && row[0] !== "")) {
        rows.push(row);
      }
      row = [];
    } else if (ch === "\r") {
      continue;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new QuranDataIntegrityError("Malformed CSV: unterminated quoted field");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || (row.length === 1 && row[0] !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

export function parseUthmaniCsv(csvText: string): UthmaniVerseRow[] {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    throw new QuranDataIntegrityError("Quran_text.csv is empty");
  }

  const header = rows[0];
  if (
    !header ||
    header[0] !== "id" ||
    header[1] !== "sura" ||
    header[2] !== "aya" ||
    header[3] !== "uthmani"
  ) {
    throw new QuranDataIntegrityError(
      `Unexpected Quran_text.csv header: ${JSON.stringify(header)}`
    );
  }

  const verses: UthmaniVerseRow[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    const cols = rows[index];
    if (!cols || cols.length < 4) {
      throw new QuranDataIntegrityError(`Malformed CSV row at line ${index + 1}`);
    }

    const chapterNum = Number(cols[1]);
    const verseNum = Number(cols[2]);
    const arabic = (cols[3] ?? "").trim();

    if (!isChapterNumber(chapterNum)) {
      throw new QuranDataIntegrityError(
        `Invalid sura "${cols[1]}" at CSV line ${index + 1}`
      );
    }
    if (!isVerseNumber(verseNum)) {
      throw new QuranDataIntegrityError(
        `Invalid aya "${cols[2]}" at CSV line ${index + 1}`
      );
    }
    if (arabic.length === 0) {
      throw new QuranDataIntegrityError(
        `Empty Arabic text for ${chapterNum}:${verseNum}`
      );
    }

    verses.push({
      chapter: chapterNum,
      verse: verseNum,
      arabic,
    });
  }

  if (verses.length !== EXPECTED_VERSE_COUNT) {
    throw new QuranDataIntegrityError(
      `Parsed ${verses.length} Uthmani verses, expected ${EXPECTED_VERSE_COUNT}`
    );
  }

  return verses;
}

type JsArrayLiteralValue = number | string | JsArrayLiteralValue[];

function extractJsArrayBlock(source: string, assignmentTarget: string): string {
  const targetIndex = source.indexOf(assignmentTarget);
  if (targetIndex === -1) {
    throw new QuranDataIntegrityError(
      `Could not find "${assignmentTarget}" in Tanzil metadata`
    );
  }

  const startBracket = source.indexOf("[", targetIndex + assignmentTarget.length);
  if (startBracket === -1) {
    throw new QuranDataIntegrityError(
      `Missing opening bracket for "${assignmentTarget}"`
    );
  }

  let depth = 0;
  let quote: "'" | '"' | null = null;
  let inLineComment = false;

  for (let i = startBracket; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === undefined) {
      continue;
    }

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
      }
      continue;
    }

    if (quote !== null) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "/" && source[i + 1] === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startBracket, i + 1);
      }
    }
  }

  throw new QuranDataIntegrityError(
    `Unterminated array literal for "${assignmentTarget}"`
  );
}

function parseJsNestedArrayLiteral(input: string): JsArrayLiteralValue[] {
  let cursor = 0;

  function skipIgnored(): void {
    while (cursor < input.length) {
      const ch = input[cursor];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        cursor += 1;
        continue;
      }
      if (ch === "/" && input[cursor + 1] === "/") {
        cursor += 2;
        while (cursor < input.length && input[cursor] !== "\n") {
          cursor += 1;
        }
        continue;
      }
      break;
    }
  }

  function parseString(quoteChar: "'" | '"'): string {
    cursor += 1;
    let out = "";
    while (cursor < input.length) {
      const ch = input[cursor];
      if (ch === "\\") {
        const next = input[cursor + 1];
        if (next === undefined) {
          throw new QuranDataIntegrityError("Unterminated escape in metadata string");
        }
        out += next;
        cursor += 2;
        continue;
      }
      if (ch === quoteChar) {
        cursor += 1;
        return out;
      }
      out += ch;
      cursor += 1;
    }
    throw new QuranDataIntegrityError("Unterminated string in metadata");
  }

  function parseNumber(): number {
    const start = cursor;
    while (cursor < input.length) {
      const ch = input[cursor];
      if (ch !== undefined && ch >= "0" && ch <= "9") {
        cursor += 1;
      } else {
        break;
      }
    }
    const raw = input.slice(start, cursor);
    const parsed = Number(raw);
    if (raw.length === 0 || !Number.isInteger(parsed)) {
      throw new QuranDataIntegrityError(`Invalid integer "${raw}" in metadata`);
    }
    return parsed;
  }

  function parseArray(): JsArrayLiteralValue[] {
    skipIgnored();
    if (input[cursor] !== "[") {
      throw new QuranDataIntegrityError(`Expected "[" at offset ${cursor}`);
    }
    cursor += 1;
    const items: JsArrayLiteralValue[] = [];

    while (cursor < input.length) {
      skipIgnored();
      if (input[cursor] === "]") {
        cursor += 1;
        return items;
      }

      const ch = input[cursor];
      if (ch === "[") {
        items.push(parseArray());
      } else if (ch === "'" || ch === '"') {
        items.push(parseString(ch));
      } else if (ch !== undefined && ch >= "0" && ch <= "9") {
        items.push(parseNumber());
      } else {
        throw new QuranDataIntegrityError(
          `Unexpected token "${String(ch)}" at offset ${cursor} in Tanzil metadata`
        );
      }

      skipIgnored();
      if (input[cursor] === ",") {
        cursor += 1;
      } else if (input[cursor] !== "]") {
        throw new QuranDataIntegrityError(
          `Expected "," or "]" at offset ${cursor} in Tanzil metadata`
        );
      }
    }

    throw new QuranDataIntegrityError("Unterminated array in Tanzil metadata");
  }

  return parseArray();
}

export function parseTanzilMetadata(jsText: string): {
  readonly chapters: readonly ChapterMeta[];
  readonly juz: readonly JuzMeta[];
} {
  const rawSuraList = parseJsNestedArrayLiteral(
    extractJsArrayBlock(jsText, "QuranData.Sura")
  );
  const rawJuzList = parseJsNestedArrayLiteral(
    extractJsArrayBlock(jsText, "QuranData.Juz")
  );

  const chapters: ChapterMeta[] = [];
  for (let index = 1; index <= EXPECTED_CHAPTER_COUNT; index += 1) {
    const entry = rawSuraList[index];
    if (!Array.isArray(entry) || entry.length < 8) {
      throw new QuranDataIntegrityError(
        `Missing or malformed Sura entry at index ${index}`
      );
    }

    const suraId: number = index;
    const [start, ayas, ord, rukus, arname, tname, enname, type] = entry;
    if (
      !isChapterNumber(suraId) ||
      typeof start !== "number" ||
      typeof ayas !== "number" ||
      typeof ord !== "number" ||
      typeof rukus !== "number" ||
      typeof arname !== "string" ||
      typeof tname !== "string" ||
      typeof enname !== "string" ||
      !isRevelationType(type)
    ) {
      throw new QuranDataIntegrityError(
        `Invalid Sura metadata types for chapter ${index}`
      );
    }

    chapters.push({
      id: suraId,
      start,
      ayas,
      ord,
      rukus,
      arname,
      tname,
      enname,
      type,
    });
  }

  const juz: JuzMeta[] = [];
  for (let index = 1; index <= EXPECTED_JUZ_COUNT; index += 1) {
    const entry = rawJuzList[index];
    if (!Array.isArray(entry) || entry.length < 2) {
      throw new QuranDataIntegrityError(
        `Missing or malformed Juz entry at index ${index}`
      );
    }

    const juzId: number = index;
    const [surah, ayah] = entry;
    if (!isJuzNumber(juzId) || !isChapterNumber(surah) || !isVerseNumber(ayah)) {
      throw new QuranDataIntegrityError(
        `Invalid Juz metadata values for juz ${index}`
      );
    }

    juz.push({
      id: juzId,
      surah,
      ayah,
    });
  }

  return { chapters, juz };
}

export function parseQuranEncRegistry(payload: unknown): RemoteTranslationEntry[] {
  let rawList: readonly unknown[];
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (isRecord(payload) && Array.isArray(payload.translations)) {
    rawList = payload.translations;
  } else {
    throw new QuranDataIntegrityError(
      "Unexpected QuranEnc translations/list response format"
    );
  }

  const entries: RemoteTranslationEntry[] = [];

  for (const item of rawList) {
    if (!isRecord(item)) {
      throw new QuranDataIntegrityError("Malformed translation entry in QuranEnc list");
    }

    const key = item.key;
    const language = item.language_iso_code;
    const title = item.title;
    const description = item.description;
    const direction = item.direction;
    const version = item.version;
    const lastUpdate = item.last_update;
    const dbUrl = item.database_uncompressed_url;

    if (
      !isTranslationKey(key) ||
      typeof language !== "string" ||
      language.trim().length === 0 ||
      typeof title !== "string" ||
      title.trim().length === 0 ||
      !isTextDirection(direction) ||
      typeof version !== "string" ||
      version.trim().length === 0 ||
      typeof dbUrl !== "string" ||
      !dbUrl.startsWith("https://")
    ) {
      throw new QuranDataIntegrityError(
        `Invalid QuranEnc registry record for key "${String(key)}"`
      );
    }

    const normalizedDescription =
      typeof description === "string" && description.trim().length > 0
        ? description.trim()
        : null;

    const normalizedLastUpdate =
      typeof lastUpdate === "number" && Number.isInteger(lastUpdate)
        ? lastUpdate
        : null;

    entries.push({
      key,
      language: language.trim().toLowerCase(),
      title: title.trim(),
      description: normalizedDescription,
      direction,
      version: version.trim(),
      lastUpdate: normalizedLastUpdate,
      sourceName: QURANENC_SOURCE_NAME,
      sourceUrl: `${QURANENC_BROWSE_BASE_URL}${key}`,
      databaseUncompressedUrl: dbUrl,
    });
  }

  return entries;
}
