# noble-quran

Node.js and TypeScript library for querying the Noble Quran from a local SQLite database. The npm package ships zero Quran texts. Your application downloads Uthmanic Arabic text, surah and juz metadata, and selected translations onto the user's device, then runs every query offline through Node's built-in `node:sqlite` module with zero runtime dependencies.

## Requirements

- Node.js 22.5.0 or newer

## Installation

Install the package from npm:

```bash
npm install noble-quran
```

## Quick start

Initialize the on-device database once before reading verses. You can run the CLI command or call `init()` from your application:

```bash
npx noble-quran init
```

```ts
import { close, getVerse, init } from "noble-quran";

await init();

const verse = await getVerse(1, 1, {
	translations: ["en", "yo"],
});

if (verse) {
	console.log(verse.arabic);
	console.log(verse.translations.english_saheeh.text);
	console.log(verse.translations.english_saheeh.attribution);
	// Source: QuranEnc.com (English Translation (Saheeh International), v1.1.2)
}

close();
```

When `init()` runs with no options, it downloads and verifies all 6,236 Uthmanic Arabic verses, 114 surah records, 30 juz records, and four default QuranEnc translations (`english_saheeh`, `hausa_gummi`, `urdu_junagarhi`, and `yoruba_mikail`). Calling `init()` again on an existing database installs any missing keys and skips translations already on disk.

Every `TranslationEntry` returned by `getVerse`, `getChapter`, `select`, and `search` carries `title`, `version`, `sourceName`, `sourceUrl`, and a formatted `attribution` string. Display `attribution` wherever your app renders translation text.

### Automatic on-device download

Read calls stay offline by default and throw `QuranDataIntegrityError` if the local database does not exist yet. Pass `autoDownload: true` to `createQuran` to initialize the database and fetch missing translation keys on demand:

```ts
import { createQuran } from "noble-quran";

const quran = createQuran({ autoDownload: true });

const verse = await quran.getVerse(1, 1, {
	translations: "yoruba_mikail",
});

console.log(verse?.translations.yoruba_mikail?.attribution);
quran.close();
```

### Querying verses, metadata, and search

Filter by chapter, verse list, limit, or offset:

```ts
import { getChapter, getChapterMeta, getJuz, search, select } from "noble-quran";

const fatiha = await getChapter(1, { translations: "en" });

const picked = await select(
	{ chapter: 1, verse: [2, 4, 6] },
	{ translations: ["ha", "ur"] }
);

const ayatAlKursi = await select(
	{ chapter: 2 },
	{ offset: 254, limit: 1, translations: "english_saheeh" }
);

const chapterMeta = await getChapterMeta(1);
const juz30 = await getJuz(30);

const matches = await search("merciful", {
	language: "en",
	limit: 10,
	offset: 0,
});
```

Use `translation: "yoruba_mikail"` in `search` to restrict FTS5 matches to one specific translation key.

### Checking for updates and syncing

QuranEnc.com publishes revised translation versions over time. Check installed translations without modifying the database, then pull only changed versions:

```ts
import { checkForUpdates, sync } from "noble-quran";

const status = await checkForUpdates();
if (status.updatesAvailable.length > 0) {
	const result = await sync();
	console.log(result.updated);
}
```

## Arabic tafsirs

You can install two Arabic tafsirs that are hosted on QuranEnc downloads with publisher attribution separate from QuranEnc translations:

| Key | Title | Publisher | Attribution |
| --- | --- | --- | --- |
| `arabic_moyassar` | Tafsir Al-Muyassar | King Fahd Complex | `Source: King Fahd Complex (Tafsir Al-Muyassar)` |
| `arabic_mokhtasar` | Al-Mukhtasar fi Tafsir Al-Quran | Tafsir Center for Quranic Studies | `Source: Tafsir Center for Quranic Studies (Al-Mukhtasar fi Tafsir Al-Quran)` |

Install either tafsir with `downloadTranslations` or the CLI:

```ts
import { downloadTranslations, getVerse } from "noble-quran";

await downloadTranslations(["arabic_moyassar"]);

const verse = await getVerse(1, 1, { translations: "arabic_moyassar" });
console.log(verse?.translations.arabic_moyassar?.attribution);
```

## On-device storage

By default, `noble-quran` stores the SQLite database and cached source downloads in the operating system's standard user cache folder:

- macOS: `~/Library/Caches/noble-quran/qurandb.sqlite`
- Windows: `%LOCALAPPDATA%\noble-quran\qurandb.sqlite`
- Linux: `${XDG_CACHE_HOME:-~/.cache}/noble-quran/qurandb.sqlite`

Override these paths with environment variables or client options:

- Set `NOBLE_QURAN_DB` or pass `createQuran({ dbPath })` to pick a custom SQLite path.
- Set `NOBLE_QURAN_CACHE_DIR` or pass `createQuran({ cacheDir })` to pick a custom download cache folder.

## CLI commands

Run `npx noble-quran` to manage the local database from the terminal:

```bash
npx noble-quran init
npx noble-quran init english_saheeh arabic_moyassar --db ./quran.sqlite
npx noble-quran list
npx noble-quran list-remote
npx noble-quran list-remote ar
npx noble-quran add french_montada
npx noble-quran check-updates
npx noble-quran sync
```

## Development

Run the build and test suite from the repository root:

```bash
npm run typecheck
npm run build
npm test
```

## License and content terms

The code license and the text content terms are separate.

- **Package source code.** Licensed under CC-BY-4.0. See [License.md](License.md). This license covers only the software in this repository, not Quran texts or translations.
- **QuranEnc translation texts.** Governed by [QuranEnc.com](https://quranenc.com/) terms of use, not by the package code license. When using QuranEnc texts in your application, you must:
  - Keep every translation text complete and unmodified.
  - Display `Source: QuranEnc.com`, the translation name, and the version number wherever translation text appears.
  - Keep QuranEnc content free for every user.
  - Update local copies when QuranEnc.com publishes new versions (for example, via `checkForUpdates()` and `sync()`).
  - Report any errors found in the texts to QuranEnc.com.
- **Arabic tafsir texts.** `arabic_moyassar` (Tafsir Al-Muyassar) is published by King Fahd Complex for the Printing of the Holy Quran ([qurancomplex.gov.sa](https://qurancomplex.gov.sa/)). `arabic_mokhtasar` (Al-Mukhtasar fi Tafsir Al-Quran) is published by Tafsir Center for Quranic Studies ([tafsir.net](https://tafsir.net/)). Electronic publishing is permitted and print rights are reserved.
- **Surah and juz metadata.** Sourced from [Tanzil.net](https://tanzil.net/) under the Creative Commons Attribution 3.0 license.
