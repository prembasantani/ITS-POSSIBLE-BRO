import {
  getLesson,
  getProblem,
  lessons,
  modulesForTrack,
  problems,
  tracks,
} from '../src/content';

describe('bundled catalog', () => {
  it('has both Phase 1 tracks with lessons', () => {
    expect(tracks.map(t => t.id)).toEqual(['dsa', 'system-design']);
    expect(modulesForTrack('dsa').length).toBeGreaterThan(0);
    expect(modulesForTrack('system-design').length).toBeGreaterThan(0);
  });

  it('links every problem to an existing lesson and back', () => {
    expect(problems.length).toBeGreaterThanOrEqual(140);
    for (const p of problems) {
      expect(getLesson(p.lessonId)?.problems).toContain(p.slug);
    }
    for (const l of lessons) {
      for (const slug of l.problems) {
        expect(getProblem(slug)).toBeDefined();
      }
    }
  });
});
