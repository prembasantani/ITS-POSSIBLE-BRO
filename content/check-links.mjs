#!/usr/bin/env node
// Verifies the link lock fragments in content/links/<lesson-id>.json against the live web
// (docs/SPEC.md 8.8). Needs network; the build checks the fragments offline.
// Usage: node content/check-links.mjs [--lesson <id>] [--write] [--stale-days N]
//   --lesson <id>    check one lesson's fragment only
//   --write          save status/checkedAt/via back into the fragments
//   --stale-days N   only re-check entries that are not ok or were checked more than N days ago
// Exit code 1 if any URL used by a lesson is not ok after the run.
import {readFileSync, readdirSync, writeFileSync, existsSync} from 'node:fs';
import {join, dirname, basename} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseLesson, extractUrls} from './lib.mjs';

export const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const TIMEOUT_MS = 20_000;
export const TRIES = 2;
export const CONCURRENCY = 4;
/** Custom-domain Medium publications. *.medium.com and medium.com/<pub> are detected by host. */
export const KNOWN_MEDIUM_HOSTS = new Set([
  'engineering.razorpay.com',
  'netflixtechblog.com',
  'blog.flipkart.tech',
  'bytes.swiggy.com',
  'blog.hotstar.com',
  'medium.com',
]);
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: '-', mdash: '-', hellip: '...'};

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML -> lower-case text with whitespace collapsed, for evidence matching. */
export function stripHtml(html) {
  const text = html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return normText(decodeEntities(text));
}

/** Lower-case, typographic quotes and dashes folded, whitespace collapsed. */
export function normText(s) {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function missingEvidence(entry, text) {
  return (entry.evidence ?? []).filter(e => !text.includes(normText(e)));
}

export function isYouTube(url) {
  return YOUTUBE_HOSTS.has(new URL(url).hostname);
}

/** Feed URL for a Medium-hosted post, or null if the URL is not on Medium. */
export function mediumFeed(url) {
  const u = new URL(url);
  if (u.hostname === 'medium.com') {
    const pub = u.pathname.split('/').filter(Boolean)[0];
    return pub ? `https://medium.com/feed/${pub}` : null;
  }
  if (u.hostname.endsWith('.medium.com') || KNOWN_MEDIUM_HOSTS.has(u.hostname)) return `${u.origin}/feed`;
  return null;
}

const cleanPath = p => p.replace(/\/+$/, '') || '/';

/** Items of an RSS feed as {link, content} with content HTML-stripped. */
export function parseFeed(xml) {
  return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/g)].map(([item]) => {
    const pick = tag => {
      const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(item);
      return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim() : '';
    };
    return {link: decodeEntities(pick('link')), content: stripHtml(pick('content:encoded') || pick('description'))};
  });
}

/** Finds a post in a feed by URL path (query strings such as ?source=rss... ignored). */
export function findInFeed(items, url) {
  const want = new URL(url);
  const path = cleanPath(want.pathname);
  return items.find(i => {
    try {
      const u = new URL(i.link);
      return u.hostname === want.hostname && cleanPath(u.pathname) === path;
    } catch {
      return false;
    }
  });
}

