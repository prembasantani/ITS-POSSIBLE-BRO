import {postSync} from './api';
import {
  applySyncedLessons,
  lessonVersions,
  protectedLessonIds,
} from './content';
import {normalizeJob, normalizePlan, type SyncJob} from './plan';
import {
  getLessonStatuses,
  getProblemStatuses,
  listAllNotes,
} from './storage/db';
import {emitChange} from './storage/events';
import {
  getProfile,
  savePlan,
  saveSyncJob,
  setLastSyncedAt,
} from './storage/settings';

/**
 * AI sync (docs/SPEC.md 8.3). `generate: true` asks the server to start a new
 * analysis job; `false` only polls job status and pulls finished lessons and plan.
 * Throws ApiError on network or server errors.
 */
export async function syncContent(
  generate: boolean,
): Promise<{applied: number; job: SyncJob}> {
  const res = await postSync({
    profile: getProfile(),
    progress: {lessons: getLessonStatuses(), problems: getProblemStatuses()},
    protectedIds: protectedLessonIds(),
    have: lessonVersions(),
    generate,
    notes: listAllNotes(50).map(n => ({
      lessonId: n.lessonId,
      section: n.section.slice(0, 200),
      body: n.body.slice(0, 2000),
    })),
  });
  const applied = applySyncedLessons(
    Array.isArray(res.lessons) ? res.lessons : [],
  );
  const plan = normalizePlan(res.plan);
  if (plan) {
    savePlan(plan);
  }
  const job = normalizeJob(res.job);
  saveSyncJob(job);
  setLastSyncedAt(Date.now());
  emitChange();
  return {applied, job};
}
