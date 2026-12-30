// Lint rules L1-L11, C1-C3, metadata checks and lock coverage (docs/SPEC.md 8.8).
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {
  COURSE_SECTIONS,
  parseLesson,
  proseWords,
  extractUrls,
  lintLesson,
  validateLockFragment,
  numbersIn,
} from '../lib.mjs';

const filler = n => Array.from({length: n}, (_, i) => `w${i % 50}`).join(' ').replace(/\d/g, 'x');

const DOC = 'https://redis.io/docs/latest/develop/reference/eviction/';
const BLOG = 'https://blog.example.com/caching-at-scale';
const VIDEO = 'https://www.youtube.com/watch?v=abc123';

const SECTION_BODY = {
  'Hands-on lab': `### Phone thought-lab\n\n${filler(250)}\n\n### Laptop lab\n\n\`\`\`bash\nredis-cli ping\n\`\`\``,
  'How real companies use it': `- [Example Co](${BLOG}) serves 2,000,000 reads per second from cache.\n  It also keeps 3 replicas.\n- Generic pattern: a 5 minute TTL with jitter.\n\n${filler(250)}`,
  'When it breaks': ['One', 'Two', 'Three']
    .map((t, i) => `### Scenario ${t}\n\nA cache node dies at ${i + 1}0,000 rps.\n\n**Answer:** ${filler(60)}`)
    .join('\n\n'),
  'Check yourself': `${[1, 2, 3, 4, 5].map(n => `${n}. Question ${filler(10)}?`).join('\n')}\n\n### Answers\n\n${filler(150)}`,
  Resources: [
    `- [Eviction docs](${DOC}) (doc, needs network): the eviction policies.`,
    `- [Caching at scale](${BLOG}) (blog, needs network): a real production story.`,
    `- [Cache talk](${VIDEO}) (video, needs network): a 20 minute overview.`,
  ].join('\n'),
  'Go deeper with AI': `${filler(40)}\n\n\`\`\`text\nExplain cache stampedes to me.\n\`\`\`\n\n\`\`\`text\nQuiz me on TTLs.\n\`\`\``,
  'Under the hood': `${filler(250)}\n\n\`\`\`text\n+-------+     +-------+\n| app   | --> | redis |\n+-------+     +-------+\n\`\`\``,
};

function body(overrides = {}) {
  return COURSE_SECTIONS.map(t => {
    const b = t in overrides ? overrides[t] : SECTION_BODY[t] ?? filler(400);
    return b === null ? '' : `## ${t}\n\n${b}`;
  })
    .filter(Boolean)
    .join('\n\n');
}

function fragment(over = {}) {
  return {
    lessonId: 'sd-c-redis-caching',
    links: [
      {url: DOC, type: 'doc', title: 'Eviction', publisher: 'Redis', status: 'ok', checkedAt: '2026-12-29T10:00:00Z', via: 'get', evidence: []},
      {url: BLOG, type: 'blog', title: 'Caching at scale', publisher: 'Example', status: 'ok', checkedAt: '2026-12-29T10:00:00Z', via: 'get', evidence: ['2,000,000 reads per second', 'three replicas, 3 in total']},
      {url: VIDEO, type: 'video', title: 'Cache talk', publisher: 'YouTube', status: 'ok', checkedAt: '2026-12-29T10:00:00Z', via: 'oembed'},
    ],
    ...over,
  };
}

const MODULES = [
  {
    id: 'sd-m04-caching',
    title: 'Caching',
    planned: [
      {id: 'sd-c-caching-fundamentals', title: 'Fundamentals', kind: 'concept'},
      {id: 'sd-c-redis-caching', title: 'Redis', kind: 'concept'},
      {id: 'sd-cp-m04', title: 'Checkpoint', kind: 'checkpoint'},
    ],
  },
];

function lesson(text, meta = '') {
  const src = `---\nid: sd-c-redis-caching\ntrack: system-design\nmodule: Caching\norder: 502\nkind: concept\ntitle: Redis\nsummary: s\n${meta}---\n${text}\n`;
  const {lesson: l, errors} = parseLesson('x.md', src);
  assert.deepEqual(errors, []);
  return l;
}

