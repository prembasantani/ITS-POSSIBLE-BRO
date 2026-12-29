import type {Lesson} from '../src/contentModel';
import {DEFAULT_PROFILE} from '../src/plan';
import {
  buildCoursePrompt,
  buildProblemPrompt,
  buildSectionPrompt,
  LESSON_END,
  LESSON_START,
  NOTE_END,
  NOTE_START,
  parsePasted,
  planImport,
} from '../src/promptKit';

const lesson = (id: string, extra: Partial<Lesson> = {}): Lesson => ({
  id,
  track: 'system-design',
  module: 'DDIA (2nd ed.)',
  order: 20,
  title: 'DDIA Ch 11: Batch Processing',
  summary: 's',
  body: '## Key ideas\nBatch jobs read immutable input and write new output.',
  problems: [],
  version: 1,
  source: 'reviewed',
  ...extra,
});

const BODY = 'Real lesson content. '.repeat(30);

describe('prompts', () => {
  it('section prompt carries the material, goal, earlier notes and the note template', () => {
    const p = buildSectionPrompt({
      lesson: lesson('sd-ddia2-ch11'),
      section: 'Key ideas',
      sectionText:
        '## Key ideas\nSFTP drops can leave half a file at the partner.',
      profile: DEFAULT_PROFILE,
      notes: [
        {
          id: 'n',
          lessonId: 'sd-ddia2-ch11',
          section: 'Key ideas',
          body: 'Gaps: completion markers',
          createdAt: 0,
        },
      ],
    });
    expect(p).toContain('SFTP drops can leave half a file');
    expect(p).toContain(DEFAULT_PROFILE.target);
    expect(p).toContain('Gaps: completion markers');
    expect(p).toContain(NOTE_START);
    expect(p).toContain('Lesson: sd-ddia2-ch11');
    expect(p).toContain('Section: Key ideas');
  });

  it('problem prompt links the LeetCode problem and does not ask for the solution', () => {
    const p = buildProblemPrompt({
      lesson: lesson('dsa-two-pointers'),
      problemTitle: '3Sum',
      problemSlug: '3sum',
      profile: DEFAULT_PROFILE,
    });
    expect(p).toContain('https://leetcode.com/problems/3sum/');
    expect(p).toContain('Do not give me the solution');
  });

  it('course prompt marks protected lessons and lists tracks', () => {
    const p = buildCoursePrompt({
      profile: DEFAULT_PROFILE,
      progressSummary: '- DSA: 3/21',
      catalogIndex: [
        {id: 'a', track: 'dsa', module: 'M', title: 'A', protected: true},
        {id: 'b', track: 'dsa', module: 'M', title: 'B', protected: false},
      ],
      notes: [],
      tracks: ['dsa', 'backend'],
    });
    expect(p).toContain('a | dsa | M | A | PROTECTED');
    expect(p).not.toContain('b | dsa | M | B | PROTECTED');
    expect(p).toContain('one of: dsa, backend');
    expect(p).toContain(LESSON_START);
  });
});

describe('parsePasted', () => {
  it('reads note blocks even inside code fences and bold markers', () => {
    const text = [
      'Great work! Here is your summary:',
      '```',
      NOTE_START,
      '**Lesson:** sd-ddia2-ch11',
      'Section: Key ideas',
      'I knew: idempotent outputs',
      'Gaps: how to detect a half-transferred SFTP file',
      NOTE_END,
      '```',
    ].join('\n');
    const {notes} = parsePasted(text);
    expect(notes).toEqual([
      {
        lessonId: 'sd-ddia2-ch11',
        section: 'Key ideas',
        body: 'I knew: idempotent outputs\nGaps: how to detect a half-transferred SFTP file',
      },
    ]);
  });

  it('reads several lesson blocks and ignores incomplete ones', () => {
    const block = (head: string, body: string) =>
      `${LESSON_START}\n${head}\n---\n${body}\n${LESSON_END}`;
    const text = [
      block(
        'id: ai-file-transfer-integrity\nreplaces:\ntrack: backend\nmodule: Data pipelines\ntitle: File transfer integrity\nsummary: Detect partial files.',
        BODY,
      ),
      block('id: ai-x\ntrack: backend\ntitle: Too short', 'short'),
      `${LESSON_START}\nno separator here\n${LESSON_END}`,
    ].join('\n\n');
    const {lessons} = parsePasted(text);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      id: 'ai-file-transfer-integrity',
      replaces: '',
      track: 'backend',
      module: 'Data pipelines',
      title: 'File transfer integrity',
    });
  });

  it('strips the template hint in parentheses from field values', () => {
    const text = `${LESSON_START}\nid: ai-a   (for a new lesson; ignored when replaces is set)\ntrack: dsa\ntitle: A\n---\n${BODY}\n${LESSON_END}`;
    expect(parsePasted(text).lessons[0].id).toBe('ai-a');
  });
});

describe('planImport', () => {
  const existing = new Map<string, Lesson>([
    ['sd-ddia2-ch11', lesson('sd-ddia2-ch11', {version: 2})],
    ['sd-done', lesson('sd-done')],
    [
      'ai-file-transfer-integrity',
      lesson('ai-file-transfer-integrity', {
        track: 'backend',
        order: 900,
        source: 'ai',
      }),
    ],
  ]);
  const base = {
    existing,
    protectedIds: new Set(['sd-done']),
    tracks: ['dsa', 'system-design', 'backend'],
    now: 5,
  };
  const p = (extra: Record<string, string>) => ({
    id: '',
    replaces: '',
    track: 'backend',
    module: '',
    title: 'T',
    summary: '',
    body: BODY,
    ...extra,
  });

  it('replaces a non-protected lesson with version + 1, keeping its place', () => {
    const {apply, skipped} = planImport({
      ...base,
      parsed: [p({replaces: 'sd-ddia2-ch11', title: 'Batch, refreshed'})],
    });
    expect(skipped).toEqual([]);
    expect(apply[0]).toMatchObject({
      id: 'sd-ddia2-ch11',
      version: 3,
      basedOnVersion: 2,
      track: 'system-design',
      order: 20,
      source: 'ai',
      title: 'Batch, refreshed',
    });
  });

  it('never replaces a done or settled lesson', () => {
    const {apply, skipped} = planImport({
      ...base,
      parsed: [p({replaces: 'sd-done'})],
    });
    expect(apply).toEqual([]);
    expect(skipped[0]).toContain('done or settled');
  });

  it('adds new lessons with a unique ai- id after existing AI lessons', () => {
    const {apply} = planImport({
      ...base,
      parsed: [
        p({id: 'ai-file-transfer-integrity', title: 'File transfer integrity'}),
        p({id: 'no-prefix', title: 'Checksums'}),
      ],
    });
    expect(apply.map(l => l.id)).toEqual([
      'ai-file-transfer-integrity-2',
      'ai-checksums',
    ]);
    expect(apply.map(l => l.order)).toEqual([901, 902]);
    expect(apply[0].module).toBe('From your AI sessions');
  });

  it('skips unknown tracks and unknown replace ids', () => {
    const {apply, skipped} = planImport({
      ...base,
      parsed: [p({track: 'cooking'}), p({replaces: 'nope'})],
    });
    expect(apply).toEqual([]);
    expect(skipped).toHaveLength(2);
  });
});
