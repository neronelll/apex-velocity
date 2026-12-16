/** 35.01: versioned cache, manifest, strategy and the built worker. */
import { describe, expect, it } from 'vitest';
// @ts-ignore node types are not installed for tools/tests typecheck
import { readFileSync, existsSync } from 'node:fs';
import {
  cacheName, parseCacheName, fetchStrategy, shouldCache,
  staleCaches, SHELL_PATHS,
} from '../src/core/OfflineCache';

const read = readFileSync as unknown as (p: string, e: string) => string;
const pkg = JSON.parse(read('package.json', 'utf8')) as { version: string };

describe('cache naming', () => {
  it('name carries schema and app version, parses back', () => {
    const name = cacheName(pkg.version);
    expect(name).toBe(`apex-velocity-v1-${pkg.version}`);
    expect(parseCacheName(name)).toEqual({ schema: 1, version: pkg.version });
    expect(parseCacheName('other-cache')).toBeNull();
    expect(parseCacheName('apex-velocity-vX-1.0')).toBeNull();
  });
  it('stale caches are only old apex versions', () => {
    const cur = cacheName('1.1.0');
    expect(staleCaches([cur, 'apex-velocity-v1-1.0.0', 'apex-velocity-v0-0.9', 'user-data'], cur))
      .toEqual(['apex-velocity-v1-1.0.0', 'apex-velocity-v0-0.9']);
  });
});

describe('fetch strategy', () => {
  const origin = 'https://example.com';
  it('navigation is network-first, hashed assets cache-first, rest SWR', () => {
    expect(fetchStrategy({ mode: 'navigate', url: `${origin}/`, sameOrigin: true })).toBe('navigation');
    expect(fetchStrategy({ mode: 'cors', url: `${origin}/assets/index-abc.js`, sameOrigin: true })).toBe('cache-first');
    expect(fetchStrategy({ mode: 'cors', url: `${origin}/manifest.webmanifest`, sameOrigin: true })).toBe('swr');
  });
  it('cross-origin and non-GET never cache', () => {
    expect(fetchStrategy({ mode: 'cors', url: 'https://cdn.example.com/x.js', sameOrigin: false })).toBe('passthrough');
    expect(shouldCache('GET', true)).toBe(true);
    expect(shouldCache('POST', true)).toBe(false);
    expect(shouldCache('GET', false)).toBe(false);
  });
});

describe('manifest and shell', () => {
  it('web manifest is installable-shaped', () => {
    const m = JSON.parse(read('public/manifest.webmanifest', 'utf8')) as Record<string, unknown>;
    expect(m.name).toBe('Apex Velocity');
    expect(m.display).toBe('fullscreen');
    expect(m.start_url).toBe('./');
    expect(m.scope).toBe('./');
    const icons = m.icons as { src: string }[];
    expect(icons[0].src).toBe('icons/icon.svg');
  });
  it('index links the manifest and the shell paths exist in public/', () => {
    const html = read('index.html', 'utf8');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('manifest.webmanifest');
    for (const p of ['./sw.js']) {
      expect(existsSync(`public${p.slice(1)}`), p).toBe(true);
    }
    expect(SHELL_PATHS).toContain('./manifest.webmanifest');
  });
  it('worker template has placeholders the build stamps', () => {
    const sw = read('public/sw.js', 'utf8');
    expect(sw).toContain('__APEX_CACHE_NAME__');
    expect(sw).toContain('__APEX_PRECACHE__');
    expect(sw).toContain("startsWith('apex-velocity-')");
    expect(sw).toContain('req.mode');
    expect(sw).toContain('cache.addAll(PRECACHE)');
  });
});
