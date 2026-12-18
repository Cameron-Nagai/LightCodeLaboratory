import { describe, expect, it, vi } from 'vitest';
import { trackToolbarDrag } from '../diagram/toolbarDrag';

class FakeTarget {
  listeners: { type: string; listener: EventListener; capture?: boolean }[] = [];

  addEventListener(type: string, listener: EventListener, capture?: boolean) {
    this.listeners.push({ type, listener, capture });
  }

  removeEventListener(type: string, listener: EventListener, capture?: boolean) {
    this.listeners = this.listeners.filter((candidate) => !(candidate.type === type && candidate.listener === listener && candidate.capture === capture));
  }

  emit(type: string, event: object) {
    for (const candidate of [...this.listeners]) {
      if (candidate.type === type) candidate.listener(event as Event);
    }
  }

  target(): Window {
    return this as unknown as Window;
  }
}

function pointer(pointerId: number, x: number, y: number) {
  return { pointerId, clientX: x, clientY: y };
}

describe('trackToolbarDrag', () => {
  it('tracks move and release globally in the capture phase', () => {
    const events = new FakeTarget();
    const move = vi.fn();
    const drop = vi.fn();
    const cancel = vi.fn();
    trackToolbarDrag(events.target(), 7, { move, drop, cancel });

    expect(events.listeners).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'pointermove', capture: true }),
      expect.objectContaining({ type: 'pointerup', capture: true }),
      expect.objectContaining({ type: 'pointercancel', capture: true }),
    ]));
    events.emit('pointermove', pointer(7, 100, 200));
    events.emit('pointerup', pointer(7, 120, 220));

    expect(move).toHaveBeenCalledWith({ x: 100, y: 200 });
    expect(drop).toHaveBeenCalledWith({ x: 120, y: 220 });
    expect(cancel).not.toHaveBeenCalled();
  });

  it('ignores other pointers and can remove every listener', () => {
    const events = new FakeTarget();
    const move = vi.fn();
    const drop = vi.fn();
    const cancel = vi.fn();
    const stop = trackToolbarDrag(events.target(), 7, { move, drop, cancel });

    events.emit('pointermove', pointer(8, 100, 200));
    events.emit('pointerup', pointer(8, 120, 220));
    expect(move).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();

    stop();
    expect(events.listeners).toEqual([]);
    events.emit('pointermove', pointer(7, 100, 200));
    expect(move).not.toHaveBeenCalled();
  });

  it('reports cancellation instead of dropping', () => {
    const events = new FakeTarget();
    const drop = vi.fn();
    const cancel = vi.fn();
    trackToolbarDrag(events.target(), 7, { move: vi.fn(), drop, cancel });

    events.emit('pointercancel', pointer(7, 100, 200));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(drop).not.toHaveBeenCalled();
  });
});
