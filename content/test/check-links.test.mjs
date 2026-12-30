// content/check-links.mjs with fetch stubbed: no network.
import {test, describe, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkLink, mediumFeed, stripHtml, isStale, run, CHROME_UA} from '../check-links.mjs';

/** Stub fetch: routes maps URL -> [status, body] or a function. Records calls. */
function stub(routes) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({url, opts});
    const r = routes[url];
    if (!r) return new Response('not found', {status: 404});
    const [status, body] = typeof r === 'function' ? r() : r;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {status});
  };
  fn.calls = calls;
  return fn;
}

const POST = 'https://engineering.razorpay.com/how-we-scaled-payments-1a2b3c4d5e6f';
const feed = (link, html) =>
  `<?xml version="1.0"?><rss><channel><item><title>T</title><link>${link}?source=rss----abc---4</link>` +
  `<content:encoded><![CDATA[${html}]]></content:encoded></item></channel></rss>`;
const entry = over => ({url: POST, type: 'blog', title: 'How we scaled', publisher: 'Razorpay', status: 'unverified', evidence: ['10,000 TPS'], ...over});

describe('helpers', () => {
  test('mediumFeed', () => {
    assert.equal(mediumFeed(POST), 'https://engineering.razorpay.com/feed');
    assert.equal(mediumFeed('https://medium.com/airbnb-engineering/some-post-123'), 'https://medium.com/feed/airbnb-engineering');
    assert.equal(mediumFeed('https://someone.medium.com/post-1'), 'https://someone.medium.com/feed');
    assert.equal(mediumFeed('https://netflixtechblog.com/x'), 'https://netflixtechblog.com/feed');
    assert.equal(mediumFeed('https://redis.io/docs/'), null);
  });
  test('stripHtml drops tags and scripts, decodes entities, collapses space', () => {
    assert.equal(stripHtml('<p>Hello&nbsp;<b>World</b></p><script>x=1</script>\n &amp; &#8217;'), "hello world & '");
  });
  test('isStale', () => {
    const now = Date.parse('2027-01-10T00:00:00Z');
    assert.equal(isStale({status: 'ok', checkedAt: '2027-01-08T00:00:00Z'}, 7, now), false);
    assert.equal(isStale({status: 'ok', checkedAt: '2026-12-01T00:00:00Z'}, 7, now), true);
    assert.equal(isStale({status: 'failed', checkedAt: '2027-01-09T00:00:00Z'}, 7, now), true);
    assert.equal(isStale({status: 'ok', checkedAt: '2027-01-09T00:00:00Z'}, undefined, now), true);
  });
});

describe('checkLink', () => {
  test('200 page with evidence -> ok via get, Chrome UA sent', async () => {
    const f = stub({'https://redis.io/docs/': [200, '<html><body>Handles <i>10,000   TPS</i></body></html>']});
    const r = await checkLink(entry({url: 'https://redis.io/docs/'}), f);
    assert.deepEqual(r, {status: 'ok', via: 'get'});
    assert.equal(f.calls[0].opts.headers['User-Agent'], CHROME_UA);
  });
  test('missing evidence -> failed', async () => {
    const f = stub({'https://redis.io/docs/': [200, '<p>nothing here</p>']});
    const r = await checkLink(entry({url: 'https://redis.io/docs/'}), f);
    assert.equal(r.status, 'failed');
    assert.match(r.reason, /10,000 TPS/);
  });
  test('Medium 403 -> RSS with the post -> ok via rss', async () => {
    const f = stub({[POST]: [403, 'blocked'], 'https://engineering.razorpay.com/feed': [200, feed(POST, '<p>We reached 10,000 TPS.</p>')]});
    assert.deepEqual(await checkLink(entry(), f), {status: 'ok', via: 'rss'});
  });
  test('Medium 403 -> post not in feed -> unverified', async () => {
    const f = stub({[POST]: [403, 'blocked'], 'https://engineering.razorpay.com/feed': [200, feed('https://engineering.razorpay.com/other-post-999', '<p>10,000 TPS</p>')]});
    const r = await checkLink(entry(), f);
    assert.equal(r.status, 'unverified');
    assert.equal(r.via, 'rss');
  });
  test('Medium 403 -> post in feed without evidence -> failed', async () => {
    const f = stub({[POST]: [403, 'blocked'], 'https://engineering.razorpay.com/feed': [200, feed(POST, '<p>no numbers</p>')]});
    assert.equal((await checkLink(entry(), f)).status, 'failed');
  });
  test('403 on a non-Medium host -> failed', async () => {
    const f = stub({'https://example.com/a': [403, 'no']});
    assert.equal((await checkLink(entry({url: 'https://example.com/a'}), f)).status, 'failed');
  });
  const VIDEO = 'https://www.youtube.com/watch?v=abc';
  const OEMBED = `https://www.youtube.com/oembed?url=${encodeURIComponent(VIDEO)}&format=json`;
  test('YouTube oEmbed title match -> ok via oembed', async () => {
    const f = stub({[OEMBED]: [200, {title: 'Redis  Caching Explained'}]});
    assert.deepEqual(await checkLink(entry({url: VIDEO, type: 'video', title: 'Redis Caching Explained', evidence: undefined}), f), {status: 'ok', via: 'oembed'});
  });
  test('YouTube oEmbed title mismatch -> failed', async () => {
    const f = stub({[OEMBED]: [200, {title: 'Something else'}]});
    const r = await checkLink(entry({url: VIDEO, type: 'video', title: 'Redis Caching Explained', evidence: undefined}), f);
    assert.equal(r.status, 'failed');
    assert.equal(r.via, 'oembed');
  });
  test('YouTube oEmbed 404 (removed video) -> failed', async () => {
    const r = await checkLink(entry({url: VIDEO, type: 'video', evidence: undefined}), stub({}));
    assert.equal(r.status, 'failed');
  });
  test('5xx is retried once', async () => {
    let n = 0;
    const f = stub({'https://flaky.example.com/': () => (n++ === 0 ? [503, 'busy'] : [200, '10,000 TPS'])});
    assert.equal((await checkLink(entry({url: 'https://flaky.example.com/'}), f)).status, 'ok');
    assert.equal(f.calls.length, 2);
  });
  test('network error -> failed', async () => {
    const r = await checkLink(entry({url: 'https://down.example.com/'}), async () => {
      throw new Error('ECONNREFUSED');
    });
    assert.equal(r.status, 'failed');
  });
  test('manual entries are not fetched', async () => {
    const f = stub({});
    assert.equal((await checkLink(entry({via: 'manual', status: 'ok'}), f)).status, 'ok');
    assert.equal(f.calls.length, 0);
  });
});