function lint(text, {frag = fragment(), meta = '', ids = ['sd-caching', 'sd-ddia2-ch06']} = {}) {
  return lintLesson(lesson(text, meta), {
    file: 'x.md',
    fragment: frag,
    fragmentName: frag?.lessonId,
    modules: MODULES,
    lessonIds: new Set(['sd-c-redis-caching', ...ids]),
  });
}

const has = (errors, rule) => errors.some(e => e.includes(` ${rule} `));

describe('helpers', () => {
  test('proseWords ignores fenced blocks', () => {
    assert.equal(proseWords('one two\n```ts\nconst a = 1;\n```\nthree'), 3);
  });
  test('extractUrls finds markdown and bare URLs, skips code', () => {
    const urls = extractUrls(
      'See [a](https://a.com/x_(y)) and https://b.com/p. Also `http://localhost:3000`.\n```\ncurl https://c.com\n```',
    );
    assert.deepEqual(urls, ['https://a.com/x_(y)', 'https://b.com/p']);
  });
  test('parseLesson reads list fields and defaults', () => {
    const l = lesson(filler(600), 'prereqs: a, b\nddia:\nsupersedes: sd-caching\n');
    assert.deepEqual(l.prereqs, ['a', 'b']);
    assert.equal(l.ddia, undefined);
    assert.deepEqual(l.supersedes, ['sd-caching']);
    assert.equal(l.version, 1);
    assert.equal(l.minutes, 3);
    assert.equal(lesson(filler(600), 'minutes: 9\n').minutes, 9);
  });
  test('parseLesson rejects bad kind and minutes', () => {
    const {errors} = parseLesson('x.md', `---\nid: a\ntrack: dsa\nmodule: m\norder: 1\ntitle: t\nsummary: s\nkind: essay\nminutes: 0\n---\n${filler(600)}`);
    assert.ok(errors.some(e => e.includes('kind')));
    assert.ok(errors.some(e => e.includes('minutes')));
  });
  test('numbersIn strips commas and URLs', () => {
    assert.deepEqual(numbersIn('[x](https://a.com/2024) 1,500 rps and p99.9'), ['1500', '99.9']);
  });
});

