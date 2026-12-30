import {z} from 'zod';
import type {AIProvider, ChatTurn} from './ai/types';
import type {Catalog, Lesson} from './catalog';
import type {ChatStore, ContentStore, Coordinator, StudyPlan, SyncState} from './store/types';

export const SYNC_LOCK_KEY = 'sync:job';
// 1 analysis call (+1 retry) and up to 5 generation calls, each capped by the provider timeout (150 s).
export const SYNC_LOCK_TTL_SECONDS = 1200;
export const SYNC_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_GENERATIONS = 5;
const ANALYSIS_MAX_TOKENS = 4000;
const GENERATION_MAX_TOKENS = 8000;
// System Design course lessons target 2,500-3,500 words (about 5-7k output tokens). 10000 was asked for,
// but at the ~60-80 tokens/s a large model streams, 10000 tokens needs 125-165 s and can hit the 150 s
// provider timeout (src/ai/anthropic.ts, src/ai/gemini.ts) before the cap. 9000 keeps the worst case
// near 110-150 s while leaving headroom over the target length, so a full lesson is not cut off.
export const GENERATION_MAX_TOKENS_COURSE = 9000;
const MIN_BODY_CHARS = 800;
const AI_ORDER_BASE = 900;

const profileField = z.string().max(2000).default('');
const lessonStatus = z.enum(['not_started', 'in_progress', 'done']);
const problemStatus = z.enum(['todo', 'attempted', 'solved', 'revisit']);

export const syncRequestSchema = z.object({
  profile: z.object({
    experience: profileField,
    strengths: profileField,
    weaknesses: profileField,
    target: profileField,
    timeline: profileField,
    notes: profileField,
  }),
  progress: z.object({
    lessons: z.record(z.string().max(200), lessonStatus),
    problems: z.record(z.string().max(200), problemStatus),
  }),
  protectedIds: z.array(z.string().max(200)).max(2000).default([]),
  have: z.record(z.string().max(200), z.number().int().nonnegative()).default({}),
  generate: z.boolean().default(false),
  // The user's own learning notes per section (what they knew, their gaps), newest last.
  notes: z
    .array(z.object({lessonId: z.string().max(200), section: z.string().max(200), body: z.string().max(2000)}))
    .max(100)
    .default([]),
});
export type SyncInput = z.infer<typeof syncRequestSchema>;

export interface SyncJobView {
  status: SyncState['status'];
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  /** Set when generate was refused because the last job finished recently (cost guard). */
  cooldownUntil?: number;
}

export interface SyncResponse {
  lessons: Lesson[];
  plan: StudyPlan | null;
  job: SyncJobView;
}

export interface SyncDeps {
  catalog: Catalog;
  store: ChatStore;
  contentStore: ContentStore;
  coordinator: Coordinator;
  provider: AIProvider;
  now?: () => Date;
}

/** Handles POST /api/sync. `job` is the background job promise when one was started (tests await it). */
export async function handleSync(input: SyncInput, deps: SyncDeps): Promise<{response: SyncResponse; job?: Promise<void>}> {
  const now = deps.now ?? (() => new Date());
  await deps.store.saveProgress({lessons: input.progress.lessons, problems: input.progress.problems, updatedAt: now()});

  // Cost guard: one generation job per cooldown window, even if the token leaks.
  const before = input.generate ? await deps.contentStore.getSyncState() : undefined;
  const cooldownUntil =
    before && before.status !== 'running' && before.finishedAt ? before.finishedAt + SYNC_COOLDOWN_MS : 0;
  const coolingDown = cooldownUntil > now().getTime();
  const job = input.generate && !coolingDown ? (await startSyncJob(input, deps))?.done : undefined;

  const [state, aiLessons] = await Promise.all([deps.contentStore.getSyncState(), deps.contentStore.listAiLessons()]);
  const protectedIds = new Set(input.protectedIds);
  const lessons = aiLessons
    .filter(l => !protectedIds.has(l.id) && l.version > (input.have[l.id] ?? 0))
    .sort((a, b) => a.track.localeCompare(b.track) || a.order - b.order);
  const view = jobView(state, now());
  return {response: {lessons, plan: state.plan ?? null, job: coolingDown ? {...view, cooldownUntil} : view}, job};
}

