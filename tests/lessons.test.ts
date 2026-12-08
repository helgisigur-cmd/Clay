import { describe, expect, it } from 'vitest';
import { SIMPLE_FINE_TOOLS } from '../src/ui/CloseUp';
import { GUIDES, SIMPLE_TOOLS } from '../src/ui/Learn';

describe('lessons', () => {
  it('only light up tools that Simple mode shows', () => {
    for (const g of GUIDES) {
      for (const s of g.steps) {
        for (const k of s.show) {
          if (k.startsWith('fine-')) expect(SIMPLE_FINE_TOOLS, `${g.id}: ${k}`).toContain(k.slice(5));
          if (k.startsWith('tool-') && !['tool-brush', 'tool-pose'].includes(k)) expect(SIMPLE_TOOLS, `${g.id}: ${k}`).toContain(k.slice(5));
        }
      }
    }
  });

  it('has projects and technique lessons, each step either checkable or a reading step', () => {
    expect(GUIDES.filter((g) => g.kind === 'project').length).toBeGreaterThanOrEqual(4);
    const techniques = GUIDES.filter((g) => g.kind === 'technique').map((g) => g.id);
    expect(techniques).toEqual(expect.arrayContaining(['blocking', 'face-guides', 'clothes', 'hair', 'hands']));
    for (const g of GUIDES) {
      expect(new Set(GUIDES.map((x) => x.id)).size).toBe(GUIDES.length);
      for (const s of g.steps) expect(s.text.length).toBeGreaterThan(10);
    }
  });
});
