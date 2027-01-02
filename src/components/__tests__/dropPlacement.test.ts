import { describe, expect, it } from 'vitest';
import type { Dimensions, Rect } from '@xyflow/react';
import { focusPhoneAddition, placeDrop, revealDrop } from '../diagram/dropPlacement';

function rect(x: number, y: number, width: number, height: number): Rect {
  return { x, y, width, height };
}

function spacing(candidate: Rect, obstacle: Rect) {
  return {
    horizontal: Math.max(obstacle.x - (candidate.x + candidate.width), candidate.x - (obstacle.x + obstacle.width)),
    vertical: Math.max(obstacle.y - (candidate.y + candidate.height), candidate.y - (obstacle.y + obstacle.height)),
  };
}

function expectClear(candidate: Rect, obstacles: Rect[], gap = 20) {
  for (const obstacle of obstacles) {
    const separated = spacing(candidate, obstacle);
    const overlapsHorizontally = candidate.x < obstacle.x + obstacle.width + gap && candidate.x + candidate.width + gap > obstacle.x;
    const overlapsVertically = candidate.y < obstacle.y + obstacle.height + gap && candidate.y + candidate.height + gap > obstacle.y;
    expect(overlapsHorizontally && overlapsVertically, `expected ${JSON.stringify(candidate)} to clear ${JSON.stringify(obstacle)}; separation ${JSON.stringify(separated)}`).toBe(false);
  }
}

describe('placeDrop', () => {
  it('uses the snapped ideal origin for a clear drop', () => {
    expect(placeDrop({ x: 100, y: 100 }, { width: 100, height: 100 }, [], 10)).toEqual({ x: 50, y: 50 });
  });

  it('handles a measured wide card without collision', () => {
    const size = { width: 244, height: 142 };
    const obstacles = [rect(-100, -100, 244, 142)];
    const placed = placeDrop({ x: 22, y: 21 }, size, obstacles, 10);
    expect(Number.isInteger(placed.x / 10)).toBe(true);
    expect(Number.isInteger(placed.y / 10)).toBe(true);
    expectClear({ ...placed, ...size }, obstacles);
  });

  it('relocates an overlapping drop to the nearest clear position', () => {
    const size = { width: 100, height: 100 };
    const obstacles = [rect(50, 50, 100, 100)];
    const placed = placeDrop({ x: 100, y: 100 }, size, obstacles, 10);
    expect(placed).not.toEqual({ x: 50, y: 50 });
    expectClear({ ...placed, ...size }, obstacles);
    expect((placed.x - 50) ** 2 + (placed.y - 50) ** 2).toBeLessThanOrEqual(130 ** 2);
  });

  it('finds a free position in a dense field without a search limit', () => {
    const size = { width: 80, height: 80 };
    const obstacles: Rect[] = [];
    for (const x of [-400, -280, -160, -40, 80, 200, 320]) {
      for (const y of [-400, -280, -160, -40, 80, 200, 320]) obstacles.push(rect(x, y, 100, 100));
    }
    const placed = placeDrop({ x: 0, y: 0 }, size, obstacles, 10);
    expect(Number.isFinite(placed.x)).toBe(true);
    expect(Number.isFinite(placed.y)).toBe(true);
    expectClear({ ...placed, ...size }, obstacles);
  });

  it('accepts a tight channel with exactly twenty units of clearance', () => {
    const size = { width: 100, height: 100 };
    const obstacles = [rect(-170, 0, 100, 100), rect(70, 0, 100, 100)];
    expect(placeDrop({ x: 0, y: 50 }, size, obstacles, 10)).toEqual({ x: -50, y: 0 });
  });

  it('snaps negative coordinates and remains clear', () => {
    const size: Dimensions = { width: 100, height: 100 };
    const obstacles = [rect(-260, -260, 100, 100)];
    const placed = placeDrop({ x: -205, y: -205 }, size, obstacles, 10);
    expect(Number.isInteger(placed.x / 10)).toBe(true);
    expect(Number.isInteger(placed.y / 10)).toBe(true);
    expectClear({ ...placed, ...size }, obstacles);
  });
});

describe('focusPhoneAddition', () => {
  it('centers the configured module without changing a usable zoom', () => {
    const card = rect(-450, 700, 244, 142);
    const pane = { width: 320, height: 300 };
    const view = focusPhoneAddition(card, pane, { x: 110, y: -65, zoom: 0.9 });
    expect(view.zoom).toBe(0.9);
    expect(view.x + (card.x + card.width / 2) * view.zoom).toBeCloseTo(pane.width / 2);
    expect(view.y + (card.y + card.height / 2) * view.zoom).toBeCloseTo(pane.height / 2);
  });

  it('leaves a draggable header visible for a controller with more sockets than fit on a phone', () => {
    const card = rect(700, -100, 2624, 159);
    const pane = { width: 320, height: 300 };
    const view = focusPhoneAddition(card, pane, { x: 0, y: 0, zoom: 1 });
    const left = view.x + card.x * view.zoom;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + 244 * view.zoom).toBeLessThanOrEqual(pane.width);
    expect(card.height * view.zoom).toBeGreaterThanOrEqual(44);
  });
});

describe('revealDrop', () => {
  it('pans an off-screen edge card into view without zooming in', () => {
    const view = revealDrop(rect(1000, 100, 100, 100), { width: 500, height: 500 }, { x: 0, y: 0, zoom: 0.5 });
    expect(view.zoom).toBe(0.5);
    const left = 1000 * view.zoom + view.x;
    const right = left + 100 * view.zoom;
    expect(left).toBeGreaterThanOrEqual(16);
    expect(right).toBeLessThanOrEqual(484);
  });

  it('zooms out only when required to fit the card', () => {
    const view = revealDrop(rect(0, 0, 800, 100), { width: 500, height: 500 }, { x: 0, y: 0, zoom: 1 });
    expect(view.zoom).toBeCloseTo((500 - 32) / 800);
    const generous = revealDrop(rect(0, 0, 100, 100), { width: 500, height: 500 }, { x: 0, y: 0, zoom: 0.5 });
    expect(generous.zoom).toBe(0.5);
  });

  it('centers an oversize card at minimum zoom', () => {
    const view = revealDrop(rect(-100, -100, 10000, 10000), { width: 500, height: 500 }, { x: -40, y: 30, zoom: 1 });
    expect(view.zoom).toBe(0.05);
    expect(view.x + (-100 + 5000) * view.zoom).toBeCloseTo(250);
    expect(view.y + (-100 + 5000) * view.zoom).toBeCloseTo(250);
  });

  it('handles negative coordinates and negative viewport offsets', () => {
    const view = revealDrop(rect(-1000, -800, 100, 100), { width: 500, height: 500 }, { x: -200, y: -100, zoom: 0.75 });
    expect(view.zoom).toBe(0.75);
    const left = -1000 * view.zoom + view.x;
    const top = -800 * view.zoom + view.y;
    expect(left).toBeGreaterThanOrEqual(16);
    expect(top).toBeGreaterThanOrEqual(16);
  });
});