/** fetch with timeout and retries on network errors, timeouts, 429 and 5xx. */
export async function fetchWithRetry(url, opts = {}, fetchImpl = globalThis.fetch) {
  let last;
  for (let i = 0; i < TRIES; i++) {
    try {
      const res = await fetchImpl(url, {
        redirect: 'follow',
        ...opts,
        headers: {'User-Agent': CHROME_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', ...opts.headers},
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status !== 429 && res.status < 500) return res;
      last = new Error(`HTTP ${res.status}`);
      last.response = res;
    } catch (e) {
      last = e;
    }
  }
  if (last?.response) return last.response;
  throw last;
}

/**
 * Checks one lock entry. Returns {status, via, reason}.
 * Entries with via "manual" were verified by a person and are left as they are.
 */
export async function checkLink(entry, fetchImpl = globalThis.fetch) {
  if (entry.via === 'manual') return {status: entry.status, via: 'manual', reason: 'manual entry, not re-checked'};
  try {
    if (isYouTube(entry.url)) {
      const res = await fetchWithRetry(`https://www.youtube.com/oembed?url=${encodeURIComponent(entry.url)}&format=json`, {}, fetchImpl);
      if (res.status !== 200) return {status: 'failed', via: 'oembed', reason: `oEmbed HTTP ${res.status}`};
      const data = await res.json();
      if (normText(decodeEntities(String(data.title ?? ''))) !== normText(entry.title)) {
        return {status: 'failed', via: 'oembed', reason: `title mismatch: YouTube says "${data.title}"`};
      }
      return {status: 'ok', via: 'oembed'};
    }
    const res = await fetchWithRetry(entry.url, {}, fetchImpl);
    if (res.status === 200) {
      const missing = missingEvidence(entry, stripHtml(await res.text()));
      if (missing.length) return {status: 'failed', via: 'get', reason: `evidence not on page: ${missing.map(m => JSON.stringify(m)).join(', ')}`};
      return {status: 'ok', via: 'get'};
    }
    const feed = res.status === 403 ? mediumFeed(entry.url) : null;
    if (!feed) return {status: 'failed', via: 'get', reason: `HTTP ${res.status}`};
    const fr = await fetchWithRetry(feed, {headers: {Accept: 'application/rss+xml, application/xml, text/xml'}}, fetchImpl);
    if (fr.status !== 200) return {status: 'unverified', via: 'rss', reason: `page 403, feed HTTP ${fr.status}`};
    const item = findInFeed(parseFeed(await fr.text()), entry.url);
    if (!item) return {status: 'unverified', via: 'rss', reason: 'page 403 and post not in the RSS feed'};
    const missing = missingEvidence(entry, item.content);
    if (missing.length) return {status: 'failed', via: 'rss', reason: `evidence not in feed content: ${missing.map(m => JSON.stringify(m)).join(', ')}`};
    return {status: 'ok', via: 'rss'};
  } catch (e) {
    return {status: 'failed', via: entry.via && entry.via !== 'manual' ? entry.via : 'get', reason: e.name === 'TimeoutError' ? 'timeout' : e.message};
  }
}

/** Runs fn over items with at most `limit` in flight; results keep input order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, worker));
  return out;
}

export function isStale(entry, staleDays, now = Date.now()) {
  if (staleDays === undefined || entry.status !== 'ok') return true;
  const t = Date.parse(entry.checkedAt ?? '');
  return Number.isNaN(t) || now - t > staleDays * 86_400_000;
}

function parseArgs(argv) {
  const args = {write: false, lesson: undefined, staleDays: undefined};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--write') args.write = true;
    else if (a === '--lesson') args.lesson = argv[++i];
    else if (a === '--stale-days') args.staleDays = Number(argv[++i]);
    else throw new Error(`unknown argument "${a}"`);
  }
  if (args.lesson !== undefined && !/^[a-z0-9-]+$/.test(args.lesson)) throw new Error('--lesson needs a lesson id');
  if (args.staleDays !== undefined && !(Number.isFinite(args.staleDays) && args.staleDays >= 0)) throw new Error('--stale-days needs a number >= 0');
  return args;
}

/** URLs used by each lesson body, keyed by lesson id. */
function lessonUrls(root) {
  const walk = dir =>
    existsSync(dir)
      ? readdirSync(dir, {withFileTypes: true}).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []))
      : [];
  const map = new Map();
  for (const f of walk(join(root, 'lessons'))) {
    const {lesson} = parseLesson(f, readFileSync(f, 'utf8'));
    if (lesson?.id) map.set(lesson.id, extractUrls(lesson.body));
  }
  return map;
}

export async function run(root, argv, {fetchImpl = globalThis.fetch, log = console.log, now = () => new Date()} = {}) {
  const args = parseArgs(argv);
  const linksDir = join(root, 'links');
  const used = lessonUrls(root);
  const names = existsSync(linksDir) ? readdirSync(linksDir).filter(n => n.endsWith('.json')).sort() : [];
  const ids = args.lesson ? [args.lesson] : [...new Set([...names.map(n => basename(n, '.json')), ...[...used].filter(([, u]) => u.length).map(([id]) => id)])].sort();
  let bad = 0;
  for (const id of ids) {
    const path = join(linksDir, `${id}.json`);
    const urls = used.get(id) ?? [];
    if (!existsSync(path)) {
      if (urls.length) {
        log(`${id}: FAIL no content/links/${id}.json for ${urls.length} URLs`);
        bad += urls.length;
      }
      continue;
    }
    const frag = JSON.parse(readFileSync(path, 'utf8'));
    const links = Array.isArray(frag.links) ? frag.links : [];
    const results = await mapLimit(links, CONCURRENCY, async entry => {
      if (!isStale(entry, args.staleDays, now().getTime())) return null;
      return checkLink(entry, fetchImpl);
    });
    const checkedAt = now().toISOString();
    links.forEach((entry, i) => {
      const r = results[i];
      if (r) {
        log(`${id}: ${r.status.toUpperCase().padEnd(10)} ${entry.url}${r.reason ? `  (${r.reason})` : ''}`);
        if (r.via !== 'manual') Object.assign(entry, {status: r.status, checkedAt, via: r.via});
      }
    });
    const byUrl = new Map(links.map(l => [l.url, l]));
    for (const u of urls) {
      const e = byUrl.get(u);
      if (!e) log(`${id}: FAIL ${u} is used but not in the lock fragment`);
      if (!e || e.status !== 'ok') bad++;
    }
    if (args.write) writeFileSync(path, JSON.stringify(frag, null, 2) + '\n');
  }
  log(bad ? `${bad} used URL(s) not ok` : 'all used URLs ok');
  return bad ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = dirname(fileURLToPath(import.meta.url));
  run(root, process.argv.slice(2)).then(
    code => process.exit(code),
    e => {
      console.error(e.message);
      process.exit(2);
    },
  );
}
