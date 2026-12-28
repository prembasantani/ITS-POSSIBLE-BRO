jest.mock('../src/storage/db', () => ({
  listOverlayLessons: () => [],
  getLessonStatuses: () => ({}),
  getSettledIds: () => [],
  upsertOverlayLesson: jest.fn(),
  deleteOverlayLesson: jest.fn(),
}));
jest.mock('../src/storage/events', () => ({emitChange: jest.fn()}));
jest.mock('../src/storage/settings', () => ({
  getRevertedVersions: () => ({}),
  setRevertedVersion: jest.fn(),
}));

import {
  allLessons,
  getLesson,
  getProblem,
  modulesForTrack,
  problems,
  tracks,
} from '../src/content';

describe('bundled catalog', () => {
  it('has the Phase 1 and 1b tracks with lessons', () => {
    expect(tracks.map(t => t.id).sort()).toEqual([
      'backend',
      'career',
      'dsa',
      'system-design',
    ]);
    for (const t of tracks) {
      expect(modulesForTrack(t.id).length).toBeGreaterThan(0);
    }
  });

  it('marks every bundled lesson as reviewed with a version', () => {
    for (const l of allLessons()) {
      expect(l.source).toBe('reviewed');
      expect(l.version).toBeGreaterThanOrEqual(1);
    }
  });

  it('links every problem to an existing lesson and back', () => {
    expect(problems.length).toBeGreaterThanOrEqual(140);
    for (const p of problems) {
      expect(getLesson(p.lessonId)?.problems).toContain(p.slug);
    }
    for (const l of allLessons()) {
      for (const slug of l.problems) {
        expect(getProblem(slug)).toBeDefined();
      }
    }
  });
});
