import {describe, expect, it} from 'vitest';
import type {Lesson} from '../src/catalog';
import {buildSystemPrompt, LARGE_BODY_CHARS, outline} from '../src/prompts';

const filler = (n: number) => 'Words about caching. '.repeat(n);

const lesson = (body: string): Lesson => ({
  id: 'sd-c-redis-caching',
  track: 'system-design',
  module: 'Caching',
  order: 502,
  title: 'Redis Caching',
  summary: 'How to cache with Redis without stampedes.',
  body,
  problems: [],
  version: 1,
  source: 'reviewed',
});

const LARGE = [
  "## What you'll learn",
  filler(300),
  '### Prerequisites',
  'Some.',
  '## When it breaks',
  '### Stampede at 10,000 rps',
  'FOCUS-TEXT: the key expires and every request hits Postgres.',
  '```text',
  '## not a heading',
  '```',
  '## Resources',
  filler(400),
].join('\n');

describe('buildSystemPrompt', () => {
  it('sends the outline and the full focus section for a large lesson', () => {
    expect(LARGE.length).toBeGreaterThan(LARGE_BODY_CHARS);
    const p = buildSystemPrompt(lesson(LARGE), 'discuss', undefined, 'when it breaks');
    const block = /<lesson [^>]*>\n([\s\S]*?)\n<\/lesson>/.exec(p)![1];
    expect(block).toContain('Summary: How to cache with Redis without stampedes.');
    expect(block).toContain("## What you'll learn\n  ### Prerequisites\n## When it breaks\n  ### Stampede at 10,000 rps\n## Resources");
    expect(block).not.toContain('Words about caching');
    expect(block).not.toContain('not a heading');
    expect(p).toContain('<focus_section title="When it breaks">\n### Stampede at 10,000 rps\nFOCUS-TEXT');
    expect(p).toContain('## not a heading\n```\n</focus_section>');
    expect(p.length).toBeLessThan(LARGE.length);
  });

  it('keeps the full body for a large lesson without a matching section', () => {
    expect(buildSystemPrompt(lesson(LARGE), 'discuss')).toContain(LARGE);
    expect(buildSystemPrompt(lesson(LARGE), 'discuss', undefined, 'Nope')).toContain(LARGE);
  });

  it('keeps the full body for a small lesson with a section', () => {
    const small = '## Core idea\nMove the pointer.\n## Complexity\nO(n).';
    const p = buildSystemPrompt(lesson(small), 'discuss', undefined, 'Complexity');
    expect(p).toContain(`<lesson id="sd-c-redis-caching" track="system-design" title="Redis Caching">\n${small}\n</lesson>`);
    expect(p).toContain('<focus_section title="Complexity">\nO(n).\n</focus_section>');
  });

  it('outline ignores ### before the first ## and headings in code', () => {
    expect(outline('### stray\n## A\n```\n## code\n```\n### a1\n#### deep\n## B')).toBe('## A\n  ### a1\n## B');
  });
});
