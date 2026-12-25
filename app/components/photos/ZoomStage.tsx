import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";

interface ZoomStageProps {
  /** changing it resets the zoom */
  id: string;
  /** size the content is drawn at before zooming */
  width: number;
  height: number;
  enabled: boolean;
  onSwipe: (step: 1 | -1) => void;
  onDismiss: () => void;
  onTap: () => void;
  onZoomChange: (scale: number) => void;
  children: ReactNode;
}

const MAX = 8;

/** Wheel, double-click and pinch to zoom, drag to move, swipe sideways for the next photo, swipe down to close. */
export function ZoomStage({ id, width, height, enabled, onSwipe, onDismiss, onTap, onZoomChange, children }: ZoomStageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const [animate, setAnimate] = useState(false);
  const live = useRef(view);
  live.current = view;
  const pointers = useRef(new Map<string | number, { x: number; y: number }>());
  const gesture = useRef<{ startX: number; startY: number; moved: boolean; dist: number; scale: number; x: number; y: number; time: number } | null>(null);
  const lastTap = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useLayoutEffect(() => { setAnimate(false); setView({ scale: 1, x: 0, y: 0 }); }, [id]);
  useEffect(() => { onZoomChange(view.scale); }, [view.scale, onZoomChange]);
  useEffect(() => () => clearTimeout(tapTimer.current), []);

  /** Keeps the photo's edges from being dragged past the screen's */
  const bound = useCallback((scale: number, x: number, y: number) => {
    const box = stage.current?.getBoundingClientRect();
    if (!box || scale <= 1) return { scale: 1, x: 0, y: 0 };
    const maxX = Math.max(0, (width * scale - box.width) / 2);
    const maxY = Math.max(0, (height * scale - box.height) / 2);
    return { scale, x: Math.min(Math.max(x, -maxX), maxX), y: Math.min(Math.max(y, -maxY), maxY) };
  }, [width, height]);

  /** Zooms while the point under the cursor or fingers stays where it is */
  const zoomAt = useCallback((next: number, clientX: number, clientY: number, from = live.current) => {
    const box = stage.current?.getBoundingClientRect();
    if (!box) return;
    const scale = Math.min(Math.max(next, 1), MAX);
    const px = clientX - box.left - box.width / 2;
    const py = clientY - box.top - box.height / 2;
    const k = scale / from.scale;
    setView(bound(scale, px - (px - from.x) * k, py - (py - from.y) * k));
  }, [bound]);

  // React attaches wheel listeners as passive, and this one has to stop the page from zooming
  useEffect(() => {
    const el = stage.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setAnimate(false);
      zoomAt(live.current.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [enabled, zoomAt]);

  const down = (e: React.PointerEvent) => {
    if (!enabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...pointers.current.values()];
    setAnimate(false);
    gesture.current = {
      startX: b ? (a.x + b.x) / 2 : a.x, startY: b ? (a.y + b.y) / 2 : a.y, moved: !!b,
      dist: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, scale: live.current.scale, x: live.current.x, y: live.current.y, time: Date.now(),
    };
  };

  const move = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...pointers.current.values()];
    if (b) {
      zoomAt(g.scale * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(g.dist, 1)), (a.x + b.x) / 2, (a.y + b.y) / 2, { scale: g.scale, x: g.x, y: g.y });
      return;
    }
    const dx = a.x - g.startX;
    const dy = a.y - g.startY;
    if (Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
    if (!g.moved) return;
    if (g.scale > 1) setView(bound(g.scale, g.x + dx, g.y + dy));
    else if (e.pointerType !== "mouse") setView(Math.abs(dx) > Math.abs(dy) ? { scale: 1, x: dx, y: 0 } : { scale: 1, x: 0, y: Math.max(dy, 0) });
  };

  const up = (e: React.PointerEvent) => {
    const g = gesture.current;
    const last = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (!g || !last) return;
    if (pointers.current.size > 0) { // one finger lifted from a pinch: carry on dragging with the other
      const [p] = [...pointers.current.values()];
      gesture.current = { ...g, startX: p.x, startY: p.y, moved: true, dist: 0, ...live.current };
      return;
    }
    gesture.current = null;
    setAnimate(true);

    if (!g.moved) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        clearTimeout(tapTimer.current);
        lastTap.current = 0;
        zoomAt(live.current.scale > 1.05 ? 1 : 2.5, e.clientX, e.clientY);
      } else {
        lastTap.current = now;
        tapTimer.current = setTimeout(onTap, 300);
      }
      return;
    }
    if (g.scale > 1 || live.current.scale > 1) return;
    const { x, y } = live.current;
    const speed = Math.max(Date.now() - g.time, 1);
    const box = stage.current!.getBoundingClientRect();
    if (Math.abs(x) > box.width / 4 || Math.abs(x) / speed > 0.5) onSwipe(x < 0 ? 1 : -1);
    else if (y > box.height / 5 || y / speed > 0.8) { onDismiss(); return; }
    setView({ scale: 1, x: 0, y: 0 });
  };

  return (
    <div
      ref={stage}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      className={cn("absolute inset-0 flex items-center justify-center overflow-hidden", enabled && "touch-none", view.scale > 1 ? "cursor-grab active:cursor-grabbing" : "")}
    >
      <div
        className={cn("relative shrink-0", animate && "transition-transform duration-200")}
        style={{ width, height, transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`, opacity: view.scale === 1 && view.y > 0 ? Math.max(0.4, 1 - view.y / 600) : 1 }}
      >
        {children}
      </div>
    </div>
  );
}
