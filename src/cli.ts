import { resolve } from "node:path";
import { createQuran, resolveDefaultDbPath } from "./db.js";
import {
  fetchRemoteTranslations,
  installTranslations,
  syncTranslations,
} from "./ingest.js";

const USAGE = `noble-quran CLI

Usage:
  noble-quran list [--db <path>]
      List installed translations, versions, and QuranEnc.com attribution.

  noble-quran list-remote [lang]
      List available QuranEnc translations (optionally filtered by ISO code, e.g. en, fr, ar).

  noble-quran add <key...> [--db <path>] [--cache <dir>]
      Download and install one or more QuranEnc translations into the SQLite database.

  noble-quran sync [--db <path>] [--cache <dir>]
      Check installed translations against QuranEnc.com and update any newer versions.
`;

function parseFlags(args: readonly string[]): {
  readonly dbPath: string;
  readonly cacheDir?: string;
  readonly positionals: readonly string[];
} {
  let dbPath = resolveDefaultDbPath();
  let cacheDir: string | undefined;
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
    } else if (arg !== undefined) {
      positionals.push(arg);
    }
  }

  return { dbPath, cacheDir, positionals };
}

async function runCli(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(USAGE);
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
          `  ${item.key} [${item.language}, ${item.direction}] v${item.version} — ${item.title} (${item.sourceName}: ${item.sourceUrl})`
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
        `  ${item.key} [${item.language}, ${item.direction}] v${item.version} — ${item.title}`
      );
    }
    return;
  }

  if (command === "add") {
    const { dbPath, cacheDir, positionals } = parseFlags(rest);
    if (positionals.length === 0) {
      throw new Error("Usage: noble-quran add <key...> [--db <path>]");
    }
    const report = await installTranslations(dbPath, positionals, { cacheDir });
    console.log(
      `Installed ${positionals.join(", ")} into ${dbPath} (${report.translations.length} translations total, FTS rows: ${report.ftsRowCount}).`
    );
    return;
  }

  if (command === "sync") {
    const { dbPath, cacheDir } = parseFlags(rest);
    const result = await syncTranslations(dbPath, { cacheDir });
    console.log(`Checked ${result.checked} translation(s) in ${dbPath}.`);
    if (result.updated.length === 0) {
      console.log("All installed translations are up to date.");
    } else {
      for (const item of result.updated) {
        console.log(`  Updated ${item.key}: v${item.fromVersion} -> v${item.toVersion}`);
      }
    }
    return;
  }

  throw new Error(`Unknown command "${command}". Run "noble-quran --help" for usage.`);
}

runCli(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exit(1);
});