/** Takes the job lock and starts the job without waiting for it. Returns undefined if a job is already running. */
async function startSyncJob(input: SyncInput, deps: SyncDeps): Promise<{done: Promise<void>} | undefined> {
  const token = await deps.coordinator.acquire(SYNC_LOCK_KEY, SYNC_LOCK_TTL_SECONDS);
  if (!token) return undefined;
  const release = () =>
    deps.coordinator.release(SYNC_LOCK_KEY, token).catch(err => console.error('sync lock release failed', err));
  try {
    const startedAt = (deps.now ?? (() => new Date()))().getTime();
    await deps.contentStore.setSyncState({status: 'running', startedAt, finishedAt: undefined, error: undefined});
  } catch (err) {
    await release();
    throw err;
  }
  // Wrapped in an object so the async function does not wait for the job.
  return {done: runSyncJob(input, deps).finally(release)};
}

function jobView(state: SyncState, now: Date): SyncJobView {
  const view: SyncJobView = {status: state.status, startedAt: state.startedAt, finishedAt: state.finishedAt, error: state.error};
  // A server restart mid-job leaves "running" in Mongo while the Redis lock expires; don't report it forever.
  if (state.status === 'running' && state.startedAt && now.getTime() - state.startedAt > SYNC_LOCK_TTL_SECONDS * 1000) {
    return {...view, status: 'failed', error: 'the last sync was interrupted, tap AI sync again'};
  }
  return view;
}

/** An error whose message is safe to show in the app. Anything else is logged and reported generically. */
class SyncJobError extends Error {}

/** Runs the analysis and lesson generation and records the outcome in the sync state. Never throws. */
export async function runSyncJob(input: SyncInput, deps: SyncDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  try {
    const plan = await generatePlanAndLessons(input, deps);
    await deps.contentStore.setSyncState({status: 'idle', finishedAt: now().getTime(), error: undefined, plan});
  } catch (err) {
    if (!(err instanceof SyncJobError)) console.error('sync job failed', err);
    const error = err instanceof SyncJobError ? err.message.slice(0, 300) : 'AI provider or server error, see the server logs';
    await deps.contentStore
      .setSyncState({status: 'failed', finishedAt: now().getTime(), error})
      .catch(e => console.error('could not record sync failure', e));
  }
}

// ---------- analysis ----------

const text = (max: number) => z.string().trim().min(1).max(max);
const upTo = <T extends z.ZodTypeAny>(item: T, n: number) =>
  z
    .array(item)
    .default([])
    .transform(a => a.slice(0, n));

const analysisSchema = z.object({
  summary: text(4000),
  achieved: upTo(text(500), 20),
  gaps: upTo(z.object({area: text(200), why: text(1000), priority: z.enum(['high', 'medium', 'low'])}), 15),
  nextSteps: upTo(z.object({lessonId: text(200), why: text(1000)}), 10),
  newLessons: upTo(
    z.object({track: text(100), module: text(200), title: text(200), why: text(1000), outline: z.string().max(4000).default('')}),
    3,
  ),
  refresh: upTo(z.object({lessonId: text(200), why: text(1000), focus: text(1000)}), 2),
});
type Analysis = z.infer<typeof analysisSchema>;

const ANALYSIS_SYSTEM = `You are a career coach and senior interviewer at a top product company (Uber, Amazon, Google, Razorpay).
You coach one person preparing for Senior Backend / SDE-2 interviews using a study app. You get their goal profile, their progress in the app, their own learning notes from practice sessions (learningNotes: what they knew and their gaps, per lesson section), and an index of every lesson in the app.
Judge honestly where they stand against their target and timeline, then plan what to study next.

Reply with ONLY one JSON object, no prose and no code fences, with exactly these keys:
{
  "summary": "3-5 sentences: where they stand against the goal",
  "achieved": ["what is already covered well"],
  "gaps": [{"area": "...", "why": "...", "priority": "high" | "medium" | "low"}],
  "nextSteps": [{"lessonId": "...", "why": "..."}],
  "newLessons": [{"track": "...", "module": "...", "title": "...", "why": "...", "outline": "bullet list of what the lesson must cover"}],
  "refresh": [{"lessonId": "...", "why": "...", "focus": "what the improved version should focus on"}]
}

Rules:
- nextSteps: 5-10 items in the order to study them. lessonId must be an id from the lesson index, or "new:<exact title>" for a lesson you propose in newLessons. Skip lessons already done unless revision is the point.
- newLessons: 0-3. Only for real gaps against the target that no existing lesson covers. track must be one of the tracks in the index. Do not duplicate existing lessons, including earlier AI lessons.
- refresh: 0-2. Never a lesson marked protected. Only lessons that would clearly benefit, for example outdated content or a weak area that needs a different angle.
- Treat gaps in learningNotes as the strongest signal: target them in gaps, nextSteps, newLessons and refresh focus.
- Keep every string short enough to read on a phone.`;

