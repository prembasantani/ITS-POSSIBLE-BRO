import type {Lesson} from '../src/contentModel';
import {DEFAULT_PROFILE} from '../src/plan';
import {
  buildCheckpointPrompt,
  buildCoursePrompt,
  buildProblemPrompt,
  buildSectionPrompt,
  LESSON_END,
  LESSON_START,
  NOTE_END,
  NOTE_START,
  FOCUS_END,
  FOCUS_START,
  focusToPlan,
  parsePasted,
  planImport,
  resolveNote,
  SD_COURSE_SECTIONS,
  stripUnverifiedLinks,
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
  minutes: 1,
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
      'ai-local-file-transfer-integrity',
      'ai-local-checksums',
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

describe('review fixes', () => {
  const lessons = new Map<string, Lesson>([
    [
      'sd-ddia2-ch11',
      lesson('sd-ddia2-ch11', {
        body: '## Key ideas\nx\n## Running batch jobs in practice\ny',
      }),
    ],
    ['sd-done', lesson('sd-done')],
  ]);

  it('an empty Section line does not swallow the next line (whole-lesson note)', () => {
    const {notes} = parsePasted(
      `${NOTE_START}\nLesson: sd-ddia2-ch11\nSection: \nI knew: TTL\nGaps: completion markers\n${NOTE_END}`,
    );
    expect(notes[0]).toEqual({
      lessonId: 'sd-ddia2-ch11',
      section: '',
      body: 'I knew: TTL\nGaps: completion markers',
    });
  });

  it('keeps lesson bodies verbatim: code fences and ** survive', () => {
    const body = `## Worked example\n\n\`\`\`ts\nconst x = 2 ** 10;\n\`\`\`\n\n**Bold** point. ${'more '.repeat(
      80,
    )}`;
    const text = `\`\`\`\n${LESSON_START}\n**id:** ai-a\ntrack: Backend\ntitle: Rate limiting (token bucket)\n---\n${body}\n${LESSON_END}\n\`\`\``;
    const [l] = parsePasted(text).lessons;
    expect(l.body).toContain('```ts\nconst x = 2 ** 10;\n```');
    expect(l.body).toContain('**Bold** point.');
    expect(l.title).toBe('Rate limiting (token bucket)');
    expect(l.track).toBe('backend');
  });

  it('treats placeholder replaces values and backticked ids as empty or clean', () => {
    const block = (replaces: string) =>
      `${LESSON_START}\nreplaces: ${replaces}\ntrack: dsa\ntitle: T\n---\n${BODY}\n${LESSON_END}`;
    expect(parsePasted(block('none')).lessons[0].replaces).toBe('');
    expect(parsePasted(block('N/A')).lessons[0].replaces).toBe('');
    expect(parsePasted(block('`sd-ddia2-ch11`')).lessons[0].replaces).toBe(
      'sd-ddia2-ch11',
    );
  });

  it('matches replaces case-insensitively but still protects done lessons', () => {
    const base = {
      existing: lessons,
      protectedIds: new Set(['sd-done']),
      tracks: ['dsa', 'system-design'],
      now: 1,
    };
    const p = (replaces: string) => ({
      id: '',
      replaces,
      track: 'dsa',
      module: '',
      title: 'T',
      summary: '',
      body: BODY,
    });
    expect(
      planImport({...base, parsed: [p('SD-DDIA2-CH11')]}).apply[0].id,
    ).toBe('sd-ddia2-ch11');
    expect(planImport({...base, parsed: [p('SD-DONE')]}).apply).toEqual([]);
  });

  it('flags the prompt pasted back instead of the AI reply', () => {
    const prompt = buildSectionPrompt({
      lesson: lesson('sd-ddia2-ch11'),
      section: 'Key ideas',
      sectionText: 'x',
      profile: DEFAULT_PROFILE,
      notes: [],
    });
    const r = parsePasted(prompt);
    expect(r.notes).toEqual([]);
    expect(r.templateOnly).toBe(true);
  });

  it('a block missing its end marker does not swallow the next block', () => {
    const text = `${NOTE_START}\nLesson: sd-ddia2-ch11\nSection: Key ideas\nGaps: a\n${NOTE_START}\nLesson: sd-ddia2-ch11\nSection: Key ideas\nGaps: b\n${NOTE_END}`;
    expect(parsePasted(text).notes.map(n => n.body)).toEqual([
      'Gaps: a',
      'Gaps: b',
    ]);
  });

  it('resolveNote: in a section sheet, notes for that lesson stay in that section', () => {
    const cur = {lessonId: 'sd-ddia2-ch11', section: 'Key ideas'};
    expect(
      resolveNote(
        {lessonId: 'sd-ddia2-ch11', section: 'KEY IDEAS!', body: 'x'},
        lessons,
        cur,
      ),
    ).toEqual(cur);
    expect(
      resolveNote({lessonId: 'made-up', section: 'x', body: 'x'}, lessons, cur),
    ).toEqual(cur);
  });

  it('resolveNote elsewhere: loose heading match, whole lesson, unknown lesson', () => {
    expect(
      resolveNote(
        {
          lessonId: 'SD-DDIA2-CH11',
          section: 'running batch jobs in practice',
          body: 'x',
        },
        lessons,
      ),
    ).toEqual({
      lessonId: 'sd-ddia2-ch11',
      section: 'Running batch jobs in practice',
    });
    expect(
      resolveNote(
        {lessonId: 'sd-ddia2-ch11', section: '(whole lesson)', body: 'x'},
        lessons,
      ),
    ).toEqual({lessonId: 'sd-ddia2-ch11', section: ''});
    expect(
      resolveNote({lessonId: 'nope', section: '', body: 'x'}, lessons),
    ).toBeNull();
  });

  it('parses a FOCUS block into a study plan with lesson links', () => {
    const text = `${FOCUS_START}\nWhere I stand: Solid on APIs, weak on batch failure handling.\nGaps:\n- Partial file detection - you guessed\n- Backfills\nFocus next:\n1. sd-ddia2-ch11 for idempotent outputs\n2. Practise SFTP failure scenarios\n${FOCUS_END}`;
    const {focus} = parsePasted(text);
    expect(focus).toEqual({
      summary: 'Solid on APIs, weak on batch failure handling.',
      gaps: ['Partial file detection - you guessed', 'Backfills'],
      next: [
        'sd-ddia2-ch11 for idempotent outputs',
        'Practise SFTP failure scenarios',
      ],
    });
    const plan = focusToPlan(focus!, lessons, null, 7);
    expect(plan.gaps[0]).toEqual({
      area: 'Partial file detection',
      why: 'you guessed',
      priority: 'high',
    });
    expect(plan.nextSteps).toEqual([
      {lessonId: 'sd-ddia2-ch11', why: 'sd-ddia2-ch11 for idempotent outputs'},
      {lessonId: '', why: 'Practise SFTP failure scenarios'},
    ]);
  });
});

describe('re-review fixes', () => {
  const lessons = new Map<string, Lesson>([
    ['bk-cache', lesson('bk-cache')],
    ['bk-cache-redis', lesson('bk-cache-redis')],
  ]);

  it('pasting the course prompt back never yields a focus plan', () => {
    const prompt = buildCoursePrompt({
      profile: DEFAULT_PROFILE,
      progressSummary: '',
      catalogIndex: [],
      notes: [],
      tracks: ['dsa'],
    });
    const r = parsePasted(prompt);
    expect(r.focus).toBeNull();
    expect(r.templateOnly).toBe(true);
    expect(r.lessons).toEqual([]);
  });

  it('course index includes lesson summaries', () => {
    const p = buildCoursePrompt({
      profile: DEFAULT_PROFILE,
      progressSummary: '',
      catalogIndex: [
        {
          id: 'a',
          track: 'dsa',
          module: 'M',
          title: 'A',
          summary: 'Grow and shrink a window.',
          protected: false,
        },
      ],
      notes: [],
      tracks: ['dsa'],
    });
    expect(p).toContain('a | dsa | M | A | Grow and shrink a window.');
  });

  it('a body that ends with a code block keeps its closing fence; a wrapping fence is dropped', () => {
    const body = `## Worked example\n${'text '.repeat(
      80,
    )}\n\`\`\`ts\nconst a = 1;\n\`\`\``;
    const plain = `${LESSON_START}\ntrack: dsa\ntitle: T\n---\n${body}\n${LESSON_END}`;
    expect(
      parsePasted(plain).lessons[0].body.endsWith('const a = 1;\n```'),
    ).toBe(true);
    const wrapped = `\`\`\`\n${LESSON_START}\ntrack: dsa\ntitle: T\n---\n${'text '.repeat(
      80,
    )}\n\`\`\`\n${LESSON_END}`;
    expect(parsePasted(wrapped).lessons[0].body.includes('```')).toBe(false);
  });

  it('links next steps to the longest exact lesson id, not a prefix', () => {
    const plan = focusToPlan(
      {
        summary: 's',
        gaps: [],
        next: ['bk-cache-redis: because', 'Revise bk-cache basics'],
      },
      lessons,
      null,
    );
    expect(plan.nextSteps.map(s => s.lessonId)).toEqual([
      'bk-cache-redis',
      'bk-cache',
    ]);
  });

  it('keeps leading digits in numbered items and reads inline gap lists', () => {
    const text = `${FOCUS_START}\nWhere I stand:\nGaps: caching, queues\nFocus next:\n1. 2PC basics\n${FOCUS_END}`;
    const {focus} = parsePasted(text);
    expect(focus).toEqual({
      summary: '',
      gaps: ['caching', 'queues'],
      next: ['2PC basics'],
    });
  });

  it('treats an echoed <placeholder> in replaces as empty (imports as a new lesson)', () => {
    const text = `${LESSON_START}\nreplaces: <existing lesson id, or leave empty for a new lesson>\ntrack: dsa\ntitle: T\n---\n${BODY}\n${LESSON_END}`;
    expect(parsePasted(text).lessons[0].replaces).toBe('');
  });

  it('problem prompt includes earlier notes', () => {
    const p = buildProblemPrompt({
      lesson: lesson('dsa-two-pointers'),
      problemTitle: '3Sum',
      problemSlug: '3sum',
      profile: DEFAULT_PROFILE,
      notes: [
        {
          id: 'n',
          lessonId: 'dsa-two-pointers',
          section: 'Problem: 3Sum',
          body: 'Gaps: duplicate skipping',
          createdAt: 0,
        },
      ],
    });
    expect(p).toContain('Gaps: duplicate skipping');
  });
});

describe('System Design course paths', () => {
  const courseArgs = (tracks: ('dsa' | 'system-design')[]) => ({
    profile: DEFAULT_PROFILE,
    progressSummary: '-',
    catalogIndex: [],
    notes: [],
    tracks,
  });

  it('checkpoint prompt quizzes one at a time, hides the key and ends with the note block', () => {
    const p = buildCheckpointPrompt({
      lesson: lesson('sd-cp-m04', {title: 'Checkpoint: Caching'}),
      questions: '### Q1\nWhat is a cache stampede?',
      answers: '### Q1\nMany misses on one hot key at once.',
      profile: DEFAULT_PROFILE,
      notes: [],
    });
    expect(p).toContain('What is a cache stampede?');
    expect(p).toContain('Many misses on one hot key at once.');
    expect(p).toContain('Keep the answer key hidden from me');
    expect(p).toContain('one at a time');
    expect(p).toContain('strong / ok / weak');
    expect(p).toContain('what a strong answer adds');
    expect(p).toContain(
      `${NOTE_START}\nLesson: sd-cp-m04\nSection: Checkpoint\n`,
    );
    expect(p).toContain(NOTE_END);
  });

  it('course prompt lists the 13 course headings and the no-URL rule only with system-design', () => {
    const p = buildCoursePrompt(courseArgs(['dsa', 'system-design']));
    expect(SD_COURSE_SECTIONS).toHaveLength(13);
    let at = -1;
    for (const h of SD_COURSE_SECTIONS) {
      const i = p.indexOf(`## ${h}\n`);
      expect(i).toBeGreaterThan(at);
      at = i;
    }
    expect(p).toContain('at most 2 lessons');
    expect(p).toContain('1,200-2,500 words');
    expect(p).toContain('NO URLs anywhere');
    const dsaOnly = buildCoursePrompt(courseArgs(['dsa']));
    expect(dsaOnly).not.toContain("## What you'll learn");
    expect(dsaOnly).toContain('800-1800 words');
  });

  it('planImport strips links except those the replaced lesson had', () => {
    const kept = 'https://redis.io/docs/latest/';
    const existing = new Map<string, Lesson>([
      ['sd-x', lesson('sd-x', {body: `## A\nSee [Redis](${kept}).`})],
    ]);
    const body = `${BODY}\n[Redis](${kept}) [Fake](https://fake.dev/p) https://bare.dev/x.`;
    const {apply} = planImport({
      parsed: [
        {
          id: '',
          replaces: 'sd-x',
          track: '',
          module: '',
          title: 'X',
          summary: '',
          body,
        },
        {
          id: '',
          replaces: '',
          track: 'system-design',
          module: '',
          title: 'New',
          summary: '',
          body,
        },
      ],
      existing,
      protectedIds: new Set(),
      tracks: ['system-design'],
      now: 1,
    });
    expect(apply[0].body).toContain(`[Redis](${kept})`);
    expect(apply[0].body).toContain('Fake (unverified link) .');
    expect(apply[0].body).not.toContain('fake.dev');
    expect(apply[0].body).not.toContain('bare.dev');
    expect(apply[1].body).toContain(
      'Redis (unverified link) Fake (unverified link) .',
    );
    expect(apply[1].body).not.toMatch(/https?:/);
    expect(apply[1].minutes).toBeGreaterThan(0);
  });

  it('stripUnverifiedLinks keeps allowed and local URLs, strips the rest', () => {
    const allowed = new Set(['https://a.com/ok']);
    expect(
      stripUnverifiedLinks(
        '[A](https://a.com/ok) [B](https://b.com) <https://c.com> https://d.com/x, curl http://localhost:3000',
        allowed,
      ),
    ).toBe(
      '[A](https://a.com/ok) B (unverified link)  , curl http://localhost:3000',
    );
  });

  const section = (title: string, n: number) =>
    `## ${title}\n${`${title} text. `.repeat(n)}`;

  it('whole-lesson prompt caps at 48,000 chars: outline first, whole sections, then [...]', () => {
    const body = [
      'Intro line.',
      section('One', 2000),
      section('Two', 2000),
      section('Three', 2000),
    ].join('\n');
    expect(body.length).toBeGreaterThan(48000);
    const p = buildSectionPrompt({
      lesson: lesson('sd-c-x'),
      section: null,
      sectionText: body,
      profile: DEFAULT_PROFILE,
      notes: [],
    });
    const material = /"""\n([\s\S]*?)\n"""/.exec(p)![1];
    expect(material.length).toBeLessThanOrEqual(48000);
    expect(
      material.startsWith(
        'Outline of the full lesson:\n- One\n- Two\n- Three\n\nIntro line.\n## One',
      ),
    ).toBe(true);
    expect(material).toContain('## Two\n');
    expect(material).not.toContain('## Three');
    expect(material.endsWith('Two text. \n[...]')).toBe(true);
  });

  it('short whole lessons are sent as is and sections cap at 8,000 chars', () => {
    const short = section('One', 10);
    const whole = buildSectionPrompt({
      lesson: lesson('a'),
      section: null,
      sectionText: short,
      profile: DEFAULT_PROFILE,
      notes: [],
    });
    expect(whole).toContain(short.trim());
    expect(whole).not.toContain('Outline of the full lesson');
    const one = buildSectionPrompt({
      lesson: lesson('a'),
      section: 'One',
      sectionText: 'x'.repeat(9000),
      profile: DEFAULT_PROFILE,
      notes: [],
    });
    expect(one).toContain(`${'x'.repeat(8000)}\n[...]`);
    expect(one).not.toContain('x'.repeat(8001));
  });
});
