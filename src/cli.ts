import { statSync } from "node:fs";
import { resolve } from "node:path";
import { createQuran, resolveDefaultDbPath } from "./db.js";
import {
  checkForUpdates,
  fetchRemoteTranslations,
  initDatabase,
  installTranslations,
  listExternalTafsirs,
  syncTranslations,
} from "./ingest.js";

const USAGE = `noble-quran CLI

Usage:
  noble-quran init [key...] [--db <path>] [--cache <dir>] [--refresh]
      Download and verify the local SQLite database on this device.
      Installs the default QuranEnc translations when no keys are provided.

  noble-quran list [--db <path>]
      List installed translations, versions, and required source attribution.

  noble-quran list-remote [lang]
      List available QuranEnc translations and external Arabic tafsirs
      (optionally filtered by ISO code, e.g. en, fr, ar).

  noble-quran add <key...> [--db <path>] [--cache <dir>] [--refresh]
      Download and install one or more translations or Arabic tafsirs.

  noble-quran check-updates [--db <path>]
      Check installed QuranEnc translations for newer versions without writing.

  noble-quran sync [--db <path>] [--cache <dir>] [--refresh]
      Check installed QuranEnc translations and update any newer versions.
`;

function parseFlags(args: readonly string[]): {
  readonly dbPath: string;
  readonly cacheDir?: string;
  readonly forceRefresh: boolean;
  readonly positionals: readonly string[];
} {
  let dbPath = resolveDefaultDbPath();
  let cacheDir: string | undefined;
  let forceRefresh = false;
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--db") {
      const next = args[i + 1];
      if (!next) {
        throw new Error("Missing path after --db");
      }
      dbPath = resolve(next);
      i += 1;
    } else if (arg === "--cache") {
      const next = args[i + 1];
      if (!next) {
        throw new Error("Missing path after --cache");
      }
      cacheDir = resolve(next);
      i += 1;
    } else if (arg === "--refresh") {
      forceRefresh = true;
    } else if (arg !== undefined) {
      positionals.push(arg);
    }
  }

  return { dbPath, cacheDir, forceRefresh, positionals };
}

async function runCli(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(USAGE);
    return;
  }

  if (command === "init") {
    const { dbPath, cacheDir, forceRefresh, positionals } = parseFlags(rest);
    const report = await initDatabase({
      dbPath,
      cacheDir,
      forceRefresh,
      translations: positionals.length > 0 ? positionals : undefined,
    });
    const sizeBytes = statSync(dbPath).size;
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);
    console.log(`Initialized ${dbPath} (${sizeMb} MB, ${sizeBytes} bytes)`);
    console.log(
      `Verses: ${report.verseCount} | Chapters: ${report.chapterCount} | Juz: ${report.juzCount} | FTS rows: ${report.ftsRowCount}`
    );
    for (const item of report.translations) {
      console.log(
        `  ${item.key} [${item.language}] v${item.version} (${item.rowCount} rows) | Source: ${item.sourceName} (${item.sourceUrl})`
      );
    }
    return;
  }

  if (command === "list") {
    const { dbPath } = parseFlags(rest);
    const quran = createQuran({ dbPath });
    try {
      const translations = await quran.listTranslations();
      console.log(`Database: ${dbPath}`);
      console.log(`Installed translations (${translations.length}):`);
      for (const item of translations) {
        console.log(
          `  ${item.key} [${item.language}, ${item.direction}] v${item.version} | ${item.attribution} (${item.sourceUrl})`
        );
      }
    } finally {
      quran.close();
    }
    return;
  }

  if (command === "list-remote") {
    const { positionals } = parseFlags(rest);
    const language = positionals[0];
    const entries = await fetchRemoteTranslations(language);
    console.log(
      language
        ? `Available QuranEnc translations for "${language}" (${entries.length}):`
        : `Available QuranEnc translations (${entries.length}):`
    );
    for (const item of entries) {
      console.log(
        `  ${item.key} [${item.language}, ${item.direction}] v${item.version} | ${item.title} | Source: ${item.sourceName}`
      );
    }

    const normalizedLang = language?.trim().toLowerCase();
    if (normalizedLang === undefined || normalizedLang === "ar") {
      const tafsirs = listExternalTafsirs();
      console.log(
        `\nAvailable Arabic tafsirs with publisher attribution (${tafsirs.length}):`
      );
      for (const item of tafsirs) {
        console.log(
          `  ${item.key} [${item.language}, ${item.direction}] v${item.version} | ${item.title} | Source: ${item.sourceName} (${item.sourceUrl})`
        );
      }
    }
    return;
  }

  if (command === "add") {
    const { dbPath, cacheDir, forceRefresh, positionals } = parseFlags(rest);
    if (positionals.length === 0) {
      throw new Error(
        "Usage: noble-quran add <key...> [--db <path>] [--cache <dir>] [--refresh]"
      );
    }
    const report = await installTranslations(dbPath, positionals, {
      cacheDir,
      forceRefresh,
    });
    console.log(
      `Installed ${positionals.join(", ")} into ${dbPath} (${report.translations.length} translations total, FTS rows: ${report.ftsRowCount}).`
    );
    return;
  }

  if (command === "check-updates") {
    const { dbPath } = parseFlags(rest);
    const result = await checkForUpdates(dbPath);
    console.log(
      `Checked ${result.checked} QuranEnc translation(s) in ${dbPath}.`
    );
    if (result.updatesAvailable.length === 0) {
      console.log("All installed QuranEnc translations are up to date.");
    } else {
      console.log(`Updates available (${result.updatesAvailable.length}):`);
      for (const item of result.updatesAvailable) {
        console.log(
          `  ${item.key} (${item.title}): v${item.localVersion} -> v${item.remoteVersion}`
        );
      }
    }
    return;
  }

  if (command === "sync") {
    const { dbPath, cacheDir, forceRefresh } = parseFlags(rest);
    const result = await syncTranslations(dbPath, { cacheDir, forceRefresh });
    console.log(
      `Checked ${result.checked} QuranEnc translation(s) in ${dbPath}.`
    );
    if (result.updated.length === 0) {
      console.log("All installed QuranEnc translations are up to date.");
    } else {
      for (const item of result.updated) {
        console.log(
          `  Updated ${item.key}: v${item.fromVersion} -> v${item.toVersion}`
        );
      }
    }
    return;
  }

  throw new Error(
    `Unknown command "${command}". Run "noble-quran --help" for usage.`
  );
}

runCli(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exit(1);
});
