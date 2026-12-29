/**
 * Copy-paste AI workflow: builds prompts for any external AI (Gemini app, ChatGPT, an IDE agent)
 * and parses what you paste back. Works with no server and no API key.
 * Pure functions only (no native imports) so it is unit-tested.
 */
import type {Lesson, TrackId} from './contentModel';
import type {GoalProfile, StudyPlan} from './plan';

export interface SectionNote {
  id: string;
  lessonId: string;
  section: string; // heading text, or '' for a whole-lesson note
  body: string;
  createdAt: number;
}

export const NOTE_START = '=== LEARNING NOTE ===';
export const NOTE_END = '=== END NOTE ===';
export const LESSON_START = '=== LESSON ===';
export const LESSON_END = '=== END LESSON ===';

const MAX_SECTION_CHARS = 6000;
const MAX_NOTES_IN_PROMPT = 30;

function profileBlock(p: GoalProfile): string {
  return [
    `- Experience: ${p.experience}`,
    p.strengths && `- Strengths: ${p.strengths}`,
    p.weaknesses && `- Weak areas: ${p.weaknesses}`,
    `- Goal: ${p.target}`,
    p.timeline && `- Timeline: ${p.timeline}`,
    p.notes && `- Notes: ${p.notes}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function noteTemplate(lessonId: string, section: string): string {
  return [
    NOTE_START,
    `Lesson: ${lessonId}`,
    `Section: ${section}`,
    'I knew: <what I answered well>',
    'Gaps: <what I missed or got wrong, specific>',
    'Focus next: <2-3 concrete things to study or practise>',
    NOTE_END,
  ].join('\n');
}

function previousNotes(notes: SectionNote[]): string {
  if (!notes.length) {
    return '';
  }
  const lines = notes
    .slice(-5)
    .map(
      n =>
        `- ${new Date(n.createdAt).toISOString().slice(0, 10)}: ${n.body
          .replace(/\s+/g, ' ')
          .slice(0, 600)}`,
    );
  return `\nMy notes from earlier sessions on this (use them to target my gaps, don't repeat what I already know):\n${lines.join(
    '\n',
  )}\n`;
}

/** Prompt for one lesson section (or the whole lesson when `section` is null). */
export function buildSectionPrompt(args: {
  lesson: Lesson;
  section: string | null;
  sectionText: string;
  profile: GoalProfile;
  notes: SectionNote[];
}): string {
  const {lesson, section, profile, notes} = args;
  const where = section
    ? `the section "${section}" of the lesson "${lesson.title}"`
    : `the lesson "${lesson.title}"`;
  const text =
    args.sectionText.length > MAX_SECTION_CHARS
      ? args.sectionText.slice(0, MAX_SECTION_CHARS) + '\n[...]'
      : args.sectionText;
  return `You are my senior backend interview coach and a senior engineer at a top product company.

About me:
${profileBlock(profile)}

I am studying ${where} (${lesson.module}).
Here is the material:
"""
${text.trim()}
"""
${previousNotes(notes)}
Please do this, in order:
1. Explain the core idea in plain words with one real production example. Keep it short.
2. Interview me: ask 5 scenario questions an interviewer for my goal would ask about this, one at a time. Focus on failure modes and edge cases (for example partial or interrupted transfers, retries and timeouts, duplicates, ordering, consistency, scale limits, how you would detect and recover). Wait for my answer each time, then grade it (strong / ok / weak), and tell me what a strong answer adds.
3. When I say "done" (or after question 5), give me ONLY this block, filled in, so I can paste it back into my study app:

${noteTemplate(lesson.id, section ?? '')}

Use TypeScript for any code. Be direct; correct me plainly.`;
}

/** Prompt for a DSA problem: explain your approach and get an interviewer-style critique. */
export function buildProblemPrompt(args: {
  lesson: Lesson;
  problemTitle: string;
  problemSlug: string;
  profile: GoalProfile;
  notes?: SectionNote[];
}): string {
  const {lesson, problemTitle, problemSlug, profile} = args;
  return `You are a senior interviewer running a DSA round for this candidate:
${profileBlock(profile)}

Problem: LeetCode "${problemTitle}" (https://leetcode.com/problems/${problemSlug}/), pattern: ${
    lesson.title
  }.

I will explain my approach in words. Do not give me the solution unless I ask. For my explanation, tell me:
1. Is it correct? If not, the smallest input that breaks it.
2. Edge cases I missed.
3. Time and space complexity of my approach, and of the optimal one if different.
4. How clearly I explained it.
5. Verdict: Strong hire / Hire / Lean no / No, and the one change that would improve it most.
If I ask for a hint, give the smallest hint that unblocks me.

When I say "done", give me ONLY this block, filled in:

${noteTemplate(lesson.id, `Problem: ${problemTitle}`)}
${previousNotes(args.notes ?? [])}`;
}

/** Prompt that asks an external AI to adapt the course to my notes; its reply is pasted back. */
export function buildCoursePrompt(args: {
  profile: GoalProfile;
  progressSummary: string;
  catalogIndex: {
    id: string;
    track: string;
    module: string;
    title: string;
    summary?: string;
    protected: boolean;
  }[];
  notes: SectionNote[];
  tracks: TrackId[];
}): string {
  const notes = args.notes
    .slice(-MAX_NOTES_IN_PROMPT)
    .map(
      n =>
        `- [${n.lessonId}${n.section ? ` / ${n.section}` : ''}] ${n.body
          .replace(/\s+/g, ' ')
          .slice(0, 800)}`,
    )
    .join('\n');
  const index = args.catalogIndex
    .map(
      l =>
        `${l.id} | ${l.track} | ${l.module} | ${l.title}${
          l.summary ? ` | ${l.summary.replace(/\s+/g, ' ').slice(0, 140)}` : ''
        }${l.protected ? ' | PROTECTED' : ''}`,
    )
    .join('\n');
  return `You are a career coach and senior backend interviewer. Adapt my study course to what I know and what I am missing.

About me:
${profileBlock(args.profile)}

My progress:
${args.progressSummary}

My learning notes from practice sessions (most recent last):
${notes || '- (none yet)'}

Current lessons (id | track | module | title | summary). Lessons marked PROTECTED must not be changed:
${index}

Do this:
1. First give me ONLY this block, filled in:

${FOCUS_START}
Where I stand: <2-4 sentences against my goal>
Gaps:
- <gap, most important first>
Focus next:
- <lesson id or topic, and why>
${FOCUS_END}

2. Then write up to 3 lessons that close my biggest gaps: either NEW lessons, or an improved version of an existing NON-protected lesson (set "replaces" to its id). Use this exact format for each, nothing else between blocks:

${LESSON_START}
id: ai-<short-kebab-case-id>   (for a new lesson; ignored when replaces is set)
replaces: <existing lesson id, or leave empty for a new lesson>
track: <one of: ${args.tracks.join(', ')}>
module: <module name>
title: <title>
summary: <one sentence>
---
<lesson body in Markdown, 800-1800 words, sections as "## " headings: Why it matters, Core concepts, Worked example (TypeScript), Trade-offs, Common mistakes, Practice, Interview talking points>
${LESSON_END}

Write practical, interview-focused content for my level. Do not use the PROTECTED lessons' ids in "replaces".`;
}

