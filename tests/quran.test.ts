import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import {
  DEFAULT_TRANSLATION_KEYS,
  EXPECTED_CHAPTER_COUNT,
  EXPECTED_JUZ_COUNT,
  EXPECTED_VERSE_COUNT,
  QURANENC_SOURCE_NAME,
  QuranDataIntegrityError,
  QuranValidationError,
  checkForUpdates,
  close,
  createQuran,
  formatAttribution,
  getChapter,
  getChapterMeta,
  getJuz,
  getVerse,
  init,
  initializeSchema,
  listTranslations,
  resolveDefaultCacheDir,
  resolveDefaultDbPath,
  search,
  select,
  sync,
  verifyDatabase,
  type QuranClient,
  type TranslationEntry,
} from "noble-quran";

const require = createRequire(import.meta.url);

const TEST_ROOT = mkdtempSync(join(tmpdir(), "noble-quran-compliance-"));
const TEST_CACHE_DIR =
  process.env.NOBLE_QURAN_CACHE_DIR?.trim() || join(TEST_ROOT, "downloads");
const MAIN_DB_PATH = join(TEST_ROOT, "main.sqlite");

after(() => {
  close();
  rmSync(TEST_ROOT, { recursive: true, force: true });
});

describe("noble-quran path resolution and missing database handling", () => {
  it("honors NOBLE_QURAN_DB and NOBLE_QURAN_CACHE_DIR overrides", () => {
    const prevDb = process.env.NOBLE_QURAN_DB;
    const prevCache = process.env.NOBLE_QURAN_CACHE_DIR;
    try {
      const customDb = join(TEST_ROOT, "env-override.sqlite");
      const customCache = join(TEST_ROOT, "env-cache");
      process.env.NOBLE_QURAN_DB = customDb;
      process.env.NOBLE_QURAN_CACHE_DIR = customCache;
      assert.equal(resolveDefaultDbPath(), resolve(customDb));
      assert.equal(resolveDefaultCacheDir(), resolve(customCache));

      delete process.env.NOBLE_QURAN_DB;
      delete process.env.NOBLE_QURAN_CACHE_DIR;
      const defaultDb = resolveDefaultDbPath();
      const defaultCache = resolveDefaultCacheDir();
      assert.ok(defaultDb.endsWith(join("noble-quran", "qurandb.sqlite")));
      assert.ok(defaultCache.endsWith(join("noble-quran", "downloads")));
    } finally {
      if (prevDb === undefined) {
        delete process.env.NOBLE_QURAN_DB;
      } else {
        process.env.NOBLE_QURAN_DB = prevDb;
      }
      if (prevCache === undefined) {
        delete process.env.NOBLE_QURAN_CACHE_DIR;
      } else {
        process.env.NOBLE_QURAN_CACHE_DIR = prevCache;
      }
    }
  });

  it("throws an actionable QuranDataIntegrityError when reading before init()", async () => {
    const missingPath = join(TEST_ROOT, "does-not-exist.sqlite");
    const quran = createQuran({ dbPath: missingPath });
    try {
      await assert.rejects(
        () => quran.getVerse(1, 1, { translations: "en" }),
        (error: unknown) => {
          assert.ok(error instanceof QuranDataIntegrityError);
          assert.ok(error.message.includes("init()"));
          assert.ok(error.message.includes("downloadTranslations"));
          assert.ok(error.message.includes("npx noble-quran init"));
          return true;
        }
      );
    } finally {
      quran.close();
    }
  });

  it("formats QuranEnc and external publisher attributions accurately", () => {
    const quranEnc = formatAttribution({
      sourceName: QURANENC_SOURCE_NAME,
      title: "English Translation (Saheeh International)",
      version: "1.1.2",
    });
    assert.equal(
      quranEnc,
      "Source: QuranEnc.com (English Translation (Saheeh International), v1.1.2)"
    );

    const tafsir = formatAttribution({
      sourceName: "King Fahd Complex",
      title: "Tafsir Al-Muyassar",
      version: "1.0",
    });
    assert.equal(tafsir, "Source: King Fahd Complex (Tafsir Al-Muyassar)");
  });
});

