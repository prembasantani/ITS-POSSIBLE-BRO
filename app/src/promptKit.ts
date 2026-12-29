/**
 * Copy-paste AI workflow: builds prompts for any external AI (Gemini app, ChatGPT, an IDE agent)
 * and parses what you paste back. Works with no server and no API key.
 * Pure functions only (no native imports) so it is unit-tested.
 */
import type {Lesson, TrackId} from './contentModel';
import type {GoalProfile} from './plan';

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

${noteTemplate(lesson.id, `Problem: ${problemTitle}`)}`;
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
          l.protected ? ' | PROTECTED' : ''
        }`,
    )
    .join('\n');
  return `You are a career coach and senior backend interviewer. Adapt my study course to what I know and what I am missing.

About me:
${profileBlock(args.profile)}

My progress:
${args.progressSummary}

My learning notes from practice sessions (most recent last):
${notes || '- (none yet)'}

Current lessons (id | track | module | title). Lessons marked PROTECTED must not be changed:
${index}

Do this:
1. In a few sentences, tell me where I stand against my goal and what to focus on next (ordered).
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

const between = (text: string, start: string, end: string): string[] => {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const a = text.indexOf(start, from);
    if (a < 0) {
      break;
    }
    const b = text.indexOf(end, a + start.length);
    if (b < 0) {
      break;
    }
    out.push(text.slice(a + start.length, b));
    from = b + end.length;
  }
  return out;
};

// AI chat apps often wrap the block in a code fence or bold markers; tolerate both.
const clean = (s: string) =>
  s
    .replace(/\r\n/g, '\n')
    .replace(/^```[a-z]*\n?/gim, '')
    .replace(/\*\*/g, '');

/** Finds LEARNING NOTE and LESSON blocks in text pasted from an AI chat. */
export function parsePasted(raw: string): {
  notes: ParsedNote[];
  lessons: ParsedLesson[];
} {
  const text = clean(raw);
  const notes: ParsedNote[] = [];
  for (const block of between(text, NOTE_START, NOTE_END)) {
    const lessonId = /^\s*Lesson:\s*(.+)$/im.exec(block)?.[1]?.trim() ?? '';
    const section = /^\s*Section:\s*(.*)$/im.exec(block)?.[1]?.trim() ?? '';
    const body = block
      .split('\n')
      .filter(l => !/^\s*(Lesson|Section):/i.test(l))
      .join('\n')
      .trim();
    if (lessonId && body) {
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
    const body = block
      .slice(sep)
      .replace(/^\s*---\s*\n?/, '')
      .trim();
    const field = (k: string) =>
      new RegExp(`^\\s*${k}:[ \\t]*(.*)$`, 'im')
        .exec(head)?.[1]
        ?.replace(/\s*\(.*\)\s*$/, '')
        .trim() ?? '';
    const lesson = {
      id: field('id'),
      replaces: field('replaces'),
      track: field('track'),
      module: field('module'),
      title: field('title'),
      summary: field('summary'),
      body,
    };
    if (lesson.title && lesson.body.length >= 300) {
      lessons.push(lesson);
    }
  }
  return {notes, lessons};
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
      const base = args.existing.get(p.replaces);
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
    let id = p.id.startsWith('ai-') ? slugify(p.id) : `ai-${slugify(p.title)}`;
    if (!id.startsWith('ai-')) {
      id = `ai-${id}`;
    }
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