export interface ParsedNote {
  lessonId: string;
  section: string;
  body: string;
}

export interface ParsedLesson {
  id: string;
  replaces: string;
  track: string;
  module: string;
  title: string;
  summary: string;
  body: string;
}

export interface ParsedFocus {
  summary: string;
  gaps: string[];
  next: string[];
}

export const FOCUS_START = '=== FOCUS ===';
export const FOCUS_END = '=== END FOCUS ===';
const MARKERS = [NOTE_START, LESSON_START, FOCUS_START];

/** Blocks between start/end markers. A block missing its end marker stops at the next start marker. */
function between(text: string, start: string, end: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const a = text.indexOf(start, from);
    if (a < 0) {
      break;
    }
    const bodyFrom = a + start.length;
    const b = text.indexOf(end, bodyFrom);
    const nextStarts = MARKERS.map(m => text.indexOf(m, bodyFrom)).filter(
      i => i >= 0,
    );
    const nextStart = nextStarts.length ? Math.min(...nextStarts) : -1;
    if (b >= 0 && (nextStart < 0 || b < nextStart)) {
      out.push(text.slice(bodyFrom, b));
      from = b + end.length;
    } else if (nextStart >= 0) {
      out.push(text.slice(bodyFrom, nextStart));
      from = nextStart;
    } else {
      out.push(text.slice(bodyFrom));
      break;
    }
  }
  return out;
}

const EMPTY_VALUES = new Set([
  '',
  'none',
  'n/a',
  'na',
  '-',
  'null',
  'empty',
  '(none)',
  'new',
]);

/**
 * Value of a "key: value" line in a block header. Only header lines are cleaned (bold markers,
 * backticks, quotes, template hints in parentheses); lesson bodies are never touched.
 * [ \t]* (not \s*) so an empty value never swallows the next line.
 */
