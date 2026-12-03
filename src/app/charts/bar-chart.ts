import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Point, Window } from '../core/energy';
import { I18nService } from '../core/i18n/i18n.service';
import { HEIGHT, MARGIN, activeIndexController, trackWidth } from './chart-frame';
import { linear, niceTicks } from './scale';

/**
 * Column chart for one interval series (the price curve). Handles negative values, a highlighted
 * window and a "now" marker. Hover or arrow keys show the value; the dashboard adds a table view.
 */
@Component({
  selector: 'app-bar-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chart' },
  template: `
    <div
      class="plot"
      tabindex="0"
      role="group"
      [attr.aria-label]="label() + ' ' + i18n.t('chart.keys')"
      (keydown)="ctl.key($event, nowIndex())"
      (blur)="ctl.leave()"
    >
      <svg
        [attr.width]="width()"
        [attr.height]="height"
        [attr.viewBox]="'0 0 ' + width() + ' ' + height"
        aria-hidden="true"
        (pointermove)="ctl.pointer($event)"
        (pointerleave)="ctl.leave()"
      >
        @for (tick of yTicks(); track tick) {
          <line
            class="grid"
            [attr.x1]="left"
            [attr.x2]="width() - right"
            [attr.y1]="y()(tick)"
            [attr.y2]="y()(tick)"
          />
          <text class="tick" [attr.x]="left - 6" [attr.y]="y()(tick) + 4" text-anchor="end">
            {{ axisFormat()(tick) }}
          </text>
        }
        @if (band(); as b) {
          <rect
            class="window"
            [attr.x]="b.x"
            [attr.width]="b.w"
            [attr.y]="top"
            [attr.height]="height - top - bottom"
          />
        }
        @for (bar of bars(); track bar.i) {
          <rect
            class="bar"
            [class.in-window]="bar.inWindow"
            [class.negative]="bar.negative"
            [class.active]="ctl.active() === bar.i"
            [attr.x]="bar.x"
            [attr.y]="bar.y"
            [attr.width]="bar.w"
            [attr.height]="bar.h"
          />
        }
        <line
          class="baseline"
          [attr.x1]="left"
          [attr.x2]="width() - right"
          [attr.y1]="y()(0)"
          [attr.y2]="y()(0)"
        />
        @for (tick of xTicks(); track tick.x) {
          <text class="tick" [attr.x]="tick.x" [attr.y]="height - 8" text-anchor="middle">
            {{ tick.label }}
          </text>
        }
        @if (nowX(); as x) {
          <line
            class="now"
            [attr.x1]="x"
            [attr.x2]="x"
            [attr.y1]="top - 4"
            [attr.y2]="height - bottom"
          />
          <text class="now-label" [attr.x]="x + 4" [attr.y]="top + 6">
            {{ i18n.t('chart.now') }}
          </text>
        }
      </svg>
      @if (tip(); as t) {
        <div class="tooltip" aria-hidden="true" [style.left.px]="t.x">
          <span>{{ t.time }}</span> <strong>{{ t.value }}</strong>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ tip() ? tip()!.time + ': ' + tip()!.value : '' }}</p>
    </div>
  `,
})
export class BarChart {
  protected readonly i18n = inject(I18nService);
  readonly points = input.required<Point[]>();
  readonly stepMs = input.required<number>();
  readonly label = input.required<string>();
  /** Formats axis ticks (no unit). */
  readonly axisFormat = input<(v: number) => string>((v) => String(v));
  /** Formats a value in the tooltip (with unit). */
  readonly valueFormat = input<(v: number) => string>((v) => String(v));
  readonly highlight = input<Window | null>(null);
  readonly now = input<number | null>(null);

  protected readonly height = HEIGHT;
  protected readonly top = MARGIN.top;
  protected readonly bottom = MARGIN.bottom;
  protected readonly left = MARGIN.left;
  protected readonly right = MARGIN.right;
  protected readonly width = trackWidth();

  protected readonly step = computed(
    () => (this.width() - MARGIN.left - MARGIN.right) / Math.max(1, this.points().length),
  );
  protected readonly ctl = activeIndexController(
    () => this.points().length,
    () => MARGIN.left,
    () => this.step(),
  );

  protected readonly yTicks = computed(() => {
    const values = this.points().flatMap((p) => (p.v === null ? [] : [p.v]));
    return niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  });
  protected readonly y = computed(() => {
    const ticks = this.yTicks();
    return linear([ticks[0], ticks[ticks.length - 1]], [HEIGHT - MARGIN.bottom, MARGIN.top]);
  });

  private readonly t0 = computed(() => this.points()[0]?.t ?? 0);
  private readonly xOf = (t: number) =>
    MARGIN.left + ((t - this.t0()) / this.stepMs()) * this.step();

  protected readonly bars = computed(() => {
    const y = this.y(),
      step = this.step(),
      zero = y(0),
      hl = this.highlight();
    const gap = step > 6 ? 2 : step > 3 ? 1 : 0;
    return this.points().flatMap((p, i) => {
      if (p.v === null) return [];
      const top = y(Math.max(0, p.v)),
        bottom = y(Math.min(0, p.v));
      return [
        {
          i,
          x: MARGIN.left + i * step + gap / 2,
          w: Math.max(1, Math.min(24, step - gap)),
          y: top,
          h: Math.max(1, bottom - top),
          negative: p.v < 0,
          inWindow: !!hl && p.t >= hl.start && p.t < hl.end,
          zero,
        },
      ];
    });
  });

  protected readonly band = computed(() => {
    const hl = this.highlight(),
      pts = this.points();
    if (!hl || !pts.length) return null;
    const end = pts[pts.length - 1].t + this.stepMs();
    if (hl.end <= pts[0].t || hl.start >= end) return null;
    const x = this.xOf(Math.max(hl.start, pts[0].t));
    return { x, w: this.xOf(Math.min(hl.end, end)) - x };
  });

  protected readonly xTicks = computed(() => {
    const every = this.width() < 520 ? 6 : 3;
    return this.points().flatMap((p, i) => {
      const label = this.i18n.clock(p.t);
      const [h, m] = label.split(':').map(Number);
      return m === 0 && h % every === 0 ? [{ x: MARGIN.left + i * this.step(), label }] : [];
    });
  });

  protected readonly nowIndex = computed(() => {
    const now = this.now(),
      pts = this.points();
    const i = now === null ? -1 : pts.findIndex((p) => now >= p.t && now < p.t + this.stepMs());
    return i < 0 ? 0 : i;
  });

  protected readonly nowX = computed(() => {
    const now = this.now(),
      pts = this.points();
    if (
      now === null ||
      !pts.length ||
      now < pts[0].t ||
      now >= pts[pts.length - 1].t + this.stepMs()
    )
      return null;
    return this.xOf(now);
  });

  protected readonly tip = computed(() => {
    const i = this.ctl.active();
    const p = i === null ? null : this.points()[i];
    if (!p) return null;
    const x = Math.min(this.width() - 90, Math.max(90, MARGIN.left + (i! + 0.5) * this.step()));
    return {
      x,
      time: `${this.i18n.clock(p.t)}–${this.i18n.clock(p.t + this.stepMs())}`,
      value: p.v === null ? this.i18n.t('tile.noValue') : this.valueFormat()(p.v),
    };
  });
}
