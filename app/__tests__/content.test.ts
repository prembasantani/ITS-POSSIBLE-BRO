jest.mock('../src/storage/db', () => ({
  listOverlayLessons: () => [],
  getLessonStatuses: () => ({}),
  getSettledIds: () => [],
  carryOverDone: jest.fn(),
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
  countableLessons,
  getLesson,
  getProblem,
  lessonNeighbors,
  lessonsForTrack,
  loadContent,
  modules,
  modulesForTrack,
  problems,
  replacementFor,
  supersededFor,
  tracks,
} from '../src/content';
import {carryOverDone} from '../src/storage/db';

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

// These hold for catalog v1 (no modules) and v2 (course modules).
describe('course structure', () => {
  it('gives every lesson a reading time', () => {
    for (const l of allLessons()) {
      expect(Number.isInteger(l.minutes)).toBe(true);
      expect(l.minutes).toBeGreaterThanOrEqual(0);
    }
  });

  it('puts every lesson of a track in exactly one module group', () => {
    for (const t of tracks) {
      const ids = modulesForTrack(t.id).flatMap(g => g.data.map(l => l.id));
      expect(ids.sort()).toEqual(
        lessonsForTrack(t.id)
          .map(l => l.id)
          .sort(),
      );
    }
  });

  it('maps every system-design lesson to a module when modules exist', () => {
    const sdModules = modules.filter(m => m.track === 'system-design');
    if (!sdModules.length) {
      return;
    }
    const titles = new Set(sdModules.map(m => m.title));
    for (const l of lessonsForTrack('system-design')) {
      expect(titles).toContain(l.module);
    }
    for (const g of modulesForTrack('system-design')) {
      expect(g.module).toBeDefined();
      for (const p of g.planned) {
        expect(getLesson(p.id)).toBeUndefined();
      }
    }
  });

  it('links neighbours within a track', () => {
    for (const t of tracks) {
      const groups = modulesForTrack(t.id);
      const first = groups[0].data[0];
      const last = groups[groups.length - 1].data.slice(-1)[0];
      expect(lessonNeighbors(first.id).prev).toBeUndefined();
      expect(lessonNeighbors(last.id).next).toBeUndefined();
      const n = lessonNeighbors(first.id).next;
      if (n) {
        expect(lessonNeighbors(n.id).prev?.id).toBe(first.id);
      }
    }
    expect(lessonNeighbors('missing')).toEqual({});
  });

  it('keeps replaced lessons out of progress counts', () => {
    for (const t of tracks) {
      const all = lessonsForTrack(t.id);
      const countable = countableLessons(t.id);
      for (const l of all) {
        const r = replacementFor(l.id);
        expect(countable.includes(l)).toBe(!r);
        if (r) {
          expect(supersededFor(r.id).map(o => o.id)).toContain(l.id);
        }
      }
    }
  });

  it('carries over done state when content loads', () => {
    loadContent();
    expect(carryOverDone).toHaveBeenCalled();
  });
});
