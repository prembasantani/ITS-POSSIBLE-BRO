/**
 * Pure content logic (no native imports) so it can be unit tested:
 * merging synced AI lessons over the bundled catalog, protection rules,
 * and splitting a lesson body into sections.
 */

export type TrackId = 'career' | 'dsa' | 'system-design' | 'backend';

export interface Track {
  id: TrackId;
  title: string;
  description: string;
}

export type LessonSource = 'reviewed' | 'ai';

export type LessonKind = 'concept' | 'case' | 'ddia' | 'checkpoint';
const LESSON_KINDS: readonly string[] = [
  'concept',
  'case',
  'ddia',
  'checkpoint',
];

export interface Lesson {
  id: string;
  track: TrackId;
  module: string;
  order: number;
  title: string;
  summary: string;
  body: string;
  problems: string[];
  version: number;
  source: LessonSource;
  /** Course lessons only (catalog v2); unset for older tracks and AI lessons. */
  kind?: LessonKind;
  /** Reading time; from the catalog, else estimated from the body. */
  minutes: number;
  /** Lesson ids to read first (written or planned). */
  prereqs?: string[];
  /** Related DDIA chapter lesson ids. */
  ddia?: string[];
  /** Old lesson ids this lesson replaces. */
  supersedes?: string[];
  /** Refreshed lessons: the version the AI rewrite started from. */
  basedOnVersion?: number;
  /** Why the AI wrote or refreshed this lesson. */
  reason?: string;
  createdAt?: number;
}

export type Difficulty = 'Easy' | 'Medium' | 'Hard';

export interface Problem {
  slug: string;
  title: string;
  difficulty: Difficulty;
  lessonId: string;
  /** LeetCode Premium problem (needs a subscription to open). */
  premium?: boolean;
}

export interface PlannedLesson {
  id: string;
  title: string;
  kind: 'concept' | 'checkpoint';
}

/** Module metadata from the catalog (v2+); `planned` lists lessons not written yet. */
export interface CourseModule {
  id: string;
  track: string;
  /** 1-based position in the track. */
  order: number;
  title: string;
  description: string;
  objectives: string[];
  planned: PlannedLesson[];
}