function headerField(head: string, key: string, stripHint: boolean): string {
  const line =
    new RegExp(`^[ \\t*_]*${key}[ \\t*_]*:[ \\t]*(.*)$`, 'im').exec(
      head,
    )?.[1] ?? '';
  let v = line
    .replace(/\*\*|__/g, '')
    .replace(/[`"']/g, '')
    .trim();
  if (stripHint) {
    v = v.replace(/\s*\(.*\)\s*$/, '').trim();
  }
  // The AI sometimes echoes a template placeholder such as "<existing lesson id, ...>".
  return EMPTY_VALUES.has(v.toLowerCase()) || /^<.*>$/.test(v) ? '' : v;
}

/** Placeholder text from the templates: the user pasted the prompt back instead of the AI's reply. */
const isTemplate = (body: string) =>
  /<what I answered well>|<what I missed|<2-3 concrete things/.test(body);

/** Finds LEARNING NOTE, LESSON and FOCUS blocks in text pasted from an AI chat. */
export function parsePasted(raw: string): {
  notes: ParsedNote[];
  lessons: ParsedLesson[];
  focus: ParsedFocus | null;
  templateOnly: boolean;
} {
  const text = raw.replace(/\r\n?/g, '\n');
  const notes: ParsedNote[] = [];
  let templateOnly = false;
  for (const block of between(text, NOTE_START, NOTE_END)) {
    const lessonId = headerField(block, 'Lesson', true);
    const section = headerField(block, 'Section', false);
    const body = block
      .split('\n')
      .filter(l => !/^[ \t*_]*(Lesson|Section)[ \t*_]*:/i.test(l))
      .join('\n')
      .replace(/^\s*```[a-z]*\s*$/gim, '')
      .replace(/\*\*/g, '')
      .trim();
    if (isTemplate(body)) {
      templateOnly = true;
      continue;
    }
    if (body) {
      notes.push({lessonId, section, body});
    }
  }

  const lessons: ParsedLesson[] = [];
  for (const block of between(text, LESSON_START, LESSON_END)) {
    const sep = block.search(/^\s*---\s*$/m);
    if (sep < 0) {
      continue;
    }
    const head = block.slice(0, sep);
    // Keep the body verbatim (code fences, bold); only drop a fence that wraps the whole reply.
    const body = block
      .slice(sep)
      .replace(/^\s*---[ \t]*\n?/, '')
      .replace(/\n```[ \t]*\s*$/, m =>
        // A fence that wraps the whole reply leaves one unmatched closing fence here;
        // a body that simply ends with a code block has balanced fences and is kept.
        (block.slice(sep).match(/^\s*```/gm) ?? []).length % 2 === 1 ? '' : m,
      )
      .trim();
    const lesson = {
      id: headerField(head, 'id', true),
      replaces: headerField(head, 'replaces', true),
      track: headerField(head, 'track', true).toLowerCase(),
      module: headerField(head, 'module', false),
      title: headerField(head, 'title', false),
      summary: headerField(head, 'summary', false),
      body,
    };
    if (lesson.title && lesson.body.length >= 300) {
      lessons.push(lesson);
    }
  }

  let focus: ParsedFocus | null = null;
  const focusBlock = between(text, FOCUS_START, FOCUS_END)[0];
  if (focusBlock) {
    const lines = focusBlock
      .split('\n')
      .map(l => l.replace(/\*\*/g, '').trim());
    const list = (key: string) => {
      const i = lines.findIndex(l => new RegExp(`^${key}\\s*:`, 'i').test(l));
      if (i < 0) {
        return [];
      }
      const out: string[] = [];
      for (const l of lines.slice(i + 1)) {
        if (
          /^[A-Za-z ]+:\s*$/.test(l) ||
          /^(Where I stand|Gaps|Focus next)\s*:/i.test(l)
        ) {
          break;
        }
        const item = l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim();
        if (item) {
          out.push(item);
        }
      }
      return out;
    };
    const stand =
      /^Where I stand[ \t]*:[ \t]*(.*)$/im
        .exec(focusBlock.replace(/\*\*/g, ''))?.[1]
        ?.trim() ?? '';
    const inline = (key: string) =>
      (
        new RegExp(`^${key}[ \\t]*:[ \\t]*(.+)$`, 'im').exec(focusBlock)?.[1] ??
        ''
      )
        .split(/[;,]\s*/)
        .map(x => x.trim())
        .filter(Boolean);
    const gaps = list('Gaps');
    const next = list('Focus next');
    focus = {
      summary: stand,
      gaps: gaps.length ? gaps : inline('Gaps'),
      next: next.length ? next : inline('Focus next'),
    };
    const placeholder = (x: string) => /^<.*>$/.test(x);
    if ([focus.summary, ...focus.gaps, ...focus.next].some(placeholder)) {
      // The course prompt itself was pasted back; never overwrite the plan with its template.
      templateOnly = true;
      focus = null;
    } else if (!focus.summary && !focus.gaps.length && !focus.next.length) {
      focus = null;
    }
  }
  return {notes, lessons, focus, templateOnly};
}

/**
 * Where a pasted note belongs. In a section's sheet, notes for that lesson stay in that section
 * (the AI often rewords the heading). Elsewhere, match the lesson id and heading loosely.
 */
