import { useEffect, useRef, type RefObject } from 'react';
import { useReactFlow, useStoreApi } from '@xyflow/react';

function fingers(touches: TouchList, bounds: DOMRect) {
  const a = touches[0], b = touches[1];
  return {
    x: (a.clientX + b.clientX) / 2 - bounds.left,
    y: (a.clientY + b.clientY) / 2 - bounds.top,
    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
  };
}

// React Flow's draggable nodes and sockets consume touches before the zoom pane.
// Take over only once a second finger lands, before either drag sees the move.
export function useEditorPinch(canvas: RefObject<HTMLDivElement>, enabled: boolean, cancelDrag: () => void) {
  const flow = useReactFlow();
  const store = useStoreApi();
  const pinching = useRef(false);

  useEffect(() => {
    const element = canvas.current?.querySelector<HTMLElement>('.react-flow');
    if (!enabled || !element) return;
    let start: { x: number; y: number; distance: number; zoom: number; bounds: DOMRect } | undefined;
    let press: { x: number; y: number } | undefined;
    let release: number | undefined;
    let resumePan = false;

    function finish() {
      pinching.current = false;
      if (resumePan) store.setState({ autoPanOnNodeDrag: true });
      resumePan = false;
    }

    function cancelGesture() {
      if (pinching.current) return;
      pinching.current = true;
      // A first finger near the edge may already have started React Flow's
      // animation-frame pan loop. It keeps running even without touchmoves.
      resumePan = store.getState().autoPanOnNodeDrag;
      if (resumePan) store.setState({ autoPanOnNodeDrag: false });
      cancelDrag();
      store.getState().cancelConnection();
    }

    function begin(event: TouchEvent) {
      window.clearTimeout(release);
      press = undefined;
      if (event.touches.length === 1) {
        finish();
        const target = event.target;
        if (target instanceof Element && target.closest('.react-flow__node.draggable') && !target.closest('.nodrag')) {
          press = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        }
        return;
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      cancelGesture();
      const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
      const { x, y, distance } = fingers(event.touches, bounds);
      const view = flow.getViewport();
      start = { x: (x - view.x) / view.zoom, y: (y - view.y) / view.zoom, distance, zoom: view.zoom, bounds };
    }

    function move(event: TouchEvent) {
      // Flow anchors the drag on touchstart. Filter tap jitter here so the first
      // real movement uses the original grab point, even on a one-frame swipe.
      if (press && event.touches.length === 1) {
        const finger = event.touches[0];
        if (Math.hypot(finger.clientX - press.x, finger.clientY - press.y) < 6) {
          event.stopPropagation();
          return;
        }
        press = undefined;
      }
      if (!pinching.current) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      if (!start || event.touches.length !== 2) return;
      const { x, y, distance } = fingers(event.touches, start.bounds);
      const { minZoom, maxZoom } = store.getState();
      const zoom = Math.min(maxZoom, Math.max(minZoom, start.zoom * distance / start.distance));
      void flow.setViewport({ zoom, x: x - start.x * zoom, y: y - start.y * zoom });
    }

    function end(event: TouchEvent) {
      press = undefined;
      if (event.type === 'touchcancel') cancelGesture();
      if (!pinching.current) return;
      if (event.cancelable) event.preventDefault();
      start = undefined;
      // Let the original touchend reach the drag handlers for cleanup, but ignore
      // their final position/connection until every finger has left the screen.
      if (!event.touches.length) release = window.setTimeout(finish, 0);
    }

    const options = { capture: true, passive: false };
    element.addEventListener('touchstart', begin, options);
    element.addEventListener('touchmove', move, options);
    element.addEventListener('touchend', end, options);
    element.addEventListener('touchcancel', end, options);
    return () => {
      window.clearTimeout(release);
      finish();
      element.removeEventListener('touchstart', begin, true);
      element.removeEventListener('touchmove', move, true);
      element.removeEventListener('touchend', end, true);
      element.removeEventListener('touchcancel', end, true);
    };
  }, [canvas, enabled, flow, store, cancelDrag]);
  return pinching;
}
