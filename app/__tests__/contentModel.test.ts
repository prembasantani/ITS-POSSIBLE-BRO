import {
  canRevert,
  groupModules,
  haveVersions,
  isProtected,
  mergeLessons,
  parseSyncedLesson,
  protectedIdsFrom,
  selectApplicable,
  sectionSlug,
  splitSections,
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
      {title: 'Arrays', data: [merged[0], merged[1]]},
      {title: 'New module', data: [merged[2]]},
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