export function resolveNote(
  note: ParsedNote,
  lessons: Map<string, Lesson>,
  current?: {lessonId: string; section: string},
): {lessonId: string; section: string} | null {
  const byLower = new Map([...lessons.keys()].map(k => [k.toLowerCase(), k]));
  const lessonId = lessons.has(note.lessonId)
    ? note.lessonId
    : byLower.get(note.lessonId.toLowerCase());
  if (current && (!lessonId || lessonId === current.lessonId)) {
    return current;
  }
  if (!lessonId) {
    return null;
  }
  const want = note.section
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!want || /^(whole lesson|all|lesson)$/.test(want)) {
    return {lessonId, section: ''};
  }
  if (want.startsWith('problem ')) {
    return {lessonId, section: note.section};
  }
  const headings = (lessons.get(lessonId)!.body.match(/^## (.+)$/gm) ?? []).map(
    h => h.slice(3).trim(),
  );
  const hit = headings.find(
    h =>
      h
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim() === want,
  );
  return {lessonId, section: hit ?? ''};
}

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);

/**
 * Turns pasted lessons into overlay lessons. Replacing a protected (done or settled) lesson,
 * or one that doesn't exist, is refused. New lessons get an `ai-` id that doesn't clash.
 */
export function planImport(args: {
  parsed: ParsedLesson[];
  existing: Map<string, Lesson>;
  protectedIds: Set<string>;
  tracks: string[];
  now: number;
}): {apply: Lesson[]; skipped: string[]} {
  const apply: Lesson[] = [];
  const skipped: string[] = [];
  const taken = new Set(args.existing.keys());
  const nextOrder = (track: string) =>
    Math.max(
      899,
      ...[...args.existing.values(), ...apply]
        .filter(l => l.track === track)
        .map(l => l.order),
    ) + 1;

  for (const p of args.parsed) {
    if (p.replaces) {
      const key = [...args.existing.keys()].find(
        k => k.toLowerCase() === p.replaces.toLowerCase(),
      );
      const base = key ? args.existing.get(key) : undefined;
      if (!base) {
        skipped.push(`${p.title}: no lesson with id "${p.replaces}"`);
        continue;
      }
      if (args.protectedIds.has(base.id)) {
        skipped.push(`${base.title}: done or settled, kept as is`);
        continue;
      }
      apply.push({
        ...base,
        title: p.title || base.title,
        summary: p.summary || base.summary,
        body: p.body,
        version: base.version + 1,
        basedOnVersion: base.version,
        source: 'ai',
        reason: 'Updated from your AI session notes',
        createdAt: args.now,
      });
      continue;
    }
    const track = args.tracks.includes(p.track) ? p.track : '';
    if (!track) {
      skipped.push(`${p.title}: unknown track "${p.track}"`);
      continue;
    }
    // ai-local- keeps pasted lessons apart from server AI lessons (ai-), so neither blocks the other.
    let id = `ai-local-${slugify(p.title).slice(0, 40)}`;
    for (let n = 2; taken.has(id); n++) {
      id = `${id.replace(/-\d+$/, '')}-${n}`;
    }
    taken.add(id);
    apply.push({
      id,
      track: track as TrackId,
      module: p.module || 'From your AI sessions',
      order: nextOrder(track),
      title: p.title,
      summary: p.summary,
      body: p.body,
      problems: [],
      version: 1,
      source: 'ai',
      reason: 'Added from your AI session notes',
      createdAt: args.now,
    });
  }
  return {apply, skipped};
}

/** Turns a pasted FOCUS block into the Plan tab's study plan (works without the server). */
export function focusToPlan(
  focus: ParsedFocus,
  lessons: Map<string, Lesson>,
  previous: StudyPlan | null,
  now = Date.now(),
): StudyPlan {
  const priority = (i: number) =>
    (i === 0 ? 'high' : i < 3 ? 'medium' : 'low') as 'high' | 'medium' | 'low';
  const ids = [...lessons.keys()];
  return {
    createdAt: now,
    summary: focus.summary || previous?.summary || '',
    achieved: previous?.achieved ?? [],
    gaps: focus.gaps.map((g, i) => {
      const [area, ...why] = g.split(/\s[-–:]\s/);
      return {
        area: area.trim(),
        why: why.join(' - ').trim(),
        priority: priority(i),
      };
    }),
    // A step that starts with (or mentions) a lesson id links to that lesson.
    nextSteps: focus.next.map(n => {
      const text = n.toLowerCase();
      const id =
        ids
          .filter(k =>
            new RegExp(
              `(^|[^a-z0-9-])${k
                .toLowerCase()
                .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9-])`,
            ).test(text),
          )
          .sort((a, b) => b.length - a.length)[0] ?? '';
      return {lessonId: id, why: n};
    }),
    newLessons: previous?.newLessons ?? [],
    refreshed: previous?.refreshed ?? [],
  };
}
