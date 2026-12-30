import {
  canRevert,
  carryOverPairs,
  formatMinutes,
  groupModules,
  haveVersions,
  isProtected,
  mergeLessons,
  moduleStats,
  neighbors,
  normalizeBundled,
  parseSyncedLesson,
  protectedIdsFrom,
  selectApplicable,
  sectionSlug,
  splitSections,
  supersedeMap,
  trackSequence,
  readingMinutes,
  type CourseModule,
  type Lesson,
} from '../src/contentModel';
import {threadIdFor} from '../src/navigation';

const lesson = (id: string, over: Partial<Lesson> = {}): Lesson => ({
  id,
  track: 'dsa',
  module: 'Arrays',
  order: 1,
  title: id,
  summary: '',
  body: '',
  problems: [],
  version: 1,
  source: 'reviewed',
  minutes: 5,
  ...over,
});
const ai = (id: string, version: number, over: Partial<Lesson> = {}) =>
  lesson(id, {source: 'ai', version, ...over});

describe('mergeLessons', () => {
  const bundled = [
    lesson('b', {order: 2}),
    lesson('a', {order: 1}),
    lesson('sd', {track: 'system-design', order: 1}),
  ];

  it('replaces a bundled lesson only with a newer overlay version', () => {
    const merged = mergeLessons(bundled, [
      ai('a', 2, {title: 'new a'}),
      ai('b', 1, {title: 'same version b'}),
    ]);
    expect(merged.find(l => l.id === 'a')?.title).toBe('new a');
    expect(merged.find(l => l.id === 'b')?.title).toBe('b');
  });

  it('adds new AI lessons and sorts by track order then order', () => {
    const merged = mergeLessons(
      bundled,
      [
        ai('ai-x', 1, {order: 900}),
        ai('ai-sd', 1, {track: 'system-design', order: 900}),
      ],
      ['system-design', 'dsa'],
    );
    expect(merged.map(l => l.id)).toEqual(['sd', 'ai-sd', 'a', 'b', 'ai-x']);
  });

  it('groups a track into modules in lesson order', () => {
    const merged = mergeLessons(bundled, [
      ai('ai-x', 1, {module: 'New module', order: 900}),
    ]);
    expect(groupModules(merged, 'dsa')).toEqual([
      {title: 'Arrays', data: [merged[0], merged[1]], planned: []},
      {title: 'New module', data: [merged[2]], planned: []},
    ]);
  });
});

describe('protection', () => {
  it('protects done or settled lessons', () => {
    expect(isProtected('done', false)).toBe(true);
    expect(isProtected('in_progress', true)).toBe(true);
    expect(isProtected('in_progress', false)).toBe(false);
    expect(isProtected(undefined, false)).toBe(false);
  });

  it('collects protected ids from statuses and settled ids', () => {
    expect(
      protectedIdsFrom({a: 'done', b: 'in_progress', c: 'not_started'}, ['c']),
    ).toEqual(['a', 'c']);
  });
});

describe('selectApplicable', () => {
  const local = {a: 1, b: 2, c: 1};

  it('never replaces a protected lesson', () => {
    expect(selectApplicable([ai('a', 5)], local, ['a'])).toEqual([]);
  });

  it('ignores older and equal versions', () => {
    expect(selectApplicable([ai('b', 1), ai('b', 2)], local, [])).toEqual([]);
  });

  it('accepts newer versions and new AI lessons, newest copy per id', () => {
    const out = selectApplicable(
      [ai('c', 2), ai('c', 3), ai('ai-new', 1)],
      local,
      [],
    );
    expect(out.map(l => [l.id, l.version])).toEqual([
      ['c', 3],
      ['ai-new', 1],
    ]);
  });
});

describe('revert', () => {
  it('only refreshed lessons with a bundled base can be reverted', () => {
    expect(canRevert(ai('a', 2), true)).toBe(true);
    expect(canRevert(ai('ai-x', 1), false)).toBe(false);
    expect(canRevert(lesson('a'), true)).toBe(false);
  });

  it('after a revert, have reports the reverted version so it is not re-applied', () => {
    const merged = mergeLessons([lesson('a')], []);
    const have = haveVersions(merged, {a: 2});
    expect(have).toEqual({a: 2});
    expect(selectApplicable([ai('a', 2)], have, [])).toEqual([]);
    expect(selectApplicable([ai('a', 3)], have, [])).toHaveLength(1);
  });
});

