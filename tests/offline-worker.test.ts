/** 35.01: execute the real worker code against a simulated
 *  CacheStorage/fetch to prove the offline paths headlessly. The
 *  full-browser airplane stand (tools/offline-stand.mjs) needs a
 *  Chromium with system libraries, absent in this sandbox. */
import { describe, expect, it } from 'vitest';
// @ts-ignore node types are not installed for tools/tests typecheck
// @ts-ignore node types are not installed for tools/tests typecheck
import { readFileSync as rf } from 'node:fs';

const read = rf as unknown as (p: string, e: string) => string;

class FakeCache {
  store = new Map<string, { status: number; body: string }>();
  async addAll(urls: string[]): Promise<void> {
    for (const u of urls) {
      const res = await fakeFetch(u);
      this.store.set(u, { status: res.status, body: res.body });
    }
  }
  async match(req: string | { url: string }, opts?: { ignoreSearch?: boolean }): Promise<unknown> {
    const url = typeof req === 'string' ? req : req.url;
    const hit = this.store.get(url) ?? [...this.store.entries()].find(([k]) => k.split('?')[0] === url.split('?')[0]);
    const v = Array.isArray(hit) ? hit[1] : hit;
    return v ? { status: v.status, body: v.body, text: async () => v.body } : undefined;
  }
  async put(req: string | { url: string }, res: { status: number; body: string }): Promise<void> {
    const url = typeof req === 'string' ? req : req.url;
    this.store.set(url, { status: res.status, body: res.body });
  }
}

const cachesMap = new Map<string, FakeCache>();
let networkDown = false;
const networkBody = new Map<string, string>([
  ['./', 'SHELL'],
  ['./index.html', 'SHELL-INDEX'],
  ['./manifest.webmanifest', 'MANIFEST'],
  ['./sw.js', 'WORKER'],
  ['./assets/index-abc.js', 'JS'],
]);
async function fakeFetch(input: string | { url: string }): Promise<{ status: number; ok: boolean; body: string; clone(): unknown }> {
  if (networkDown) throw new Error('offline');
  const url = typeof input === 'string' ? input : input.url;
  const key = [...networkBody.keys()].find((k) => url.endsWith(k.replace('./', '/')) || url === k || url.endsWith(k.slice(1)));
  const body = key ? networkBody.get(key)! : 'NET';
  return { status: 200, ok: true, body, clone() { return this; } };
}
const cachesFake = {
  open: async (name: string) => {
    if (!cachesMap.has(name)) cachesMap.set(name, new FakeCache());
    return cachesMap.get(name)!;
  },
  keys: async () => [...cachesMap.keys()],
  delete: async (name: string) => cachesMap.delete(name),
};

function loadWorker(cacheName: string, precache: string[]) {
  let src = read('public/sw.js', 'utf8');
  src = src.replace('__APEX_CACHE_NAME__', cacheName).replace('__APEX_PRECACHE__', JSON.stringify(precache));
  const listeners: Record<string, (e: unknown) => void> = {};
  const selfFake = {
    location: { origin: 'https://game.test' },
    addEventListener: (name: string, fn: (e: unknown) => void) => { listeners[name] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const fn = new Function('self', 'caches', 'fetch', 'URL', 'Response', src) as unknown as (
    s: unknown, c: unknown, f: typeof fakeFetch, U: typeof URL, R: { error(): unknown }) => void;
  fn(selfFake, cachesFake, fakeFetch, URL, { error: () => ({ status: 0, body: 'ERR' }) });
  return listeners;
}

const evt = () => {
  const e = { promises: [] as Promise<unknown>[], response: undefined as unknown,
    waitUntil(p: Promise<unknown>) { e.promises.push(p); },
    respondWith(p: Promise<unknown>) { e.response = p; } };
  return e;
};

describe('worker execution (simulated CacheStorage)', () => {
  it('install precaches, offline navigation falls back to the shell, assets cache-first, activate prunes old versions', async () => {
    cachesMap.clear();
    cachesMap.set('apex-velocity-v1-1.0.0', new FakeCache());
    cachesMap.set('user-data', new FakeCache());
    const precache = ['./', './index.html', './manifest.webmanifest', './sw.js'];
    const listeners = loadWorker('apex-velocity-v1-1.1.0', precache);

    const i = evt(); listeners.install(i); await Promise.all(i.promises);
    const cache = cachesMap.get('apex-velocity-v1-1.1.0')!;
    expect(cache).toBeTruthy();
    expect(cache.store.size).toBe(precache.length);

    networkDown = true;
    // Navigation offline -> cached shell.
    const nav = evt();
    listeners.fetch({ ...nav, request: { method: 'GET', mode: 'navigate', url: 'https://game.test/' } });
    const shell = (await nav.response) as { body: string; status: number };
    expect(shell.body).toContain('SHELL');

    // Activate deletes only the old apex cache.
    const a = evt(); listeners.activate(a); await Promise.all(a.promises);
    expect(cachesMap.has('apex-velocity-v1-1.0.0')).toBe(false);
    expect(cachesMap.has('apex-velocity-v1-1.1.0')).toBe(true);
    expect(cachesMap.has('user-data')).toBe(true);
    networkDown = false;
  });

  it('hashed asset serves from cache while offline after first fetch', async () => {
    cachesMap.clear();
    networkDown = false;
    const listeners = loadWorker('apex-velocity-v1-1.1.0', ['./index.html']);
    const i = evt(); listeners.install(i); await Promise.all(i.promises);
    const f1 = evt();
    listeners.fetch({ ...f1, request: { method: 'GET', mode: 'cors', url: 'https://game.test/assets/index-abc.js' } });
    const r1 = (await f1.response) as { body: string };
    expect(r1.body).toBe('JS');
    networkDown = true;
    const f2 = evt();
    listeners.fetch({ ...f2, request: { method: 'GET', mode: 'cors', url: 'https://game.test/assets/index-abc.js' } });
    const r2 = (await f2.response) as { body: string };
    expect(r2.body).toBe('JS');
    networkDown = false;
  });
});