describe("noble-quran on-device lifecycle, attribution, and query API", () => {
  let quran: QuranClient;

  before(async () => {
    quran = createQuran({ dbPath: MAIN_DB_PATH, cacheDir: TEST_CACHE_DIR });
    const report = await quran.init();
    assert.equal(report.verseCount, EXPECTED_VERSE_COUNT);
    assert.equal(report.chapterCount, EXPECTED_CHAPTER_COUNT);
    assert.equal(report.juzCount, EXPECTED_JUZ_COUNT);
    assert.equal(report.translations.length, DEFAULT_TRANSLATION_KEYS.length);
  });

  after(() => {
    quran.close();
  });

  it("verifies init() is idempotent and database integrity holds", async () => {
    const secondReport = await quran.init();
    assert.equal(secondReport.verseCount, EXPECTED_VERSE_COUNT);
    assert.equal(
      secondReport.translations.length,
      DEFAULT_TRANSLATION_KEYS.length
    );
    assert.equal(
      secondReport.ftsRowCount,
      EXPECTED_VERSE_COUNT * DEFAULT_TRANSLATION_KEYS.length
    );

    const db = new DatabaseSync(MAIN_DB_PATH, { open: true, readOnly: true });
    try {
      const report = verifyDatabase(db, DEFAULT_TRANSLATION_KEYS);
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

  it("rejects an incomplete database via verifyDatabase and allows Arabic-only only when expectedTranslationKeys is []", async () => {
    const emptyDbPath = join(TEST_ROOT, "empty.sqlite");
    const db = new DatabaseSync(emptyDbPath);
    try {
      initializeSchema(db);
      assert.throws(() => verifyDatabase(db), QuranDataIntegrityError);
    } finally {
      db.close();
    }

    const arabicOnlyPath = join(TEST_ROOT, "arabic-only.sqlite");
    const arabicClient = createQuran({
      dbPath: arabicOnlyPath,
      cacheDir: TEST_CACHE_DIR,
    });
    try {
      const report = await arabicClient.init({ translations: [] });
      assert.equal(report.verseCount, EXPECTED_VERSE_COUNT);
      assert.equal(report.translations.length, 0);
      assert.equal(report.ftsRowCount, 0);

      const arabicDb = new DatabaseSync(arabicOnlyPath, {
        open: true,
        readOnly: true,
      });
      try {
        assert.throws(() => verifyDatabase(arabicDb), QuranDataIntegrityError);
        const verified = verifyDatabase(arabicDb, []);
        assert.equal(verified.verseCount, EXPECTED_VERSE_COUNT);
      } finally {
        arabicDb.close();
      }
    } finally {
      arabicClient.close();
    }
  });

  it("lists default translations with title, version, and QuranEnc attribution", async () => {
    const sources = await quran.listTranslations();
    assert.deepEqual(
      sources.map((s) => s.key),
      ["english_saheeh", "hausa_gummi", "urdu_junagarhi", "yoruba_mikail"]
    );

    for (const source of sources) {
      assert.ok(source.title.length > 0);
      assert.ok(source.version.length > 0);
      assert.equal(source.sourceName, QURANENC_SOURCE_NAME);
      assert.equal(
        source.sourceUrl,
        `https://quranenc.com/en/browse/${source.key}`
      );
      assert.ok(source.attribution.includes("Source: QuranEnc.com"));
      assert.ok(source.attribution.includes(source.title));
      assert.ok(source.attribution.includes(`v${source.version}`));
    }
  });

  it("attaches title and mandatory attribution on getVerse, getChapter, select, and search", async () => {
    const verse = await quran.getVerse(1, 1, {
      translations: ["en", "ha", "yo", "ur"],
    });
    assert.ok(verse !== null);
    assert.ok(verse.arabic.includes("ٱللَّهِ"));

    for (const key of DEFAULT_TRANSLATION_KEYS) {
      const entry: TranslationEntry | undefined = verse.translations[key];
      assert.ok(entry, `Expected translation ${key}`);
      assert.ok(entry.text.length > 10);
      assert.ok(entry.title.length > 0);
      assert.equal(entry.sourceName, QURANENC_SOURCE_NAME);
      assert.equal(entry.sourceUrl, `https://quranenc.com/en/browse/${key}`);
      assert.ok(entry.attribution.includes("Source: QuranEnc.com"));
      assert.ok(entry.attribution.includes(entry.title));
      assert.ok(entry.attribution.includes(`v${entry.version}`));
    }

    const en = verse.translations.english_saheeh;
    assert.ok(en && en.footnotes !== null && en.footnotes.length > 20);

    const fatiha = await quran.getChapter(1, { translations: "yo" });
    assert.equal(fatiha.length, 7);
    const yoFirst = fatiha[0]?.translations.yoruba_mikail;
    assert.ok(yoFirst);
    assert.ok(yoFirst.attribution.includes("Source: QuranEnc.com"));
    assert.ok(yoFirst.attribution.includes(yoFirst.title));
    assert.ok(yoFirst.attribution.includes(`v${yoFirst.version}`));

    const picked = await quran.select(
      { chapter: 1, verse: [2, 4, 6] },
      { translations: ["english_saheeh", "yoruba_mikail"] }
    );
    assert.deepEqual(
      picked.map((v) => v.verse),
      [2, 4, 6]
    );
    for (const item of picked) {
      const enPicked = item.translations.english_saheeh;
      assert.ok(enPicked);
      assert.ok(enPicked.attribution.includes("Source: QuranEnc.com"));
      assert.ok(enPicked.attribution.includes(enPicked.title));
      assert.ok(enPicked.attribution.includes(`v${enPicked.version}`));
    }

    const hits = await quran.search("merciful", { language: "en", limit: 5 });
    assert.ok(hits.length > 0 && hits.length <= 5);
    for (const hit of hits) {
      assert.equal(hit.translation.key, "english_saheeh");
      assert.ok(hit.translation.title.length > 0);
      assert.ok(hit.translation.attribution.includes("Source: QuranEnc.com"));
      assert.ok(hit.translation.attribution.includes(hit.translation.title));
      assert.ok(
        hit.translation.attribution.includes(`v${hit.translation.version}`)
      );
    }
  });

  it("handles metadata, pagination, out-of-range verses, FTS punctuation, and boundary validation", async () => {
    const verse3 = await quran.getVerse(1, 3, {
      translations: "english_saheeh",
    });
    assert.equal(verse3?.translations.english_saheeh?.footnotes, null);
    assert.equal(await quran.getVerse(1, 99), null);

    const baqarah = await quran.getChapter(2);
    assert.equal(baqarah.length, 286);
    assert.deepEqual(baqarah[0]?.translations, {});

    const ayatAlKursi = await quran.select(
      { chapter: 2 },
      { offset: 254, limit: 1, translations: "en" }
    );
    assert.equal(ayatAlKursi.length, 1);
    assert.equal(ayatAlKursi[0]?.verse, 255);

    const emptySelect = await quran.select({ chapter: 1, verse: [] });
    assert.deepEqual(emptySelect, []);

    const chapters = await quran.getChapterMeta();
    assert.equal(chapters.length, 114);
    assert.equal((await quran.getChapterMeta(1)).ayas, 7);

    const juzList = await quran.getJuz();
    assert.equal(juzList.length, 30);
    assert.equal((await quran.getJuz(30)).surah, 78);

    const trickyQueries = [
      'foo-bar:baz* (OR) NOT "quoted"',
      "???",
      "; DROP TABLE verses;--",
      "AND OR NOT NEAR()",
    ];
    for (const query of trickyQueries) {
      const results = await quran.search(query, { language: "en", limit: 3 });
      assert.ok(Array.isArray(results));
    }

    await assert.rejects(() => quran.getVerse(0, 1), QuranValidationError);
    await assert.rejects(() => quran.getVerse(115, 1), QuranValidationError);
    await assert.rejects(() => quran.getVerse(1, 0), QuranValidationError);
    await assert.rejects(
      () => quran.getVerse(1, 1, { translations: "nonexistent_lang" }),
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

  it("installs arabic_moyassar with King Fahd Complex attribution and rejects misattribution", async () => {
    const report = await quran.downloadTranslations(["arabic_moyassar"]);
    const tafsirInfo = report.translations.find(
      (t) => t.key === "arabic_moyassar"
    );
    assert.ok(tafsirInfo);
    assert.equal(tafsirInfo.sourceName, "King Fahd Complex");
    assert.notEqual(tafsirInfo.sourceName, QURANENC_SOURCE_NAME);
    assert.equal(tafsirInfo.sourceUrl, "https://qurancomplex.gov.sa/");
    assert.equal(tafsirInfo.rowCount, EXPECTED_VERSE_COUNT);

    const verse = await quran.getVerse(1, 1, {
      translations: "arabic_moyassar",
    });
    const entry = verse?.translations.arabic_moyassar;
    assert.ok(entry);
    assert.equal(entry.language, "ar");
    assert.equal(entry.title, "Tafsir Al-Muyassar");
    assert.equal(entry.sourceName, "King Fahd Complex");
    assert.equal(entry.attribution, "Source: King Fahd Complex (Tafsir Al-Muyassar)");
    assert.ok(entry.text.length > 20);

    const tamperedPath = join(TEST_ROOT, "tampered-tafsir.sqlite");
    copyFileSync(MAIN_DB_PATH, tamperedPath);
    const tamperedDb = new DatabaseSync(tamperedPath);
    try {
      tamperedDb
        .prepare(
          "UPDATE translation_sources SET source_name = ? WHERE key = ?"
        )
        .run(QURANENC_SOURCE_NAME, "arabic_moyassar");
      assert.throws(() => verifyDatabase(tamperedDb), QuranDataIntegrityError);
    } finally {
      tamperedDb.close();
    }
  });

  it("checks for updates without mutating and syncs outdated QuranEnc translations", async () => {
    const upToDateCheck = await quran.checkForUpdates();
    assert.equal(upToDateCheck.checked, DEFAULT_TRANSLATION_KEYS.length);
    assert.equal(upToDateCheck.updatesAvailable.length, 0);
    assert.equal(upToDateCheck.upToDate.length, DEFAULT_TRANSLATION_KEYS.length);

    const syncTestPath = join(TEST_ROOT, "sync-test.sqlite");
    copyFileSync(MAIN_DB_PATH, syncTestPath);

    const db = new DatabaseSync(syncTestPath);
    try {
      db.prepare(
        "UPDATE translation_sources SET version = '0.0.1', last_update = 1 WHERE key = 'english_saheeh'"
      ).run();
    } finally {
      db.close();
    }

    const syncClient = createQuran({
      dbPath: syncTestPath,
      cacheDir: TEST_CACHE_DIR,
    });
    try {
      const checkResult = await syncClient.checkForUpdates();
      assert.equal(checkResult.checked, DEFAULT_TRANSLATION_KEYS.length);
      assert.equal(checkResult.updatesAvailable.length, 1);
      assert.equal(checkResult.updatesAvailable[0]?.key, "english_saheeh");
      assert.equal(checkResult.updatesAvailable[0]?.localVersion, "0.0.1");
      assert.notEqual(checkResult.updatesAvailable[0]?.remoteVersion, "0.0.1");

      const beforeSync = await syncClient.listTranslations();
      assert.equal(
        beforeSync.find((s) => s.key === "english_saheeh")?.version,
        "0.0.1"
      );

      const syncResult = await syncClient.sync();
      assert.equal(syncResult.checked, DEFAULT_TRANSLATION_KEYS.length);
      assert.equal(syncResult.updated.length, 1);
      assert.equal(syncResult.updated[0]?.key, "english_saheeh");
      assert.equal(syncResult.updated[0]?.fromVersion, "0.0.1");

      const afterSync = await syncClient.listTranslations();
      assert.equal(
        afterSync.find((s) => s.key === "english_saheeh")?.version,
        syncResult.updated[0]?.toVersion
      );
    } finally {
      syncClient.close();
    }
  });
});

describe("noble-quran autoDownload mode", () => {
  it("initializes on demand, fetches missing keys, and serves subsequent reads offline", async () => {
    const autoDbPath = join(TEST_ROOT, "auto-download.sqlite");
    assert.equal(existsSync(autoDbPath), false);

    const autoClient = createQuran({
      dbPath: autoDbPath,
      cacheDir: TEST_CACHE_DIR,
      autoDownload: true,
    });
    try {
      const first = await autoClient.getVerse(1, 1, {
        translations: "yoruba_mikail",
      });
      assert.ok(first !== null);
      assert.ok(existsSync(autoDbPath));
      assert.ok(
        first.translations.yoruba_mikail?.attribution.includes(
          "Source: QuranEnc.com"
        )
      );

      const second = await autoClient.getVerse(1, 1, {
        translations: "arabic_moyassar",
      });
      assert.equal(
        second?.translations.arabic_moyassar?.sourceName,
        "King Fahd Complex"
      );
    } finally {
      autoClient.close();
    }

    const offlineClient = createQuran({ dbPath: autoDbPath });
    try {
      const offline = await offlineClient.getVerse(1, 1, {
        translations: ["yoruba_mikail", "arabic_moyassar"],
      });
      assert.ok(offline?.translations.yoruba_mikail?.text.length);
      assert.ok(offline?.translations.arabic_moyassar?.text.length);
    } finally {
      offlineClient.close();
    }
  });
});

describe("noble-quran top-level exports, CJS build, and CLI", () => {
  it("works through top-level exports when NOBLE_QURAN_DB points to a temp DB", async () => {
    const prevDb = process.env.NOBLE_QURAN_DB;
    const prevCache = process.env.NOBLE_QURAN_CACHE_DIR;
    const topLevelDb = join(TEST_ROOT, "top-level.sqlite");
    close();
    process.env.NOBLE_QURAN_DB = topLevelDb;
    process.env.NOBLE_QURAN_CACHE_DIR = TEST_CACHE_DIR;

    try {
      const report = await init({ translations: ["english_saheeh"] });
      assert.equal(report.translations.length, 1);

      const verse = await getVerse(112, 1, { translations: "en" });
      assert.ok(verse !== null);
      assert.ok(
        verse.translations.english_saheeh?.attribution.includes(
          "Source: QuranEnc.com"
        )
      );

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

      const installed = await listTranslations();
      assert.equal(installed.length, 1);

      const updates = await checkForUpdates();
      assert.equal(updates.checked, 1);

      const synced = await sync();
      assert.equal(synced.checked, 1);
    } finally {
      close();
      if (prevDb === undefined) {
        delete process.env.NOBLE_QURAN_DB;
      } else {
        process.env.NOBLE_QURAN_DB = prevDb;
      }
      if (prevCache === undefined) {
        delete process.env.NOBLE_QURAN_CACHE_DIR;
      } else {
        process.env.NOBLE_QURAN_CACHE_DIR = prevCache;
      }
    }
  });

  it("loads and queries via CommonJS require(dist/index.cjs)", async () => {
    const cjsPath = resolve(process.cwd(), "dist/index.cjs");
    const cjs: unknown = require(cjsPath);
    assert.ok(typeof cjs === "object" && cjs !== null);
    assert.ok("createQuran" in cjs && typeof cjs.createQuran === "function");

    const client: unknown = cjs.createQuran({ dbPath: MAIN_DB_PATH });
    assert.ok(
      typeof client === "object" &&
        client !== null &&
        "getVerse" in client &&
        typeof client.getVerse === "function" &&
        "close" in client &&
        typeof client.close === "function"
    );

    try {
      const verse: unknown = await client.getVerse(1, 1, {
        translations: ["en", "yo"],
      });
      assert.ok(
        typeof verse === "object" && verse !== null && "translations" in verse
      );
      const translations = verse.translations;
      assert.ok(
        typeof translations === "object" &&
          translations !== null &&
          "english_saheeh" in translations &&
          "yoruba_mikail" in translations
      );
    } finally {
      client.close();
    }
  });

  it("runs CLI init, list, and check-updates against a temp database", () => {
    const cliPath = resolve(process.cwd(), "dist/cli.mjs");
    const cliDbPath = join(TEST_ROOT, "cli-test.sqlite");

    const initOut = execFileSync(
      process.execPath,
      [cliPath, "init", "english_saheeh", "--db", cliDbPath, "--cache", TEST_CACHE_DIR],
      { encoding: "utf8" }
    );
    assert.ok(initOut.includes("Initialized"));
    assert.ok(initOut.includes("english_saheeh"));
    assert.ok(!initOut.includes("—"));

    const listOut = execFileSync(
      process.execPath,
      [cliPath, "list", "--db", cliDbPath],
      { encoding: "utf8" }
    );
    assert.ok(listOut.includes("Installed translations (1):"));
    assert.ok(listOut.includes("english_saheeh"));
    assert.ok(listOut.includes("Source: QuranEnc.com"));
    assert.ok(!listOut.includes("—"));

    const checkOut = execFileSync(
      process.execPath,
      [cliPath, "check-updates", "--db", cliDbPath],
      { encoding: "utf8" }
    );
    assert.ok(checkOut.includes("Checked 1 QuranEnc translation(s)"));
    assert.ok(checkOut.includes("up to date"));
  });
});
