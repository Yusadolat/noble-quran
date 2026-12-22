import {
  QuranValidationError,
  parseChapterNumber,
  parseNonNegativeInt,
  parseVerseNumber,
  type SelectFilter,
  type SelectOptions,
  type TranslationKey,
  type TranslationSelector,
  type TranslationSource,
} from "./types.js";

export type SqlParam = string | number;

export interface ParameterizedQuery {
  readonly sql: string;
  readonly params: readonly SqlParam[];
}

export function normalizeTranslationSelectors(
  input: TranslationSelector | undefined
): readonly string[] {
  if (input === undefined) {
    return [];
  }

  const rawList = typeof input === "string" ? [input] : input;
  if (!Array.isArray(rawList)) {
    throw new QuranValidationError(
      "Invalid translations option: expected string or string[]"
    );
  }

  const result: string[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (typeof item !== "string") {
      throw new QuranValidationError(
        `Invalid translation selector: expected string, received ${typeof item}`
      );
    }
    const normalized = item.trim().toLowerCase();
    if (normalized.length === 0) {
      throw new QuranValidationError("Translation selector cannot be empty");
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}

export function resolveTranslationKeys(
  selectors: readonly string[],
  sources: readonly TranslationSource[]
): readonly TranslationKey[] {
  if (selectors.length === 0) {
    return [];
  }

  const byKey = new Map<string, TranslationKey>();
  const byLanguage = new Map<string, TranslationKey[]>();

  for (const source of sources) {
    byKey.set(source.key.toLowerCase(), source.key);
    const lang = source.language.toLowerCase();
    const list = byLanguage.get(lang);
    if (list) {
      list.push(source.key);
    } else {
      byLanguage.set(lang, [source.key]);
    }
  }

  const resolved: TranslationKey[] = [];
  const seen = new Set<TranslationKey>();

  for (const selector of selectors) {
    const exact = byKey.get(selector);
    if (exact !== undefined) {
      if (!seen.has(exact)) {
        seen.add(exact);
        resolved.push(exact);
      }
      continue;
    }

    const langMatches = byLanguage.get(selector);
    if (langMatches && langMatches.length > 0) {
      for (const key of langMatches) {
        if (!seen.has(key)) {
          seen.add(key);
          resolved.push(key);
        }
      }
      continue;
    }

    const availableKeys = sources.map((s) => s.key).join(", ");
    const availableLangs = [...byLanguage.keys()].sort().join(", ");
    throw new QuranValidationError(
      `Unknown translation or language "${selector}". Installed keys: [${availableKeys}]; languages: [${availableLangs}]`
    );
  }

  return resolved;
}

export function sanitizeFtsQuery(rawQuery: string): string {
  if (typeof rawQuery !== "string") {
    throw new QuranValidationError("Search query must be a string");
  }

  const trimmed = rawQuery.trim();
  if (trimmed.length === 0) {
    throw new QuranValidationError("Search query cannot be empty");
  }

  const tokens = trimmed.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    throw new QuranValidationError("Search query cannot be empty");
  }

  return tokens
    .map((token) => `"${token.replace(/"/g, '""')}"`)
    .join(" ");
}

export function buildSelectVersesQuery(
  filter: SelectFilter = {},
  options: SelectOptions = {}
): ParameterizedQuery | null {
  const conditions: string[] = [];
  const params: SqlParam[] = [];

  if (filter.chapter !== undefined) {
    const chapter = parseChapterNumber(filter.chapter);
    conditions.push("chapter = ?");
    params.push(chapter);
  }

  if (filter.verse !== undefined) {
    if (typeof filter.verse === "number") {
      const verse = parseVerseNumber(filter.verse);
      conditions.push("verse = ?");
      params.push(verse);
    } else if (Array.isArray(filter.verse)) {
      if (filter.verse.length === 0) {
        return null;
      }
      const verses = filter.verse.map((v) => parseVerseNumber(v));
      const placeholders = verses.map(() => "?").join(", ");
      conditions.push(`verse IN (${placeholders})`);
      params.push(...verses);
    } else {
      throw new QuranValidationError(
        "Invalid verse filter: expected positive integer or array of positive integers"
      );
    }
  }

  let sql = "SELECT chapter, verse, arabic FROM verses";
  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(" AND ")}`;
  }
  sql += " ORDER BY chapter ASC, verse ASC";

  const hasLimit = options.limit !== undefined;
  const hasOffset = options.offset !== undefined;

  if (hasLimit) {
    const limit = parseNonNegativeInt(options.limit, "limit");
    sql += " LIMIT ?";
    params.push(limit);
  } else if (hasOffset) {
    sql += " LIMIT -1";
  }

  if (hasOffset) {
    const offset = parseNonNegativeInt(options.offset, "offset");
    sql += " OFFSET ?";
    params.push(offset);
  }

  return { sql, params };
}

export function buildSearchQuery(
  ftsQuery: string,
  translationKeys: readonly TranslationKey[],
  limit: number,
  offset: number
): ParameterizedQuery {
  const params: SqlParam[] = [ftsQuery];
  let keyClause = "";

  if (translationKeys.length > 0) {
    const placeholders = translationKeys.map(() => "?").join(", ");
    keyClause = ` AND t.translation_key IN (${placeholders})`;
    params.push(...translationKeys);
  }

  params.push(limit, offset);

  const sql = `
    SELECT
      t.chapter,
      t.verse,
      v.arabic,
      t.translation_key,
      t.text,
      t.footnotes,
      s.language,
      s.title,
      s.version,
      s.source_name,
      s.source_url
    FROM translations_fts
    INNER JOIN translations t ON t.rowid = translations_fts.rowid
    INNER JOIN verses v ON v.chapter = t.chapter AND v.verse = t.verse
    INNER JOIN translation_sources s ON s.key = t.translation_key
    WHERE translations_fts MATCH ?${keyClause}
    ORDER BY bm25(translations_fts), t.chapter ASC, t.verse ASC, t.translation_key ASC
    LIMIT ? OFFSET ?
  `;

  return { sql, params };
}