describe('run', () => {
  const dirs = [];
  after(() => dirs.forEach(d => rmSync(d, {recursive: true, force: true})));
  const setup = links => {
    const root = mkdtempSync(join(tmpdir(), 'links-'));
    dirs.push(root);
    mkdirSync(join(root, 'lessons', 'system-design', 'course'), {recursive: true});
    mkdirSync(join(root, 'links'));
    const body = 'See [a](https://a.example.com/) and [b](https://b.example.com/). ' + 'x '.repeat(300);
    writeFileSync(join(root, 'lessons', 'system-design', 'course', 'l.md'), `---\nid: sd-c-x\ntrack: system-design\nmodule: M\norder: 1\ntitle: t\nsummary: s\n---\n${body}\n`);
    writeFileSync(join(root, 'links', 'sd-c-x.json'), JSON.stringify({lessonId: 'sd-c-x', links}));
    return root;
  };
  const link = (url, over = {}) => ({url, type: 'doc', title: 't', publisher: 'p', status: 'unverified', evidence: [], ...over});
  const quiet = () => {};
  const now = () => new Date('2027-01-10T00:00:00Z');

  test('--write records status, checkedAt and via; exit 0 when all used URLs ok', async () => {
    const root = setup([link('https://a.example.com/'), link('https://b.example.com/')]);
    const f = stub({'https://a.example.com/': [200, 'a'], 'https://b.example.com/': [200, 'b']});
    assert.equal(await run(root, ['--write'], {fetchImpl: f, log: quiet, now}), 0);
    const saved = JSON.parse(readFileSync(join(root, 'links', 'sd-c-x.json'), 'utf8'));
    assert.deepEqual(saved.links.map(l => [l.status, l.via, l.checkedAt]), [
      ['ok', 'get', '2027-01-10T00:00:00.000Z'],
      ['ok', 'get', '2027-01-10T00:00:00.000Z'],
    ]);
  });
  test('exit 1 when a used URL fails or is not locked; nothing written without --write', async () => {
    const root = setup([link('https://a.example.com/')]);
    const before = readFileSync(join(root, 'links', 'sd-c-x.json'), 'utf8');
    const f = stub({'https://a.example.com/': [500, 'x']});
    assert.equal(await run(root, [], {fetchImpl: f, log: quiet, now}), 1);
    assert.equal(readFileSync(join(root, 'links', 'sd-c-x.json'), 'utf8'), before);
  });
  test('--stale-days skips fresh ok entries', async () => {
    const fresh = {status: 'ok', checkedAt: '2027-01-09T00:00:00Z', via: 'get'};
    const root = setup([link('https://a.example.com/', fresh), link('https://b.example.com/', fresh)]);
    const f = stub({});
    assert.equal(await run(root, ['--stale-days', '7'], {fetchImpl: f, log: quiet, now}), 0);
    assert.equal(f.calls.length, 0);
  });
  test('--lesson limits the run and validates its argument', async () => {
    const root = setup([link('https://a.example.com/')]);
    const f = stub({});
    assert.equal(await run(root, ['--lesson', 'sd-other'], {fetchImpl: f, log: quiet, now}), 0);
    assert.equal(f.calls.length, 0);
    await assert.rejects(run(root, ['--lesson', '../etc'], {fetchImpl: f, log: quiet, now}), /lesson id/);
  });
});
