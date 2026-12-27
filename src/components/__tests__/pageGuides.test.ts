import { describe, expect, it } from 'vitest';
import { noticeCorner } from '../../export/diagramPages';
import { occupiedPages } from '../diagram/PageGuides';

const guide = { paper: 'letter', orientation: 'portrait', origin: { x: -40, y: -20 } } as const;
const card = { x: 0, y: 0, width: 244, height: 100 };

describe('wiring print sheets', () => {
  it('skips gaps, deduplicates cards and orders sheets top to bottom, left to right', () => {
    const pages = occupiedPages(guide, [
      { ...card, y: 2100 }, { ...card, x: 1650 }, card, { ...card, x: -300 }, card,
    ]);
    expect(pages.map(({ x, y }) => [x, y])).toEqual([[-856, -20], [-40, -20], [1592, -20], [-40, 2092]]);
  });

  it('includes every sheet with part of a module, but not mere boundary contact', () => {
    expect(occupiedPages(guide, [{ ...card, x: 532, y: 936 }])).toHaveLength(1);
    expect(occupiedPages(guide, [{ ...card, x: 533, y: 937 }])).toHaveLength(4);
    expect(occupiedPages(guide, [{ ...card, x: 776, y: 1036 }])).toEqual([
      { x: 776, y: 1036, width: 816, height: 1056 },
    ]);
  });

  it('respects landscape ARCH D dimensions and never creates an empty sheet', () => {
    const large = { ...guide, paper: 'archD', orientation: 'landscape' } as const;
    expect(occupiedPages(large, [card])).toEqual([{ ...guide.origin, width: 3456, height: 2304 }]);
    expect(occupiedPages(large, [])).toEqual([]);
    expect(occupiedPages({ ...guide, paper: 'none' }, [card])).toEqual([]);
  });

  it('prints the notice in the corner that covers the fewest cards and labels', () => {
    const page = { x: 776, y: 1036, width: 816, height: 1056 };
    const at = (x: number, y: number) => ({ x: page.x + x, y: page.y + y, width: 40, height: 20 });
    const [bottomRight, bottomLeft, topRight] = [at(700, 990), at(60, 990), at(700, 50)];
    expect(noticeCorner(page, [])).toMatchObject({ x: 537, y: 965 });
    expect(noticeCorner(page, [bottomRight])).toMatchObject({ x: 29, y: 965, covered: 0 });
    expect(noticeCorner(page, [bottomRight, bottomLeft])).toMatchObject({ x: 537, y: 29, covered: 0 });
    expect(noticeCorner(page, [bottomRight, bottomLeft, topRight])).toMatchObject({ x: 29, y: 29, covered: 0 });
  });
});
