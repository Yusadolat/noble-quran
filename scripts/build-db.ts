import { statSync } from "node:fs";
import { resolve } from "node:path";
import { buildDatabase } from "../src/ingest.js";
import { DEFAULT_TRANSLATION_KEYS } from "../src/schema.js";

function parseArgs(argv: readonly string[]): {
  readonly dbPath: string;
  readonly cacheDir: string;
  readonly forceRefresh: boolean;
  readonly translationKeys: readonly string[];
} {
  let dbPath = resolve(process.cwd(), "data/qurandb.sqlite");
  let cacheDir = resolve(process.cwd(), ".cache");
  let forceRefresh = false;
  const keys: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") {
      const next = argv[i + 1];
      if (!next) {
        throw new Error("Missing path after --db");
      }
      dbPath = resolve(next);
      i += 1;
    } else if (arg === "--cache") {
      const next = argv[i + 1];
      if (!next) {
        throw new Error("Missing path after --cache");
      }
      cacheDir = resolve(next);
      i += 1;
    } else if (arg === "--refresh") {
      forceRefresh = true;
    } else if (arg !== undefined) {
      keys.push(arg);
    }
  }

  return {
    dbPath,
    cacheDir,
    forceRefresh,
    translationKeys: keys.length > 0 ? keys : [...DEFAULT_TRANSLATION_KEYS],
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const report = await buildDatabase(args);
  const sizeBytes = statSync(args.dbPath).size;
  const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);

  console.log(`Built and verified ${args.dbPath} (${sizeMb} MB, ${sizeBytes} bytes)`);
  console.log(
    `Verses: ${report.verseCount} | Chapters: ${report.chapterCount} | Juz: ${report.juzCount} | FTS rows: ${report.ftsRowCount}`
  );
  for (const item of report.translations) {
    console.log(
      `  - ${item.key} [${item.language}] v${item.version} (${item.rowCount} rows) — ${item.sourceName} (${item.sourceUrl})`
    );
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`build-db failed: ${message}`);
  process.exit(1);
});