describe('parseSyncedLesson', () => {
  it('rejects malformed lessons and forces source ai', () => {
    expect(parseSyncedLesson(null)).toBeNull();
    expect(parseSyncedLesson({id: 'x', version: 1})).toBeNull();
    const l = parseSyncedLesson({
      ...ai('x', 2),
      source: 'reviewed',
      problems: ['two-sum', 3],
    });
    expect(l?.source).toBe('ai');
    expect(l?.problems).toEqual(['two-sum']);
  });
});

describe('sections', () => {
  it('splits at "## " headings, keeps the intro, ignores code fences', () => {
    const body = [
      'Intro text',
      '## Core idea',
      'Idea',
      '```md',
      '## not a heading',
      '```',
      '## Complexity',
      'O(n)',
    ].join('\n');
    const s = splitSections(body);
    expect(s.map(x => x.heading)).toEqual([null, 'Core idea', 'Complexity']);
    expect(s[0].content).toBe('Intro text');
    expect(s[1].content).toContain('## not a heading');
  });

  it('slugs section headings', () => {
    expect(sectionSlug('Worked example (TypeScript)')).toBe(
      'worked-example-typescript',
    );
    expect(sectionSlug('  Trade-offs & costs!  ')).toBe('trade-offs-costs');
    expect(sectionSlug('x'.repeat(80))).toHaveLength(60);
  });

  it('builds thread ids for lessons, sections and problems', () => {
    expect(threadIdFor('dsa-two-pointers')).toBe('dsa-two-pointers');
    expect(threadIdFor('dsa-two-pointers', undefined, 'Core idea')).toBe(
      'dsa-two-pointers#core-idea',
    );
    expect(threadIdFor('dsa-two-pointers', '3sum', 'Core idea')).toBe(
      'problem:3sum',
    );
  });
});

const sd = (
  id: string,
  module: string,
  order: number,
  over: Partial<Lesson> = {},
) => lesson(id, {track: 'system-design', module, order, ...over});

const mod = (
  id: string,
  title: string,
  order: number,
  planned: CourseModule['planned'] = [],
): CourseModule => ({
  id,
  track: 'system-design',
  order,
  title,
  description: `${title} description`,
  objectives: [],
  planned,
});

describe('course modules', () => {
  const modules = [
    mod('sd-m04-caching', 'Caching', 5, [
      {
        id: 'sd-c-caching-fundamentals',
        title: 'Caching fundamentals',
        kind: 'concept',
      },
      {id: 'sd-c-redis-caching', title: 'Redis', kind: 'concept'},
      {id: 'sd-cp-m04', title: 'Checkpoint: Caching', kind: 'checkpoint'},
    ]),
    mod('sd-m00-start', 'Start here', 1, [
      {id: 'sd-c-course-intro', title: 'Intro', kind: 'concept'},
      {id: 'sd-c-estimation', title: 'Estimation', kind: 'concept'},
    ]),
    mod('sd-m09-empty', 'Empty', 10),
    {...mod('dsa-m', 'Arrays', 1), track: 'dsa'},
  ];
  const list = mergeLessons(
    [
      sd('sd-caching', 'Quick revision', 5),
      sd('sd-c-redis-caching', 'Caching', 502, {supersedes: ['sd-caching']}),
      sd('sd-c-course-intro', 'Start here', 101),
      sd('sd-c-zz', 'Start here', 101),
      lesson('dsa-a'),
    ],
    [ai('ai-sd', 1, {track: 'system-design', module: 'From AI', order: 900})],
  );
  const groups = groupModules(list, 'system-design', modules);

  it('orders metadata modules first, then unknown modules in first-seen order', () => {
    expect(groups.map(g => g.title)).toEqual([
      'Start here',
      'Caching',
      'Quick revision',
      'From AI',
    ]);
    expect(groups[0].module?.id).toBe('sd-m00-start');
    expect(groups[2].module).toBeUndefined();
  });

  it('sorts lessons by order then id and lists unwritten planned lessons', () => {
    expect(groups[0].data.map(l => l.id)).toEqual([
      'sd-c-course-intro',
      'sd-c-zz',
    ]);
    expect(groups[0].planned.map(p => p.id)).toEqual(['sd-c-estimation']);
    expect(groups[1].planned.map(p => p.id)).toEqual([
      'sd-c-caching-fundamentals',
      'sd-cp-m04',
    ]);
  });

  it('a track without modules metadata groups as before', () => {
    expect(groupModules(list, 'dsa')).toEqual([
      {title: 'Arrays', data: [list.find(l => l.id === 'dsa-a')], planned: []},
    ]);
  });

  it('builds the reading sequence and neighbours', () => {
    const seq = trackSequence(groups);
    expect(seq.map(l => l.id)).toEqual([
      'sd-c-course-intro',
      'sd-c-zz',
      'sd-c-redis-caching',
      'sd-caching',
      'ai-sd',
    ]);
    expect(neighbors(seq, 'sd-c-course-intro')).toEqual({
      prev: undefined,
      next: seq[1],
    });
    expect(neighbors(seq, 'ai-sd')).toEqual({prev: seq[3], next: undefined});
    expect(neighbors(seq, 'missing')).toEqual({});
  });

  it('computes module stats', () => {
    expect(moduleStats(groups[1], {'sd-c-redis-caching': 'done'})).toEqual({
      lessons: 1,
      minutes: 5,
      done: 1,
      coming: 2,
    });
  });

  it('maps superseded lessons to their replacement', () => {
    const bundled = [
      sd('sd-caching', 'Quick revision', 5),
      sd('sd-c-redis-caching', 'Caching', 502, {
        supersedes: ['sd-caching', 'sd-missing'],
      }),
    ];
    expect([...supersedeMap(bundled)]).toEqual([
      ['sd-caching', 'sd-c-redis-caching'],
    ]);
    expect(carryOverPairs(bundled)).toEqual([
      {newId: 'sd-c-redis-caching', oldIds: ['sd-caching', 'sd-missing']},
    ]);
    expect(carryOverPairs([sd('x', 'M', 1)])).toEqual([]);
  });

  it('a refreshed overlay keeps the bundled course placement', () => {
    const base = sd('sd-c-redis-caching', 'Caching', 502, {
      kind: 'concept',
      prereqs: ['sd-c-caching-fundamentals'],
      supersedes: ['sd-caching'],
    });
    const over = ai('sd-c-redis-caching', 2, {
      track: 'system-design',
      module: 'Fundamentals',
      order: 3,
      title: 'Redis v2',
    });
    const [m] = mergeLessons([base], [over]);
    expect(m).toMatchObject({
      title: 'Redis v2',
      source: 'ai',
      version: 2,
      module: 'Caching',
      order: 502,
      kind: 'concept',
      prereqs: ['sd-c-caching-fundamentals'],
      supersedes: ['sd-caching'],
    });
  });
});

