import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

type Point = { x: number; y: number };

export function useMiniPlayerPosition(visible: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const position = useRef<Point | null>(null);
  const drag = useRef<(Point & { id: number }) | null>(null);

  function place(x: number, y: number) {
    const el = panel.current;
    if (!el) return;
    const clamp = (value: number, max: number) => Math.max(0, Math.min(Math.max(8, value), max - 8));
    const left = clamp(x, (document.documentElement.clientWidth || window.innerWidth) - el.offsetWidth);
    const top = clamp(y, window.innerHeight - el.offsetHeight);
    position.current = { x: left, y: top };
    Object.assign(el.style, { left: left + "px", top: top + "px", bottom: "auto", right: "auto" });
  }

  useLayoutEffect(() => {
    if (!visible || !panel.current) return;
    const constrain = () => {
      if (position.current) place(position.current.x, position.current.y);
    };
    constrain();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(constrain) : null;
    observer?.observe(panel.current);
    window.addEventListener("resize", constrain);
    return () => {
      drag.current = null;
      observer?.disconnect();
      window.removeEventListener("resize", constrain);
    };
  }, [visible]);

  return {
    panel,
    handle: {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (!panel.current || !e.isPrimary || e.button !== 0) return;
        const rect = panel.current.getBoundingClientRect();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top };
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const d = drag.current;
        if (d?.id === e.pointerId) place(e.clientX - d.x, e.clientY - d.y);
      },
      onLostPointerCapture() { drag.current = null; },
      onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
        const rect = panel.current?.getBoundingClientRect();
        if (!rect) return;
        const step = e.shiftKey ? 48 : 16;
        const offsets: Record<string, number[]> = {
          ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
        };
        const offset = offsets[e.key];
        if (!offset) return;
        e.preventDefault();
        place(rect.left + offset[0], rect.top + offset[1]);
      },
    },
  };
}