export interface ModuleGroup {
  title: string;
  /** Present when the catalog has metadata for this module. */
  module?: CourseModule;
  data: Lesson[];
  /** Planned lessons not written yet ("Coming next"). */
  planned: PlannedLesson[];
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const strList = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter(isStr) : undefined;

const FENCE = /^\s*(```|~~~)/;

/** Reading time in minutes: prose words (outside code fences) / 200, rounded up. */
export function readingMinutes(body: string): number {
  let words = 0;
  let inFence = false;
  for (const line of body.split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      const t = line.trim();
      if (t) {
        words += t.split(/\s+/).length;
      }
    }
  }
  return Math.ceil(words / 200);
}

/** "95" -> "1h 35m", "40" -> "40m". */
export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = Math.round(total % 60);
  if (!h) {
    return `${m}m`;
  }
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Fills the defaults for lessons from the bundled catalog (front matter `version` defaults to 1).
 * Works for catalog v1 (no kind/minutes/prereqs) and v2.
 */
export function normalizeBundled(l: Partial<Lesson> & {id: string}): Lesson {
  const body = isStr(l.body) ? l.body : '';
  return {
    ...(l as Lesson),
    body,
    problems: l.problems ?? [],
    version: typeof l.version === 'number' ? l.version : 1,
    source: l.source === 'ai' ? 'ai' : 'reviewed',
    kind:
      isStr(l.kind) && LESSON_KINDS.includes(l.kind)
        ? (l.kind as LessonKind)
        : undefined,
    minutes:
      isNum(l.minutes) && l.minutes > 0 ? l.minutes : readingMinutes(body),
    prereqs: strList(l.prereqs),
    ddia: strList(l.ddia),
    supersedes: strList(l.supersedes),
  };
}

/**
 * Validates a lesson that came from the server (or from the SQLite overlay).
 * Returns null for anything malformed so one bad row can't break the app.
 */
export function parseSyncedLesson(v: unknown): Lesson | null {
  if (!v || typeof v !== 'object') {
    return null;
  }
  const o = v as Record<string, unknown>;
  if (
    !isStr(o.id) ||
    !o.id ||
    !isStr(o.track) ||
    !isStr(o.module) ||
    !isNum(o.order) ||
    !isStr(o.title) ||
    !isStr(o.body) ||
    !isNum(o.version) ||
    o.version < 1
  ) {
    return null;
  }
  return {
    id: o.id,
    track: o.track as TrackId,
    module: o.module,
    order: o.order,
    title: o.title,
    summary: isStr(o.summary) ? o.summary : '',
    body: o.body,
    problems: Array.isArray(o.problems) ? o.problems.filter(isStr) : [],
    version: o.version,
    source: 'ai',
    // Course metadata (kind, prereqs, ...) is never taken from AI output; see mergeLessons.
    minutes: readingMinutes(o.body),
    basedOnVersion: isNum(o.basedOnVersion) ? o.basedOnVersion : undefined,
    reason: isStr(o.reason) ? o.reason : undefined,
    createdAt: isNum(o.createdAt) ? o.createdAt : undefined,
  };
}

/**
 * Bundled lessons with overlay rows on top: an overlay replaces a bundled lesson
 * with the same id only when its version is newer; overlay ids not in the bundle
 * are new AI lessons. A refreshed lesson keeps its place in the course (track, module,
 * order, kind, prereqs, ddia, supersedes come from the bundled lesson).
 * Sorted by track (in `trackOrder`) then `order`.
 */
export function mergeLessons(
  bundled: Lesson[],
  overlay: Lesson[],
  trackOrder: string[] = [],
): Lesson[] {
  const byId = new Map(bundled.map(l => [l.id, l]));
  for (const o of overlay) {
    const base = byId.get(o.id);
    if (!base) {
      byId.set(o.id, o);
    } else if (o.version > base.version) {
      byId.set(o.id, {
        ...o,
        track: base.track,
        module: base.module,
        order: base.order,
        kind: base.kind,
        prereqs: base.prereqs,
        ddia: base.ddia,
        supersedes: base.supersedes,
      });
    }
  }
  return sortLessons([...byId.values()], trackOrder);
}

export function sortLessons(list: Lesson[], trackOrder: string[] = []) {
  const rank = (t: string) => {
    const i = trackOrder.indexOf(t);
    return i === -1 ? trackOrder.length : i;
  };
  return [...list].sort(
    (a, b) =>
      rank(a.track) - rank(b.track) ||
      a.track.localeCompare(b.track) ||
      a.order - b.order ||
      a.id.localeCompare(b.id),
  );
}

const byOrder = (a: Lesson, b: Lesson) =>
  a.order - b.order || a.id.localeCompare(b.id);

/**
 * Lessons of a track grouped by module. Modules with metadata come first, in their
 * `order`, with lessons sorted by order then id and their planned (unwritten) lessons.
 * Module titles without metadata (e.g. AI lessons) follow in first-seen order.
 */
export function groupModules(
  list: Lesson[],
  track: TrackId,
  modules: CourseModule[] = [],
): ModuleGroup[] {
  const written = new Set(list.map(l => l.id));
  const byTitle = new Map<string, Lesson[]>();
  for (const l of list) {
    if (l.track !== track) {
      continue;
    }
    const g = byTitle.get(l.module) ?? [];
    g.push(l);
    byTitle.set(l.module, g);
  }
  const meta = modules
    .filter(m => m.track === track)
    .sort((a, b) => a.order - b.order);
  const out: ModuleGroup[] = [];
  const seen = new Set<string>();
  for (const m of meta) {
    if (seen.has(m.title)) {
      continue;
    }
    seen.add(m.title);
    const data = [...(byTitle.get(m.title) ?? [])].sort(byOrder);
    const planned = (m.planned ?? []).filter(p => !written.has(p.id));
    if (data.length || planned.length) {
      out.push({title: m.title, module: m, data, planned});
    }
  }
  for (const [title, data] of byTitle) {
    if (!seen.has(title)) {
      out.push({title, data, planned: []});
    }
  }
  return out;
}

/** The lessons of a track in reading order (planned rows excluded). */
export const trackSequence = (groups: ModuleGroup[]): Lesson[] =>
  groups.flatMap(g => g.data);

export function neighbors(
  seq: Lesson[],
  id: string,
): {prev?: Lesson; next?: Lesson} {
  const i = seq.findIndex(l => l.id === id);
  if (i === -1) {
    return {};
  }
  return {prev: seq[i - 1], next: seq[i + 1]};
}

/** Old lesson id -> id of the bundled lesson that supersedes it. */
export function supersedeMap(bundled: Lesson[]): Map<string, string> {
  const ids = new Set(bundled.map(l => l.id));
  const out = new Map<string, string>();
  for (const l of bundled) {
    for (const old of l.supersedes ?? []) {
      if (old !== l.id && ids.has(old) && !out.has(old)) {
        out.set(old, l.id);
      }
    }
  }
  return out;
}

export interface CarryOverPair {
  newId: string;
  oldIds: string[];
}

/** For each lesson that supersedes others: done on any old lesson counts as done on the new one. */
export function carryOverPairs(bundled: Lesson[]): CarryOverPair[] {
  const out: CarryOverPair[] = [];
  for (const l of bundled) {
    const oldIds = [...new Set(l.supersedes ?? [])].filter(o => o !== l.id);
    if (oldIds.length) {
      out.push({newId: l.id, oldIds});
    }
  }
  return out;
}

export interface ModuleStats {
  lessons: number;
  minutes: number;
  done: number;
  coming: number;
}

export function moduleStats(
  group: ModuleGroup,
  statuses: Record<string, string>,
): ModuleStats {
  let minutes = 0;
  let done = 0;
  for (const l of group.data) {
    minutes += l.minutes;
    if (statuses[l.id] === 'done') {
      done++;
    }
  }
  return {
    lessons: group.data.length,
    minutes,
    done,
    coming: group.planned.length,
  };
}

/** A protected lesson is never replaced by sync: it is done, or the user chose to keep it. */
export const isProtected = (status: string | undefined, settled: boolean) =>
  status === 'done' || settled;

/** Ids of lessons sync must not touch. */
export function protectedIdsFrom(
  statuses: Record<string, string>,
  settledIds: Iterable<string>,
): string[] {
  const ids = new Set(settledIds);
  for (const [id, s] of Object.entries(statuses)) {
    if (isProtected(s, false)) {
      ids.add(id);
    }
  }
  return [...ids].sort();
}

/**
 * Synced lessons that should be written to the overlay: not protected and newer
 * than what the phone has. When the same id appears twice, the newest wins.
 */
export function selectApplicable(
  incoming: Lesson[],
  localVersions: Record<string, number>,
  protectedIds: Iterable<string>,
): Lesson[] {
  const blocked = new Set(protectedIds);
  const best = new Map<string, Lesson>();
  for (const l of incoming) {
    if (blocked.has(l.id) || l.version <= (localVersions[l.id] ?? 0)) {
      continue;
    }
    const prev = best.get(l.id);
    if (!prev || l.version > prev.version) {
      best.set(l.id, l);
    }
  }
  return [...best.values()];
}

/**
 * The `have` map sent to the server: current version of every lesson, raised to
 * any version the user reverted, so a reverted refresh is not sent again.
 */
export function haveVersions(
  merged: Lesson[],
  reverted: Record<string, number> = {},
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of merged) {
    out[l.id] = Math.max(l.version, reverted[l.id] ?? 0);
  }
  return out;
}

/** Only refreshed lessons (overlay over a bundled lesson) can go back to the reviewed version. */
export const canRevert = (lesson: Lesson, inBundle: boolean) =>
  inBundle && lesson.source === 'ai';

export interface LessonSection {
  /** Heading text without "## ", or null for the intro before the first heading. */
  heading: string | null;
  content: string;
}

/** Splits markdown at lines starting with "## " (ignoring code fences). */
export function splitSections(body: string): LessonSection[] {
  const out: LessonSection[] = [];
  let current: LessonSection = {heading: null, content: ''};
  const lines: string[] = [];
  let inFence = false;
  const flush = () => {
    current.content = lines.join('\n').trim();
    if (current.heading !== null || current.content) {
      out.push(current);
    }
    lines.length = 0;
  };
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
    }
    if (!inFence && line.startsWith('## ')) {
      flush();
      current = {heading: line.slice(3).trim(), content: ''};
      continue;
    }
    lines.push(line);
  }
  flush();
  return out;
}

/** "Core idea" -> "core-idea"; used in section thread ids. */
export const sectionSlug = (section: string) =>
  section
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