describe('reading time', () => {
  it('counts prose words outside code fences, rounded up per 200', () => {
    const words = (n: number) => Array(n).fill('w').join(' ');
    expect(readingMinutes('')).toBe(0);
    expect(readingMinutes(words(200))).toBe(1);
    expect(readingMinutes(words(201))).toBe(2);
    expect(
      readingMinutes(
        `${words(150)}\n\`\`\`ts\n${words(500)}\n\`\`\`\n${words(50)}`,
      ),
    ).toBe(1);
  });

  it('formats minutes', () => {
    expect(formatMinutes(40)).toBe('40m');
    expect(formatMinutes(60)).toBe('1h');
    expect(formatMinutes(95)).toBe('1h 35m');
  });

  it('normalizeBundled works for catalog v1 and v2 lessons', () => {
    const v1 = normalizeBundled({
      id: 'a',
      body: Array(450).fill('w').join(' '),
    } as Partial<Lesson> & {id: string});
    expect(v1).toMatchObject({minutes: 3, version: 1, source: 'reviewed'});
    expect(v1.kind).toBeUndefined();
    const v2 = normalizeBundled({
      id: 'b',
      body: 'x',
      kind: 'checkpoint',
      minutes: 12,
      prereqs: ['p', 3 as unknown as string],
    });
    expect(v2).toMatchObject({kind: 'checkpoint', minutes: 12, prereqs: ['p']});
    expect(
      normalizeBundled({id: 'c', body: '', kind: 'bogus' as never}).kind,
    ).toBeUndefined();
  });
});

describe('parseSyncedLesson course fields', () => {
  it('computes minutes and ignores course metadata from AI output', () => {
    const l = parseSyncedLesson({
      ...ai('x', 2),
      body: Array(250).fill('w').join(' '),
      minutes: 99,
      kind: 'checkpoint',
      prereqs: ['y'],
      supersedes: ['z'],
    });
    expect(l?.minutes).toBe(2);
    expect(l?.kind).toBeUndefined();
    expect(l?.prereqs).toBeUndefined();
    expect(l?.supersedes).toBeUndefined();
  });

  it('accepts lessons without the new fields', () => {
    const rest: Record<string, unknown> = {...ai('x', 1, {body: 'one two'})};
    delete rest.minutes;
    expect(parseSyncedLesson(rest)?.minutes).toBe(1);
  });
});
