import catalogJson from '../../content/dist/catalog.json';
import {
  canRevert,
  carryOverPairs,
  groupModules,
  haveVersions,
  mergeLessons,
  neighbors,
  normalizeBundled,
  parseSyncedLesson,
  protectedIdsFrom,
  selectApplicable,
  supersedeMap,
  trackSequence,
  type CourseModule,
  type Lesson,
  type ModuleGroup,
  type PlannedLesson,
  type Problem,
  type Track,
  type TrackId,
} from './contentModel';
import {
  carryOverDone,
  deleteOverlayLesson,
  getLessonStatuses,
  getSettledIds,
  listOverlayLessons,
  upsertOverlayLesson,
} from './storage/db';
import {emitChange} from './storage/events';
import {planImport, type ParsedLesson} from './promptKit';
import {getRevertedVersions, setRevertedVersion} from './storage/settings';

export type {
  CourseModule,
  Difficulty,
  Lesson,
  LessonKind,
  LessonSource,
  ModuleGroup,
  PlannedLesson,
  Problem,
  Track,
  TrackId,
} from './contentModel';

// Reviewed lessons are bundled into the APK, so they are always available offline.
// Lessons from AI sync live in SQLite (content_lessons) and are merged on top.
const catalog = catalogJson as unknown as {
  tracks: Track[];
  lessons: (Partial<Lesson> & {id: string})[];
  problems: Problem[];
  /** Catalog v2+ only. */
  modules?: CourseModule[];
};

export const tracks = catalog.tracks;
export const problems = catalog.problems;
export const modules: CourseModule[] = catalog.modules ?? [];

const bundled = catalog.lessons.map(normalizeBundled);
const bundledById = new Map(bundled.map(l => [l.id, l]));
const trackOrder = tracks.map(t => t.id);
const problemBySlug = new Map(problems.map(p => [p.slug, p]));
const plannedById = new Map<string, PlannedLesson>(
  modules.flatMap(m => (m.planned ?? []).map(p => [p.id, p] as const)),
);
const newIdFor = supersedeMap(bundled);
const oldIdsFor = new Map<string, string[]>();
for (const [oldId, newId] of newIdFor) {
  oldIdsFor.set(newId, [...(oldIdsFor.get(newId) ?? []), oldId]);
}
const carryPairs = carryOverPairs(bundled);

let merged: Lesson[] = mergeLessons(bundled, [], trackOrder);
let lessonById = new Map(merged.map(l => [l.id, l]));
let revision = 0;
// Per-track module groups for the current merged list; cleared on every overlay change.
let groupCache = new Map<string, ModuleGroup[]>();

function setOverlay(overlay: Lesson[]) {
  merged = mergeLessons(bundled, overlay, trackOrder);
  lessonById = new Map(merged.map(l => [l.id, l]));
  groupCache = new Map();
  revision++;
}

/** Reads synced lessons from SQLite. Call once after initDb(), and after overlay writes. */
export function loadContent() {
  const overlay: Lesson[] = [];
  for (const raw of listOverlayLessons()) {
    try {
      const l = parseSyncedLesson(JSON.parse(raw));
      if (l) {
        overlay.push(l);
      }
    } catch {
      // Skip a corrupt row; the next sync rewrites it.
    }
  }
  setOverlay(overlay);
  // "Done" on a replaced lesson counts for its replacement (never overwrites existing rows).
  carryOverDone(carryPairs);
  emitChange();
}

/** Changes whenever the merged lesson list changes; pass to useDbValue to re-render. */
export const contentRevision = () => revision;

export const allLessons = () => merged;
export const getLesson = (id: string) => lessonById.get(id);
export const getBundledLesson = (id: string) => bundledById.get(id);
export const isBundled = (id: string) => bundledById.has(id);
export const getProblem = (slug: string) => problemBySlug.get(slug);
export const lessonsForTrack = (track: TrackId) =>
  merged.filter(l => l.track === track);
export const leetcodeUrl = (slug: string) =>
  `https://leetcode.com/problems/${slug}/`;

/** Lessons of a track grouped by module (catalog module order), with planned lessons. */
export function modulesForTrack(track: TrackId): ModuleGroup[] {
  let groups = groupCache.get(track);
  if (!groups) {
    groups = groupModules(merged, track, modules);
    groupCache.set(track, groups);
  }
  return groups;
}

/** Previous and next lesson in the reading order of the lesson's track. */
export function lessonNeighbors(id: string) {
  const l = lessonById.get(id);
  return l ? neighbors(trackSequence(modulesForTrack(l.track)), id) : {};
}

/** The written lesson that replaces `oldId`, if any. */
export function replacementFor(oldId: string): Lesson | undefined {
  const newId = newIdFor.get(oldId);
  return newId ? lessonById.get(newId) : undefined;
}

/** Old lessons that `newId` replaces. */
export const supersededFor = (newId: string): Lesson[] =>
  (oldIdsFor.get(newId) ?? [])
    .map(id => lessonById.get(id))
    .filter((l): l is Lesson => l !== undefined);

/** Lessons that count for progress: replaced lessons are left out so carried-over "done" isn't counted twice. */
export const countableLessons = (track: TrackId) =>
  merged.filter(l => l.track === track && !replacementFor(l.id));

/** A planned (not yet written) lesson from the module metadata. */
export const getPlannedLesson = (id: string) => plannedById.get(id);

/** Done or settled lesson ids; sync never replaces these. */
export const protectedLessonIds = () =>
  protectedIdsFrom(getLessonStatuses(), getSettledIds());

/** lessonId -> version on the phone, for the sync request. */
export const lessonVersions = () => haveVersions(merged, getRevertedVersions());

/**
 * Stores lessons from AI sync. Skips protected lessons and versions that are not
 * newer than the phone's copy. Returns the number of lessons written.
 */
export function applySyncedLessons(list: unknown[]): number {
  const valid = list
    .map(parseSyncedLesson)
    .filter((l): l is Lesson => l !== null);
  const apply = selectApplicable(valid, lessonVersions(), protectedLessonIds());
  for (const l of apply) {
    upsertOverlayLesson(l);
  }
  if (apply.length) {
    loadContent();
    emitChange();
  }
  return apply.length;
}

/**
 * Applies lessons pasted from an external AI chat. Protection (done or settled) is checked in
 * promptKit.planImport; this stores them like synced lessons.
 */
export function importLessons(parsed: ParsedLesson[]): {
  added: Lesson[];
  skipped: string[];
} {
  const {apply, skipped} = planImport({
    parsed,
    existing: lessonById,
    protectedIds: new Set(protectedLessonIds()),
    tracks: trackOrder,
    now: Date.now(),
  });
  for (const l of apply) {
    upsertOverlayLesson(l);
  }
  if (apply.length) {
    loadContent();
    emitChange();
  }
  return {added: apply, skipped};
}

/** Drops an AI refresh and goes back to the bundled reviewed lesson. */
export function revertLesson(id: string): boolean {
  const current = lessonById.get(id);
  if (!current || !canRevert(current, isBundled(id))) {
    return false;
  }
  setRevertedVersion(id, current.version);
  deleteOverlayLesson(id);
  loadContent();
  emitChange();
  return true;
}
