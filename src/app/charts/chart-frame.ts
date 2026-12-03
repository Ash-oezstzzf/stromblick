import { DestroyRef, ElementRef, afterNextRender, inject, signal } from '@angular/core';

/** Chart geometry shared by both charts. Height is fixed; width follows the container. */
export const HEIGHT = 240;
export const MARGIN = { top: 16, right: 12, bottom: 28, left: 44 };

/** Tracks the host element's width so the SVG is drawn at real pixels (crisp text, no stretching). */
export function trackWidth(fallback = 640) {
  const width = signal(fallback);
  const host = inject(ElementRef<HTMLElement>);
  const destroyRef = inject(DestroyRef);
  afterNextRender(() => {
    const element = host.nativeElement as HTMLElement;
    const measure = () => width.set(Math.max(280, Math.round(element.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    destroyRef.onDestroy(() => observer.disconnect());
  });
  return width;
}

/** Index under the pointer, or moved with arrow keys; shared by the bar and stack charts. */
export function activeIndexController(
  count: () => number,
  plotLeft: () => number,
  band: () => number,
) {
  const active = signal<number | null>(null);
  return {
    active,
    pointer(event: PointerEvent) {
      const svg = (event.currentTarget as Element).getBoundingClientRect();
      const i = Math.floor((event.clientX - svg.left - plotLeft()) / band());
      active.set(i >= 0 && i < count() ? i : null);
    },
    leave() {
      active.set(null);
    },
    key(event: KeyboardEvent, start: number) {
      const n = count();
      if (!n) return;
      const current = active() ?? start;
      const moves: Record<string, number> = {
        ArrowRight: current + 1,
        ArrowLeft: current - 1,
        Home: 0,
        End: n - 1,
        PageUp: current - 4,
        PageDown: current + 4,
      };
      if (!(event.key in moves)) return;
      event.preventDefault();
      // The first arrow press shows the current interval; Home and End jump straight to the ends.
      const target = active() === null && event.key.startsWith('Arrow') ? start : moves[event.key];
      active.set(Math.min(n - 1, Math.max(0, target)));
    },
  };
}