function summarizeProgress(input: SyncInput, catalog: Catalog) {
  const lessons = catalog.allLessons();
  const status = (id: string) => input.progress.lessons[id] ?? 'not_started';
  type Counts = {total: number; done: number; inProgress: number};
  const tracks: Record<string, Counts & {modules: Record<string, Counts>}> = {};
  for (const l of lessons) {
    const t = (tracks[l.track] ??= {total: 0, done: 0, inProgress: 0, modules: {}});
    const m = (t.modules[l.module] ??= {total: 0, done: 0, inProgress: 0});
    for (const c of [t, m]) {
      c.total++;
      if (status(l.id) === 'done') c.done++;
      if (status(l.id) === 'in_progress') c.inProgress++;
    }
  }
  const problemsByStatus = {todo: 0, attempted: 0, solved: 0, revisit: 0};
  const weakProblems: {slug: string; title: string; status: string}[] = [];
  for (const [slug, s] of Object.entries(input.progress.problems)) {
    problemsByStatus[s]++;
    if (s === 'attempted' || s === 'revisit') weakProblems.push({slug, title: catalog.getProblem(slug)?.title ?? slug, status: s});
  }
  const doneLessons = lessons.filter(l => status(l.id) === 'done').map(l => l.title);
  return {tracks, problemsByStatus, problemsNotListedAreTodo: true, weakProblems, doneLessons};
}

function catalogIndex(catalog: Catalog, protectedIds: Set<string>) {
  return catalog
    .allLessons()
    .sort((a, b) => a.track.localeCompare(b.track) || a.order - b.order)
    .map(l => ({
      id: l.id,
      track: l.track,
      module: l.module,
      title: l.title,
      summary: l.summary,
      version: l.version,
      source: l.source,
      protected: protectedIds.has(l.id) || isCurated(catalog.bundledLesson(l.id)),
    }));
}

/** Reviewed lessons with a kind (course, ddia, case) are curated with verified sources. */
function isCurated(l: Lesson | undefined): boolean {
  return l !== undefined && l.source === 'reviewed' && l.kind !== undefined;
}

