# noble-quran

Offline Node.js and TypeScript library for the Noble Quran. It ships a verified SQLite database containing all 6,236 Uthmanic Arabic verses, 114 surah records, 30 juz records, and four bundled translations with footnotes from QuranEnc.com.

The library uses the built-in `node:sqlite` module and has zero runtime dependencies.

## Requirements

- Node.js 22.5.0 or newer

## Installation

Install the package from npm:

```bash
npm install noble-quran
```

## Bundled translations

The default `data/qurandb.sqlite` file includes these four QuranEnc.com translations:

| Key | Language | Direction | Version | Source |
| --- | --- | --- | --- | --- |
| `english_saheeh` | `en` | `ltr` | `1.1.2` | [QuranEnc.com](https://quranenc.com/en/browse/english_saheeh) |
| `hausa_gummi` | `ha` | `ltr` | `1.2.3` | [QuranEnc.com](https://quranenc.com/en/browse/hausa_gummi) |
| `urdu_junagarhi` | `ur` | `rtl` | `1.1.3` | [QuranEnc.com](https://quranenc.com/en/browse/urdu_junagarhi) |
| `yoruba_mikail` | `yo` | `ltr` | `1.0.11` | [QuranEnc.com](https://quranenc.com/en/browse/yoruba_mikail) |

Every translation entry returned by the API includes its `version`, `sourceName`, and `sourceUrl`. You can install any of the other QuranEnc.com translations with the included CLI.

## Usage

Import the functions directly to query the bundled database. Call `close()` when your process exits if you want to release the SQLite handle explicitly.

### Fetch a single verse

Pass exact translation keys (`"yoruba_mikail"`) or ISO language codes (`"en"`, `"ha"`, `"yo"`, `"ur"`):

```ts
import { close, getVerse } from "noble-quran";

const verse = await getVerse(1, 1, {
	translations: ["en", "yo"],
});

if (verse) {
	console.log(verse.arabic);
	console.log(verse.translations.english_saheeh.text);
	console.log(verse.translations.english_saheeh.footnotes);
	console.log(verse.translations.yoruba_mikail.text);
}

close();
```

### Fetch a chapter

```ts
import { getChapter } from "noble-quran";

const verses = await getChapter(112, { translations: "en" });
console.log(verses.length); // 4
```

### Filter and paginate with select

```ts
import { select } from "noble-quran";

const picked = await select(
	{ chapter: 1, verse: [2, 4, 6] },
	{ translations: ["ha", "ur"] }
);

const ayatAlKursi = await select(
	{ chapter: 2 },
	{ offset: 254, limit: 1, translations: "english_saheeh" }
);
```

### Read chapter and juz metadata

```ts
import { getChapterMeta, getJuz } from "noble-quran";

const fatiha = await getChapterMeta(1);
const allChapters = await getChapterMeta();

const juz30 = await getJuz(30); // { id: 30, surah: 78, ayah: 1 }
const allJuz = await getJuz();
```

### Search translations with FTS5

The `search` function queries the SQLite FTS5 index with bound parameters and quoted tokens. Punctuation and FTS operators in user input do not throw syntax errors.

```ts
import { search } from "noble-quran";

const matches = await search("merciful", {
	language: "en",
	limit: 10,
	offset: 0,
});
```

Filter by a specific translation key with `translation: "yoruba_mikail"` instead of `language`.

### List installed translations

```ts
import { listTranslations } from "noble-quran";

const installed = await listTranslations();
```

### Open a custom database path

Use `createQuran` to query a separate SQLite file:

```ts
import { createQuran } from "noble-quran";

const quran = createQuran({ dbPath: "./custom-quran.sqlite" });
const verse = await quran.getVerse(2, 255, { translations: "en" });
quran.close();
```

## CLI

The package exposes a `noble-quran` command for managing translations in the local SQLite database.

List installed translations and versions:

```bash
npx noble-quran list
```

Browse all 78 translations on QuranEnc.com, or filter by ISO language code:

```bash
npx noble-quran list-remote
npx noble-quran list-remote fr
```

Download and install one or more additional translations into your database:

```bash
npx noble-quran add french_montada --db ./custom-quran.sqlite
```

Check installed translations against QuranEnc.com and update any newer versions:

```bash
npx noble-quran sync --db ./custom-quran.sqlite
```

## Development

Run these commands from the repository root:

```bash
npm run typecheck
npm run build
npm run build:db
npm test
```

The `npm run build:db` script downloads and caches upstream source files in `.cache/`, builds `data/qurandb.sqlite`, rebuilds the FTS5 index, and runs `verifyDatabase` to confirm all 6,236 verses, 114 chapters, 30 juz, translation row counts, versions, and attribution fields.

## Attribution and license

- Quran translations, footnotes, and Uthmanic Hafs Arabic text (`Hafs_20.zip`) come from [QuranEnc.com](https://quranenc.com/). Every translation record preserves its translator title, version string, and `https://quranenc.com/en/browse/<key>` attribution URL.
- Surah and juz metadata (`quran-data.js`) comes from [Tanzil.net](https://tanzil.net/) under the Creative Commons Attribution 3.0 license.
- Package source code is licensed under CC-BY-4.0. See [License.md](License.md).
