import catalogJson from '../../content/dist/catalog.json';
import {
  canRevert,
  groupModules,
  haveVersions,
  mergeLessons,
  normalizeBundled,
  parseSyncedLesson,
  protectedIdsFrom,
  selectApplicable,
  type Lesson,
  type Problem,
  type Track,
  type TrackId,
} from './contentModel';
import {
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
  Difficulty,
  Lesson,
  LessonSource,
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
};

export const tracks = catalog.tracks;
export const problems = catalog.problems;

const bundled = catalog.lessons.map(normalizeBundled);
const bundledById = new Map(bundled.map(l => [l.id, l]));
const trackOrder = tracks.map(t => t.id);
const problemBySlug = new Map(problems.map(p => [p.slug, p]));

let merged: Lesson[] = mergeLessons(bundled, [], trackOrder);
let lessonById = new Map(merged.map(l => [l.id, l]));
let revision = 0;

function setOverlay(overlay: Lesson[]) {
  merged = mergeLessons(bundled, overlay, trackOrder);
  lessonById = new Map(merged.map(l => [l.id, l]));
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

/** Lessons of a track grouped by module, keeping lesson order. */
export const modulesForTrack = (track: TrackId) => groupModules(merged, track);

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
