/**
 * Offline core (35.01): the versioned cache name and the precache /
 * runtime strategy shared by the service worker and the tests.
 *
 * The build stamps the asset list into `sw.js` (see
 * tools/stamp-sw.mjs); this module is the source of truth for the
 * cache naming, the shell fallback and which requests may be cached,
 * so the browser behaviour can be checked headlessly.
 */

/** Bump when the caching strategy changes; the app version rides along. */
export const CACHE_SCHEMA = 1;

export function cacheName(appVersion: string): string {
  return `apex-velocity-v${CACHE_SCHEMA}-${appVersion}`;
}

export function parseCacheName(name: string): { schema: number; version: string } | null {
  const m = /^apex-velocity-v(\d+)-(.+)$/.exec(name);
  if (!m) return null;
  return { schema: Number(m[1]), version: m[2] };
}

/** Shell entries that must always resolve offline (relative to scope). */
export const SHELL_PATHS = ['./', './index.html', './manifest.webmanifest', './sw.js'];

/** Only same-origin GETs are ever cached; anything else passes through. */
export function shouldCache(method: string, sameOrigin: boolean): boolean {
  return method === 'GET' && sameOrigin;
}

/**
 * Decide a fetch's strategy:
 * - navigations: network first, cached shell when offline;
 * - versioned assets (hashed names under /assets/): cache first;
 * - everything else same-origin: stale-while-revalidate.
 */
export type FetchStrategy = 'navigation' | 'cache-first' | 'swr' | 'passthrough';

export function fetchStrategy(req: { mode: string; url: string; sameOrigin: boolean }): FetchStrategy {
  if (!req.sameOrigin) return 'passthrough';
  if (req.mode === 'navigate') return 'navigation';
  const path = new URL(req.url).pathname;
  if (path.includes('/assets/')) return 'cache-first';
  return 'swr';
}

/** Cache names from a previous version that this build may delete. */
export function staleCaches(names: string[], current: string): string[] {
  return names.filter((n) => {
    const parsed = parseCacheName(n);
    return parsed !== null && n !== current;
  });
}

/**
 * Register the worker from the page (production builds only).
 * Returns the registration or null when unsupported; never throws —
 * offline support must not break the game on old browsers.
 */
export async function registerOfflineCore(appVersion: string): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const env = (import.meta as { env?: { DEV?: boolean } }).env;
  if (env?.DEV) return null;
  try {
    return await navigator.serviceWorker.register('./sw.js', { scope: './' });
  } catch {
    return null;
  }
}