describe('course lesson lints', () => {
  test('a valid lesson passes', () => {
    assert.deepEqual(lint(body()), []);
  });
  test('non-course kinds only get metadata checks', () => {
    const l = lesson('## Anything\n\n' + filler(600));
    l.kind = 'ddia';
    assert.deepEqual(lintLesson(l, {file: 'x.md', fragment: null, modules: MODULES, lessonIds: new Set()}), []);
  });
  test('L1 wrong order, missing section, preamble', () => {
    assert.ok(has(lint(body({Resources: null})), 'L1'));
    assert.ok(has(lint('Intro text\n\n' + body()), 'L1'));
    const swapped = body().replace('## Under the hood', '## TMP').replace('## Build it from scratch', '## Under the hood').replace('## TMP', '## Build it from scratch');
    assert.ok(has(lint(swapped), 'L1'));
  });
  test('L2 total words', () => {
    const short = Object.fromEntries(COURSE_SECTIONS.filter(t => !(t in SECTION_BODY)).map(t => [t, filler(50)]));
    assert.ok(has(lint(body(short)), 'L2'));
    const long = Object.fromEntries(COURSE_SECTIONS.filter(t => !(t in SECTION_BODY)).map(t => [t, filler(900)]));
    assert.ok(has(lint(body(long)), 'L2'));
  });
  test('L3 section over 1,000 words', () => {
    assert.ok(has(lint(body({'The problem in plain words': filler(1001)})), 'L3'));
  });
  test('L4 long line in text and untagged fences, not in ts fences', () => {
    const long = 'x'.repeat(61);
    assert.ok(has(lint(body({'In your stack': `${filler(300)}\n\n\`\`\`text\n${long}\n\`\`\``})), 'L4'));
    assert.ok(has(lint(body({'In your stack': `${filler(300)}\n\n\`\`\`\n${long}\n\`\`\``})), 'L4'));
    assert.deepEqual(lint(body({'In your stack': `${filler(300)}\n\n\`\`\`ts\n${long}\n\`\`\``})), []);
    assert.deepEqual(lint(body({'In your stack': `${filler(300)}\n\n\`\`\`text\n${'─'.repeat(60)}\n\`\`\``})), []);
  });
  test('L5 scenarios: count, number, answer line', () => {
    assert.ok(has(lint(body({'When it breaks': '### Only one 1\n\n**Answer:** x'})), 'L5'));
    const noNum = SECTION_BODY['When it breaks'].replace('A cache node dies at 10,000 rps.', 'A cache node dies.');
    assert.ok(has(lint(body({'When it breaks': noNum})), 'L5'));
    const noAns = SECTION_BODY['When it breaks'].replace('**Answer:**', 'Answer:');
    assert.ok(has(lint(body({'When it breaks': noAns})), 'L5'));
  });
  test('L6 questions and answers', () => {
    assert.ok(has(lint(body({'Check yourself': '1. a?\n2. b?\n\n### Answers\n\nx'})), 'L6'));
    assert.ok(has(lint(body({'Check yourself': '1. a?\n2. b?\n3. c?\n4. d?\n5. e?\n\nAnswers: x'})), 'L6'));
  });
  test('L7 bullet format, type match, type coverage', () => {
    const bad = SECTION_BODY.Resources.replace('(doc, needs network)', '(doc)');
    assert.ok(has(lint(body({Resources: bad})), 'L7'));
    const shortNote = SECTION_BODY.Resources.replace('the eviction policies.', 'short');
    assert.ok(has(lint(body({Resources: shortNote})), 'L7'));
    const wrongType = SECTION_BODY.Resources.replace('(doc, needs network)', '(paper, needs network)');
    const e = lint(body({Resources: wrongType}));
    assert.ok(e.some(x => x.includes('L7') && x.includes('in the lock')));
    assert.ok(e.some(x => x.includes('at least one doc')));
  });
  test('L8 bullets need a link or Generic pattern, and numbers need evidence', () => {
    const plain = SECTION_BODY['How real companies use it'] + '\n- Uber caches everything.';
    assert.ok(has(lint(body({'How real companies use it': plain})), 'L8'));
    const unproven = SECTION_BODY['How real companies use it'].replace('2,000,000', '4,000,000');
    const e = lint(body({'How real companies use it': unproven}));
    assert.ok(e.some(x => x.includes('L8') && x.includes('"4000000"')));
    const videoOnly = `- [Talk](${VIDEO}) says 7 nodes.\n- [Example Co](${BLOG}) 3 replicas.\n- Generic pattern: ok.`;
    const v = lint(body({'How real companies use it': videoOnly}));
    assert.ok(v.some(x => x.includes('L8') && x.includes('"7"')));
    assert.ok(!v.some(x => x.includes('L8') && x.includes('"3"')));
  });
  test('L9 two or three text prompts', () => {
    assert.ok(has(lint(body({'Go deeper with AI': '```text\none\n```'})), 'L9'));
    const four = Array(4).fill('```text\np\n```').join('\n\n');
    assert.ok(has(lint(body({'Go deeper with AI': four})), 'L9'));
  });
  test('L10 lock coverage', () => {
    assert.ok(has(lint(body(), {frag: null}), 'L10'));
    const f = fragment();
    f.links[0].status = 'failed';
    assert.ok(lint(body(), {frag: f}).some(x => x.includes('L10') && x.includes('status "failed"')));
    const extra = fragment();
    extra.links.push({url: 'https://unused.example.com/', type: 'doc', title: 't', publisher: 'p', status: 'ok', checkedAt: '2026-12-29T10:00:00Z', via: 'get'});
    assert.ok(lint(body(), {frag: extra}).some(x => x.includes('L10') && x.includes('not used')));
    const missing = fragment();
    missing.links.pop();
    assert.ok(lint(body(), {frag: missing}).some(x => x.includes('L10') && x.includes('not in the lock')));
    assert.ok(lint(body(), {frag: fragment({lessonId: 'other'})}).some(x => x.includes('L10') && x.includes('lessonId')));
  });
  test('L11 phone thought-lab', () => {
    assert.ok(has(lint(body({'Hands-on lab': `### Laptop lab\n\n${filler(250)}`})), 'L11'));
  });
});