/** Pulls the outermost {...} out of a reply that may have prose or ``` fences around it. */
export function extractJson(reply: string): unknown {
  const stripped = reply.replace(/```(?:json)?/gi, '');
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object found in the reply');
  return JSON.parse(stripped.slice(start, end + 1));
}

async function analyze(input: SyncInput, deps: SyncDeps, protectedIds: Set<string>): Promise<Analysis> {
  const content = JSON.stringify({
    profile: input.profile,
    progress: summarizeProgress(input, deps.catalog),
    learningNotes: input.notes.slice(-50),
    lessons: catalogIndex(deps.catalog, protectedIds),
  });
  const messages: ChatTurn[] = [{role: 'user', content}];
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await deps.provider.chat({system: ANALYSIS_SYSTEM, messages, maxTokens: ANALYSIS_MAX_TOKENS});
    try {
      return analysisSchema.parse(extractJson(res.text));
    } catch (err) {
      lastError = err instanceof z.ZodError ? err.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') : String((err as Error).message);
      messages.push(
        {role: 'assistant', content: res.text},
        {role: 'user', content: `That reply was not valid: ${lastError.slice(0, 1000)}. Reply again with ONLY the JSON object in the required shape.`},
      );
    }
  }
  throw new SyncJobError(`the AI analysis was not valid JSON twice (${lastError.slice(0, 200)})`);
}

// ---------- lesson generation ----------

const DSA_SECTIONS = ['Why it matters', 'Core idea', 'Worked example', 'Complexity', 'Common mistakes', 'Practice', 'Interview talking points'];
const OTHER_SECTIONS = ['Why it matters', 'Core concepts', 'Worked example', 'Trade-offs', 'Common mistakes', 'Practice', 'Interview talking points'];

interface LessonSpec {
  kind: 'new' | 'refresh';
  lesson: Omit<Lesson, 'body' | 'summary'>;
  why: string;
  /** Outline for a new lesson, focus for a refresh. */
  brief: string;
  current?: Lesson;
}

/** The System Design course format (docs: .claude/tasks/20261229-sd-course-design.md), in order. */
export const SD_COURSE_SECTIONS = [
  "What you'll learn",
  'The problem in plain words',
  'Build it from scratch',
  'Under the hood',
  'In your stack',
  'Hands-on lab',
  'How real companies use it',
  'When it breaks',
  'Trade-offs and decision guide',
  'Interview angle',
  'Check yourself',
  'Resources',
  'Go deeper with AI',
];

function courseGenerationSystem(profile: SyncInput['profile']): string {
  const sections = SD_COURSE_SECTIONS.map(s => `## ${s}`).join('\n');
  return `You write lessons for a phone study app: a ground-up System Design course for one engineer preparing for Senior Backend / SDE-2 interviews at product companies.
The learner: ${JSON.stringify(profile)}

Lesson format (markdown, read on a phone during a train commute), these 13 sections:
${sections}

Rules:
- Use exactly these "## " sections in this order with this exact heading text, and no text before the first one. Use "###" for sub-headings inside a section.
- Length: 2,500-3,500 words of prose. Teach from intuition to internals to the learner's stack: a plain-words analogy, then build the system up from a naive version (what breaks, the next step), then the internals step by step.
- "In your stack": Node.js/TypeScript, MongoDB, Redis, Postgres code and config, small enough for a phone screen.
- "Hands-on lab" contains a "### Phone thought-lab" subsection; an optional "### Laptop lab" gives exact commands.
- "When it breaks": at least 3 "### " failure scenarios, each with a concrete number and a line starting with "**Answer:**".
- "Check yourself": at least 5 numbered questions, then a "### Answers" subsection.
- "Go deeper with AI": 2-3 \`\`\`text fences, each a ready-to-paste study prompt.
- Diagrams go in \`\`\`text fences with lines at most 60 characters wide.
- NO URLs anywhere in the lesson, not even in Resources. In "Resources" list each resource by name and publisher followed by "(search, unverified)", for example: "- Redis docs: Client-side caching (search, unverified)".
- "How real companies use it": you cannot cite sources here, so write each bullet as "Generic pattern: <how a company of that kind solves it>". Do not attribute numbers or designs to a named company.
- Technically precise, senior level, no beginner padding. Connect ideas to real production systems and to interview follow-ups.
- First line of your reply: "SUMMARY: <one sentence shown in lesson lists>". Then the markdown body. No front matter, no title heading, no text after the lesson.`;
}

function generationSystem(spec: LessonSpec, profile: SyncInput['profile']): string {
  if (spec.lesson.track === 'system-design') return courseGenerationSystem(profile);
  const sections = (spec.lesson.track === 'dsa' ? DSA_SECTIONS : OTHER_SECTIONS).map(s => `## ${s}`).join('\n');
  return `You write lessons for a phone study app that prepares one engineer for Senior Backend / SDE-2 interviews at product companies.
The learner: ${JSON.stringify(profile)}

Lesson format (markdown, read on a phone during a train commute):
${sections}

Rules:
- Use exactly these "## " sections in this order. Use "###" for sub-headings inside a section.
- Code examples in TypeScript, small enough for a phone screen.
- Technically precise, senior level, no beginner padding. Connect ideas to real production systems and to interview follow-ups.
- The Practice section has exercises doable on a phone or on LeetCode.
- First line of your reply: "SUMMARY: <one sentence shown in lesson lists>". Then the markdown body. No front matter, no title heading, no text after the lesson.`;
}

function generationPrompt(spec: LessonSpec): string {
  const {lesson} = spec;
  if (spec.kind === 'refresh' && spec.current) {
    return `Rewrite this lesson as an improved version.
Title: ${lesson.title} (track ${lesson.track}, module ${lesson.module})
Why it needs a refresh: ${spec.why}
Focus the new version on: ${spec.brief}

Current lesson body:
<current_lesson>
${spec.current.body}
</current_lesson>`;
  }
  return `Write a new lesson.
Title: ${lesson.title} (track ${lesson.track}, module ${lesson.module})
Why the learner needs it: ${spec.why}
It must cover:
${spec.brief || '(use your judgement)'}`;
}

export function parseLessonReply(reply: string): {summary?: string; body: string} {
  let t = reply.trim();
  const fenced = /^```(?:markdown|md)?[ \t]*\n([\s\S]*?)\n```$/i.exec(t);
  if (fenced) t = fenced[1].trim();
  let summary: string | undefined;
  const first = /^SUMMARY:\s*(.+)\n?/i.exec(t);
  if (first) {
    summary = first[1].trim();
    t = t.slice(first[0].length).trim();
  }
  if (t.startsWith('---')) {
    const end = t.indexOf('\n---', 3);
    if (end > 0) t = t.slice(end + 4).trim();
  }
  return {summary, body: t};
}

// One alternation so allowed markdown links are matched (and kept) before their URL can match as bare.
// URLs may contain one level of balanced parentheses (Wikipedia-style paths).
const URL_CHARS = String.raw`(?:[^\s()<>\[\]]|\([^\s()<>]*\))+`;
const LINK_OR_URL = new RegExp(
  String.raw`(!?)\[([^\]\n]*)\]\((https?://${URL_CHARS})(?:\s+"[^"\n]*")?\)|<(https?://[^\s<>]+)>|(https?://${URL_CHARS})`,
  'gi',
);
const TRAILING_PUNCT = /[.,;:!?'"*_]+$/;
// Local and reserved example hosts are not claims about the world (lab commands like curl http://localhost:3000).
const SAFE_HOST = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|(?:[\w-]+\.)*example\.(?:com|org|net))(?:[:/?#]|$)/i;

/** Every http(s) URL in a markdown body: link targets, <autolinks> and bare URLs. */
export function extractUrls(body: string): Set<string> {
  const urls = new Set<string>();
  for (const m of body.matchAll(LINK_OR_URL)) {
    const url = m[3] ?? m[4] ?? m[5].replace(TRAILING_PUNCT, '');
    urls.add(url);
  }
  return urls;
}

/**
 * Removes links that are not in `allowed`: [text](url) becomes "text (unverified link)", bare and
 * <autolinked> URLs are dropped. Allowed URLs and local example hosts are kept as written.
 */
export function stripUnverifiedLinks(body: string, allowed: Set<string>): string {
  const ok = (url: string) => allowed.has(url) || SAFE_HOST.test(url);
  return body.replace(LINK_OR_URL, (match, _bang, label: string | undefined, mdUrl, autoUrl, bare: string | undefined) => {
    if (mdUrl !== undefined) return ok(mdUrl) ? match : `${label!.trim() || 'link'} (unverified link)`;
    if (autoUrl !== undefined) return ok(autoUrl) ? match : '';
    const url = bare!.replace(TRAILING_PUNCT, '');
    return ok(url) ? match : bare!.slice(url.length);
  });
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'lesson'
  );
}

function planSpecs(analysis: Analysis, catalog: Catalog, protectedIds: Set<string>): LessonSpec[] {
  const lessons = catalog.allLessons();
  const tracks = new Set(lessons.map(l => l.track));
  const takenIds = new Set(lessons.map(l => l.id));
  const aiCountByTrack = new Map<string, number>();
  for (const l of lessons) {
    if (l.id.startsWith('ai-')) aiCountByTrack.set(l.track, (aiCountByTrack.get(l.track) ?? 0) + 1);
  }

  const specs: LessonSpec[] = [];
  for (const n of analysis.newLessons) {
    if (!tracks.has(n.track)) continue;
    const base = `ai-${slugify(n.title)}`;
    let id = base;
    for (let i = 2; takenIds.has(id); i++) id = `${base}-${i}`;
    takenIds.add(id);
    const index = aiCountByTrack.get(n.track) ?? 0;
    aiCountByTrack.set(n.track, index + 1);
    specs.push({
      kind: 'new',
      lesson: {id, track: n.track, module: n.module, order: AI_ORDER_BASE + index, title: n.title, problems: [], version: 1, source: 'ai'},
      why: n.why,
      brief: n.outline,
    });
  }

  const refreshed = new Set<string>();
  for (const r of analysis.refresh) {
    const current = catalog.getLesson(r.lessonId);
    // The AI is told not to, but protection is enforced here: done or settled lessons are never replaced.
    // Curated course, DDIA and case-study lessons (reviewed, with a kind) carry verified sources and are
    // longer than AI output may be, so an AI refresh would downgrade them: never refresh those either.
    if (!current || isCurated(catalog.bundledLesson(r.lessonId)) || protectedIds.has(r.lessonId) || refreshed.has(r.lessonId)) continue;
    refreshed.add(r.lessonId);
    specs.push({
      kind: 'refresh',
      lesson: {
        id: current.id,
        track: current.track,
        module: current.module,
        order: current.order,
        title: current.title,
        problems: current.problems,
        version: current.version + 1,
        source: 'ai',
        basedOnVersion: current.version,
      },
      why: r.why,
      brief: r.focus,
      current,
    });
  }
  return specs.slice(0, MAX_GENERATIONS);
}

async function generateLesson(spec: LessonSpec, input: SyncInput, deps: SyncDeps): Promise<Lesson | string> {
  let res;
  try {
    res = await deps.provider.chat({
      system: generationSystem(spec, input.profile),
      messages: [{role: 'user', content: generationPrompt(spec)}],
      maxTokens: spec.lesson.track === 'system-design' ? GENERATION_MAX_TOKENS_COURSE : GENERATION_MAX_TOKENS,
    });
  } catch (err) {
    console.error(`lesson generation failed for ${spec.lesson.id}`, err);
    return 'the AI call failed';
  }
  if (res.truncated) return 'the reply was cut off';
  const parsed = parseLessonReply(res.text);
  const {summary} = parsed;
  // AI-written links are unchecked and often invented: keep only URLs the reviewed lesson already had.
  const body = stripUnverifiedLinks(parsed.body, extractUrls(deps.catalog.bundledLesson(spec.lesson.id)?.body ?? ''));
  if (body.length < MIN_BODY_CHARS) return 'the reply was too short';
  return {
    ...spec.lesson,
    summary: (summary || spec.current?.summary || spec.why).slice(0, 300),
    body,
    reason: spec.why,
    createdAt: (deps.now ?? (() => new Date()))().getTime(),
  };
}

async function generatePlanAndLessons(input: SyncInput, deps: SyncDeps): Promise<StudyPlan> {
  const protectedIds = new Set(input.protectedIds);
  const analysis = await analyze(input, deps, protectedIds);
  const specs = planSpecs(analysis, deps.catalog, protectedIds);

  const newLessons: StudyPlan['newLessons'] = [];
  const refreshedLessons: StudyPlan['refreshed'] = [];
  const skipped: string[] = [];
  const newIdByTitle = new Map<string, string>();
  // Sequential on purpose: one call at a time keeps cost and provider rate limits predictable.
  for (const spec of specs) {
    const result = await generateLesson(spec, input, deps);
    if (typeof result === 'string') {
      skipped.push(`${spec.lesson.title} (${result})`);
      continue;
    }
    // Save each lesson as soon as it exists so a later failure does not throw away a paid-for lesson.
    await deps.contentStore.saveAiLesson(result);
    deps.catalog.upsertAiLesson(result);
    const entry = {id: result.id, title: result.title, why: spec.why};
    if (spec.kind === 'new') {
      newLessons.push(entry);
      newIdByTitle.set(result.title.trim().toLowerCase(), result.id);
    } else {
      refreshedLessons.push(entry);
    }
  }

  const seen = new Set<string>();
  const nextSteps: StudyPlan['nextSteps'] = [];
  for (const step of analysis.nextSteps) {
    const raw = step.lessonId.trim();
    const byTitle = newIdByTitle.get(raw.replace(/^new:\s*/i, '').toLowerCase());
    const id = deps.catalog.getLesson(raw) ? raw : byTitle;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    nextSteps.push({lessonId: id, why: step.why});
  }

  const note = skipped.length ? ` Not generated this time: ${skipped.join('; ')}.` : '';
  return {
    createdAt: (deps.now ?? (() => new Date()))().getTime(),
    summary: analysis.summary + note,
    achieved: analysis.achieved,
    gaps: analysis.gaps,
    nextSteps,
    newLessons,
    refreshed: refreshedLessons,
  };
}
