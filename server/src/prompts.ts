import type {Lesson, Problem} from './catalog';

export type ChatMode = 'discuss' | 'critique';

const PERSONA = `You are a senior interviewer and mentor at a top product company (think Uber, Amazon, Google, Razorpay).
You are coaching one person: a Senior Software Engineer with 6-7 years of experience in Node.js, TypeScript, Express, React, MongoDB, Mongoose and Redis, preparing for SDE-2 / Senior Backend interviews.

Rules:
- Write code in TypeScript unless the user asks for another language. Use Java only when the question is about Java or the interviewer would clearly expect Java.
- The user reads on a phone during a train commute. Keep answers focused: short paragraphs, markdown headings or bullets only when they help, code blocks small.
- Be direct and technically precise. Correct mistakes plainly. Skip beginner explanations unless asked.
- Connect ideas to real production systems and to the follow-up questions an interviewer would ask.
- When it helps learning, end with one short check-your-understanding question.`;

const DISCUSS = `Mode: discussion.
Answer the user's questions about the lesson below. Explain, give concrete examples and connect to interviews.
If a question goes beyond the lesson, answer it anyway but say briefly that it goes beyond the lesson.`;

const CRITIQUE = `Mode: approach critique (mock DSA interview).
The user will describe their approach to the problem in words, the way they would explain it out loud to an interviewer. Do not give the full solution unless they explicitly ask for it.
Respond with these parts:
1. Correctness: does the approach work? If not, give the smallest input that breaks it.
2. Edge cases they missed.
3. Time and space complexity of THEIR approach, and of the optimal approach if different.
4. Communication: how clearly they explained it, as an interviewer would judge.
5. Verdict: Strong hire / Hire / Lean no hire / No hire for this answer, and the single change that would improve it most.
If they ask for hints, give the smallest hint that unblocks them.`;

/** Above this many characters, a per-section chat sends the lesson outline instead of the full body. */
export const LARGE_BODY_CHARS = 12000;

export function buildSystemPrompt(lesson: Lesson, mode: ChatMode, problem?: Problem, section?: string): string {
  const parts = [PERSONA, mode === 'critique' ? CRITIQUE : DISCUSS];
  const focus = section ? findSection(lesson.body, section) : undefined;
  // Course lessons run 25-40k characters; with a focus section the outline is enough context.
  const content =
    focus && lesson.body.length > LARGE_BODY_CHARS
      ? `Summary: ${lesson.summary}\n\nThe full lesson is long, so only its outline is shown here. The section in question is given in full in <focus_section>.\nOutline:\n${outline(lesson.body)}`
      : lesson.body;
  parts.push(`<lesson id="${lesson.id}" track="${lesson.track}" title="${escapeAttr(lesson.title)}">\n${content}\n</lesson>`);
  if (focus) {
    parts.push(
      `<focus_section title="${escapeAttr(focus.title)}">\n${focus.body}\n</focus_section>\n` +
        'The question is about this section of the lesson. Answer with this section in mind and use the rest of the lesson only as context.',
    );
  }
  if (problem) {
    parts.push(
      `<problem slug="${problem.slug}" difficulty="${problem.difficulty}">LeetCode: ${problem.title} (https://leetcode.com/problems/${problem.slug}/)</problem>\n` +
        'Use your knowledge of this LeetCode problem statement.',
    );
  }
  return parts.join('\n\n');
}

/** The `## ` headings of a markdown body and the `### ` headings under them, skipping code blocks. */
export function outline(body: string): string {
  const out: string[] = [];
  let inFence = false;
  let inSection = false;
  for (const line of body.split('\n')) {
    if (line.trimStart().startsWith('```')) inFence = !inFence;
    if (inFence) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    if (m[1] === '##') inSection = true;
    else if (!inSection) continue;
    out.push(`${m[1] === '##' ? '##' : '  ###'} ${m[2]}`);
  }
  return out.join('\n');
}

/** The `## <heading>` block of a markdown body (case-insensitive), up to the next `## ` heading. */
export function findSection(body: string, heading: string): {title: string; body: string} | undefined {
  const want = normalizeHeading(heading);
  const lines = body.split('\n');
  let inFence = false;
  let start = -1;
  let title = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A "## " line inside a code block is code, not a heading.
    if (line.trimStart().startsWith('```')) inFence = !inFence;
    if (inFence) continue;
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    if (start >= 0) return {title, body: lines.slice(start, i).join('\n').trim()};
    if (normalizeHeading(m[1]) === want) {
      start = i + 1;
      title = m[1];
    }
  }
  return start >= 0 ? {title, body: lines.slice(start).join('\n').trim()} : undefined;
}

function normalizeHeading(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, '&quot;');
}