describe('metadata', () => {
  test('id must be planned in its module', () => {
    const l = lesson(body());
    l.module = 'Databases';
    assert.ok(lintLesson(l, {file: 'x.md', fragment: fragment(), modules: MODULES, lessonIds: new Set()}).some(e => e.includes('planned[]')));
  });
  test('prereqs, ddia and supersedes must exist', () => {
    assert.deepEqual(lint(body(), {meta: 'prereqs: sd-c-caching-fundamentals, sd-caching\nddia: sd-ddia2-ch06\nsupersedes: sd-caching\n'}), []);
    const e = lint(body(), {meta: 'prereqs: sd-c-nope\nddia: sd-ddia2-ch99\nsupersedes: sd-gone\n'});
    assert.ok(e.some(x => x.includes('prereq "sd-c-nope"')));
    assert.ok(e.some(x => x.includes('ddia "sd-ddia2-ch99"')));
    assert.ok(e.some(x => x.includes('supersedes "sd-gone"')));
  });
});

describe('checkpoint lints', () => {
  const qs = (n, start = 1) => Array.from({length: n}, (_, i) => `### Q${i + start}. ${filler(20)}`).join('\n\n');
  const cp = (q = qs(8), a = qs(8)) => `## How to use this checkpoint\n\n${filler(80)}\n\n## Questions\n\n${q}\n\n## Answers\n\n${a}`;
  const lintCp = text => {
    const src = `---\nid: sd-cp-m04\ntrack: system-design\nmodule: Caching\norder: 590\nkind: checkpoint\ntitle: Checkpoint\nsummary: s\n---\n${text}\n`;
    const {lesson: l} = parseLesson('cp.md', src);
    return lintLesson(l, {file: 'cp.md', fragment: null, modules: MODULES, lessonIds: new Set()});
  };
  test('valid checkpoint passes', () => assert.deepEqual(lintCp(cp()), []));
  test('C1 sections', () => assert.ok(has(lintCp(cp().replace('## Answers', '## Solutions')), 'C1')));
  test('C2 count and sequence', () => {
    assert.ok(has(lintCp(cp(qs(7))), 'C2'));
    assert.ok(has(lintCp(cp(qs(13))), 'C2'));
    assert.ok(has(lintCp(cp(qs(8, 2))), 'C2'));
  });
  test('C3 answers match questions', () => {
    assert.ok(has(lintCp(cp(qs(8), qs(9))), 'C3'));
  });
  test('L4 and L10 apply', () => {
    assert.ok(has(lintCp(cp() + `\n\n\`\`\`text\n${'x'.repeat(61)}\n\`\`\``), 'L4'));
    assert.ok(has(lintCp(cp() + '\n\nSee https://example.com/x'), 'L10'));
  });
});

describe('validateLockFragment', () => {
  test('valid fragment', () => assert.deepEqual(validateLockFragment(fragment(), 'sd-c-redis-caching'), []));
  test('schema errors', () => {
    const f = fragment({lessonId: 'x'});
    f.links.push({...f.links[0]});
    f.links.push({url: 'http://insecure.example.com', type: 'tweet', title: '', publisher: 'p', status: 'maybe'});
    f.links[2].evidence = ['10 million'];
    const e = validateLockFragment(f, 'sd-c-redis-caching');
    for (const want of ['lessonId', 'duplicate url', 'https URL', 'type must be', '"title" is required', 'status must be', 'video entries carry no evidence']) {
      assert.ok(e.some(x => x.includes(want)), want);
    }
  });
  test('unverified entries may omit checkedAt and via', () => {
    const f = {lessonId: 'a', links: [{url: 'https://a.com/', type: 'blog', title: 't', publisher: 'p', status: 'unverified'}]};
    assert.deepEqual(validateLockFragment(f, 'a'), []);
  });
});
