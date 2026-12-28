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

/** Fills the defaults for lessons from the bundled catalog (front matter `version` defaults to 1). */
export function normalizeBundled(l: Partial<Lesson> & {id: string}): Lesson {
  return {
    ...(l as Lesson),
    problems: l.problems ?? [],
    version: typeof l.version === 'number' ? l.version : 1,
    source: l.source === 'ai' ? 'ai' : 'reviewed',
  };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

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
    basedOnVersion: isNum(o.basedOnVersion) ? o.basedOnVersion : undefined,
    reason: isStr(o.reason) ? o.reason : undefined,
    createdAt: isNum(o.createdAt) ? o.createdAt : undefined,
  };
}

/**
 * Bundled lessons with overlay rows on top: an overlay replaces a bundled lesson
 * with the same id only when its version is newer; overlay ids not in the bundle
 * are new AI lessons. Sorted by track (in `trackOrder`) then `order`.
 */
export function mergeLessons(
  bundled: Lesson[],
  overlay: Lesson[],
  trackOrder: string[] = [],
): Lesson[] {
  const byId = new Map(bundled.map(l => [l.id, l]));
  for (const o of overlay) {
    const base = byId.get(o.id);
    if (!base || o.version > base.version) {
      byId.set(o.id, o);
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

/** Lessons of a track grouped by module, keeping lesson order. */
export function groupModules(
  list: Lesson[],
  track: TrackId,
): {title: string; data: Lesson[]}[] {
  const groups = new Map<string, Lesson[]>();
  for (const l of list) {
    if (l.track !== track) {
      continue;
    }
    const g = groups.get(l.module) ?? [];
    g.push(l);
    groups.set(l.module, g);
  }
  return [...groups].map(([title, data]) => ({title, data}));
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
