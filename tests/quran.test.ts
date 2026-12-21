import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import {
  DEFAULT_TRANSLATION_KEYS,
  EXPECTED_CHAPTER_COUNT,
  EXPECTED_JUZ_COUNT,
  EXPECTED_VERSE_COUNT,
  QURANENC_SOURCE_NAME,
  QuranDataIntegrityError,
  QuranValidationError,
  close,
  createQuran,
  getChapter,
  getChapterMeta,
  getJuz,
  getVerse,
  initializeSchema,
  listTranslations,
  resolveDefaultDbPath,
  search,
  select,
  verifyDatabase,
} from "noble-quran";

const require = createRequire(import.meta.url);
const BUNDLED_DB_PATH = resolveDefaultDbPath();

describe("noble-quran database integrity", () => {
  it("verifies the bundled data/qurandb.sqlite completely", () => {
    const db = new DatabaseSync(BUNDLED_DB_PATH, { open: true, readOnly: true });
    try {
      const report = verifyDatabase(db, DEFAULT_TRANSLATION_KEYS);
      assert.equal(report.verseCount, EXPECTED_VERSE_COUNT);
      assert.equal(report.chapterCount, EXPECTED_CHAPTER_COUNT);
      assert.equal(report.juzCount, EXPECTED_JUZ_COUNT);
      assert.equal(report.translations.length, DEFAULT_TRANSLATION_KEYS.length);
      assert.equal(
        report.ftsRowCount,
        EXPECTED_VERSE_COUNT * DEFAULT_TRANSLATION_KEYS.length
      );
      for (const item of report.translations) {
        assert.equal(item.rowCount, EXPECTED_VERSE_COUNT);
        assert.ok(item.version.length > 0);
        assert.equal(item.sourceName, QURANENC_SOURCE_NAME);
        assert.equal(
          item.sourceUrl,
          `https://quranenc.com/en/browse/${item.key}`
        );
      }
    } finally {
      db.close();
    }
  });

  it("rejects an incomplete database via verifyDatabase", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "noble-quran-test-"));
    const dbPath = join(tempDir, "empty.sqlite");
    const db = new DatabaseSync(dbPath);
    try {
      initializeSchema(db);
      assert.throws(() => verifyDatabase(db), QuranDataIntegrityError);
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("noble-quran query API", () => {
  const quran = createQuran({ dbPath: BUNDLED_DB_PATH });

  after(() => {
    quran.close();
    close();
  });

  it("lists all four bundled translations with versions and QuranEnc attribution", async () => {
    const sources = await quran.listTranslations();
    assert.deepEqual(
      sources.map((s) => s.key),
      ["english_saheeh", "hausa_gummi", "urdu_junagarhi", "yoruba_mikail"]
    );

    const byKey = new Map<string, (typeof sources)[number]>(
      sources.map((s) => [s.key, s])
    );
    assert.equal(byKey.get("english_saheeh")?.language, "en");
    assert.equal(byKey.get("english_saheeh")?.direction, "ltr");
    assert.equal(byKey.get("hausa_gummi")?.language, "ha");
    assert.equal(byKey.get("yoruba_mikail")?.language, "yo");
    assert.equal(byKey.get("urdu_junagarhi")?.language, "ur");
    assert.equal(byKey.get("urdu_junagarhi")?.direction, "rtl");

    for (const source of sources) {
      assert.ok(source.version.length > 0);
      assert.equal(source.sourceName, "QuranEnc.com");
      assert.equal(
        source.sourceUrl,
        `https://quranenc.com/en/browse/${source.key}`
      );
    }
  });

  it("fetches a verse with Uthmanic Arabic, four translations, footnotes, and attribution", async () => {
    const verse = await quran.getVerse(1, 1, {
      translations: ["en", "ha", "yo", "ur"],
    });
    assert.ok(verse !== null);
    assert.equal(verse.chapter, 1);
    assert.equal(verse.verse, 1);
    assert.ok(verse.arabic.includes("ٱللَّهِ"));

    const en = verse.translations.english_saheeh;
    const ha = verse.translations.hausa_gummi;
    const yo = verse.translations.yoruba_mikail;
    const ur = verse.translations.urdu_junagarhi;

    assert.ok(en && en.text.toLowerCase().includes("merciful"));
    assert.ok(en.footnotes !== null && en.footnotes.length > 20);
    assert.equal(en.sourceName, "QuranEnc.com");
    assert.equal(en.sourceUrl, "https://quranenc.com/en/browse/english_saheeh");
    assert.ok(en.version.length > 0);

    assert.ok(ha && ha.text.length > 10);
    assert.equal(ha.language, "ha");
    assert.ok(yo && yo.text.length > 10);
    assert.equal(yo.language, "yo");
    assert.ok(ur && ur.text.length > 10);
    assert.equal(ur.language, "ur");
  });

  it("returns null footnotes when a verse has none and resolves exact keys", async () => {
    const verse = await quran.getVerse(1, 3, {
      translations: "english_saheeh",
    });
    assert.ok(verse !== null);
    assert.equal(verse.translations.english_saheeh?.footnotes, null);
  });

  it("returns null for an out-of-range verse in a valid chapter", async () => {
    const verse = await quran.getVerse(1, 99);
    assert.equal(verse, null);
  });

  it("fetches complete chapters with accurate verse counts", async () => {
    const fatiha = await quran.getChapter(1, { translations: "yo" });
    assert.equal(fatiha.length, 7);
    assert.equal(fatiha[0]?.verse, 1);
    assert.equal(fatiha[6]?.verse, 7);
    assert.ok(fatiha[0]?.translations.yoruba_mikail?.text.length);

    const baqarah = await quran.getChapter(2);
    assert.equal(baqarah.length, 286);
    assert.deepEqual(baqarah[0]?.translations, {});

    const nas = await quran.getChapter(114);
    assert.equal(nas.length, 6);
  });

  it("supports select filtering by verse list, limit, and offset", async () => {
    const subset = await quran.select(
      { chapter: 1, verse: [2, 4, 6] },
      { translations: ["english_saheeh", "yoruba_mikail"] }
    );
    assert.deepEqual(
      subset.map((v) => v.verse),
      [2, 4, 6]
    );
    for (const item of subset) {
      assert.ok(item.translations.english_saheeh?.text.length);
      assert.ok(item.translations.yoruba_mikail?.text.length);
    }

    const ayatAlKursi = await quran.select(
      { chapter: 2 },
      { offset: 254, limit: 1, translations: "en" }
    );
    assert.equal(ayatAlKursi.length, 1);
    assert.equal(ayatAlKursi[0]?.chapter, 2);
    assert.equal(ayatAlKursi[0]?.verse, 255);
    assert.ok(ayatAlKursi[0]?.arabic.includes("ٱلۡكُرۡسِيُّ") || ayatAlKursi[0]?.arabic.includes("كُرۡسِيُّهُ"));

    const tail = await quran.select({ chapter: 1 }, { offset: 5 });
    assert.deepEqual(
      tail.map((v) => v.verse),
      [6, 7]
    );

    const empty = await quran.select({ chapter: 1, verse: [] });
    assert.deepEqual(empty, []);
  });

  it("returns chapter and juz metadata", async () => {
    const chapters = await quran.getChapterMeta();
    assert.equal(chapters.length, 114);
    const totalAyas = chapters.reduce((acc, ch) => acc + ch.ayas, 0);
    assert.equal(totalAyas, 6236);

    const surah1 = await quran.getChapterMeta(1);
    assert.equal(surah1.id, 1);
    assert.equal(surah1.ayas, 7);
    assert.equal(surah1.type, "Meccan");

    const juzList = await quran.getJuz();
    assert.equal(juzList.length, 30);

    const juz30 = await quran.getJuz(30);
    assert.equal(juz30.id, 30);
    assert.equal(juz30.surah, 78);
    assert.equal(juz30.ayah, 1);
  });

  it("runs parameterized FTS5 search across languages and handles punctuation safely", async () => {
    const enMatches = await quran.search("merciful", {
      language: "en",
      limit: 10,
    });
    assert.ok(enMatches.length > 0 && enMatches.length <= 10);
    for (const hit of enMatches) {
      assert.equal(hit.translation.key, "english_saheeh");
      assert.equal(hit.translation.sourceName, "QuranEnc.com");
      assert.ok(hit.arabic.length > 0);
    }

    const page2 = await quran.search("merciful", {
      language: "en",
      limit: 5,
      offset: 5,
    });
    assert.equal(page2.length, 5);
    assert.notDeepEqual(
      page2.map((r) => `${r.chapter}:${r.verse}`),
      enMatches.slice(0, 5).map((r) => `${r.chapter}:${r.verse}`)
    );

    const yoVerse = await quran.getVerse(1, 1, { translations: "yoruba_mikail" });
    assert.ok(yoVerse?.translations.yoruba_mikail);
    const yoToken = yoVerse.translations.yoruba_mikail.text
      .split(/\s+/)
      .find((word) => word.length >= 5);
    assert.ok(yoToken);
    const yoMatches = await quran.search(yoToken, {
      translation: "yoruba_mikail",
      limit: 5,
    });
    assert.ok(yoMatches.length > 0);
    assert.equal(yoMatches[0]?.translation.key, "yoruba_mikail");

    const trickyQueries = [
      'foo-bar:baz* (OR) NOT "quoted"',
      "???",
      "!!!",
      "; DROP TABLE verses;--",
      "AND OR NOT NEAR()",
      "Allāh's mercy",
    ];
    for (const tricky of trickyQueries) {
      const results = await quran.search(tricky, { language: "en", limit: 3 });
      assert.ok(Array.isArray(results));
    }
  });

  it("rejects invalid boundary arguments with QuranValidationError", async () => {
    await assert.rejects(() => quran.getVerse(0, 1), QuranValidationError);
    await assert.rejects(() => quran.getVerse(115, 1), QuranValidationError);
    await assert.rejects(() => quran.getVerse(1.5, 1), QuranValidationError);
    await assert.rejects(() => quran.getVerse(1, 0), QuranValidationError);
    await assert.rejects(() => quran.getVerse(1, -2), QuranValidationError);
    await assert.rejects(
      () => quran.getVerse(1, 1, { translations: "nonexistent_lang" }),
      QuranValidationError
    );
    await assert.rejects(() => quran.getChapter(0), QuranValidationError);
    await assert.rejects(() => quran.getChapterMeta(115), QuranValidationError);
    await assert.rejects(() => quran.getJuz(0), QuranValidationError);
    await assert.rejects(() => quran.getJuz(31), QuranValidationError);
    await assert.rejects(
      () => quran.select({ chapter: 1 }, { limit: -1 }),
      QuranValidationError
    );
    await assert.rejects(
      () => quran.select({ chapter: 1 }, { offset: -1 }),
      QuranValidationError
    );
    await assert.rejects(() => quran.search("   "), QuranValidationError);
    await assert.rejects(
      () =>
        quran.search("mercy", {
          translation: "english_saheeh",
          language: "en",
        }),
      QuranValidationError
    );
  });

  it("works through the default convenience exports", async () => {
    const verse = await getVerse(112, 1, { translations: "en" });
    assert.ok(verse !== null);
    assert.equal(verse.chapter, 112);
    assert.equal(verse.verse, 1);

    const chapter = await getChapter(112);
    assert.equal(chapter.length, 4);

    const selected = await select({ chapter: 112, verse: [1, 4] });
    assert.equal(selected.length, 2);

    const meta = await getChapterMeta(112);
    assert.equal(meta.ayas, 4);

    const juz = await getJuz(1);
    assert.equal(juz.surah, 1);

    const hits = await search("merciful", { language: "en", limit: 2 });
    assert.equal(hits.length, 2);

    const translations = await listTranslations();
    assert.equal(translations.length, 4);
  });
});

describe("noble-quran packaged CJS and CLI artifacts", () => {
  it("loads and queries via CommonJS require(dist/index.cjs)", async () => {
    const cjsPath = resolve(process.cwd(), "dist/index.cjs");
    const cjs: unknown = require(cjsPath);
    assert.ok(typeof cjs === "object" && cjs !== null);
    assert.ok("getVerse" in cjs && typeof cjs.getVerse === "function");
    assert.ok("close" in cjs && typeof cjs.close === "function");
    try {
      const verse: unknown = await cjs.getVerse(1, 1, {
        translations: ["en", "yo"],
      });
      assert.ok(typeof verse === "object" && verse !== null && "translations" in verse);
      const translations = verse.translations;
      assert.ok(
        typeof translations === "object" &&
          translations !== null &&
          "english_saheeh" in translations &&
          "yoruba_mikail" in translations
      );
    } finally {
      cjs.close();
    }
  });

  it("runs noble-quran CLI list command against the bundled database", () => {
    const cliPath = resolve(process.cwd(), "dist/cli.mjs");
    const output = execFileSync(process.execPath, [cliPath, "list"], {
      encoding: "utf8",
    });
    assert.ok(output.includes("Installed translations (4):"));
    assert.ok(output.includes("english_saheeh"));
    assert.ok(output.includes("hausa_gummi"));
    assert.ok(output.includes("urdu_junagarhi"));
    assert.ok(output.includes("yoruba_mikail"));
    assert.ok(output.includes("QuranEnc.com"));
  });
});
