import { homedir } from "node:os";
import { join, resolve } from "node:path";

const APP_DIR_NAME = "noble-quran";
const DEFAULT_DB_FILENAME = "qurandb.sqlite";
const DEFAULT_DOWNLOADS_DIRNAME = "downloads";

export function resolveCacheRoot(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir()
): string {
  if (platform === "darwin") {
    return join(home, "Library", "Caches", APP_DIR_NAME);
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim();
    const base =
      localAppData && localAppData.length > 0
        ? localAppData
        : join(home, "AppData", "Local");
    return join(base, APP_DIR_NAME);
  }
  const xdgCacheHome = env.XDG_CACHE_HOME?.trim();
  const base =
    xdgCacheHome && xdgCacheHome.length > 0 ? xdgCacheHome : join(home, ".cache");
  return join(base, APP_DIR_NAME);
}

export function resolveDefaultDbPath(): string {
  const override = process.env.NOBLE_QURAN_DB?.trim();
  if (override && override.length > 0) {
    return resolve(override);
  }
  return join(resolveCacheRoot(), DEFAULT_DB_FILENAME);
}

export function resolveDefaultCacheDir(): string {
  const override = process.env.NOBLE_QURAN_CACHE_DIR?.trim();
  if (override && override.length > 0) {
    return resolve(override);
  }
  return join(resolveCacheRoot(), DEFAULT_DOWNLOADS_DIRNAME);
}
