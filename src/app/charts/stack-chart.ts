import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Values, Window } from '../core/energy';
import { I18nService } from '../core/i18n/i18n.service';
import { HEIGHT, MARGIN, activeIndexController, trackWidth } from './chart-frame';
import { linear, niceTicks } from './scale';

export interface Layer {
  key: string;
  label: string;
  /** A CSS colour, normally var(--series-…). */
  color: string;
  values: Values;
}

/**
 * Stacked area chart over equal intervals (generation mix), or a single area (forecast).
 * An optional line (consumption) is drawn on the same axis, never a second axis.
 */
@Component({
  selector: 'app-stack-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chart' },
  template: `
    @if (layers().length > 1 || line()) {
      <ul class="legend">
        @for (layer of legend(); track layer.key) {
          <li><span class="swatch" [style.background]="layer.color"></span>{{ layer.label }}</li>
        }
        @if (line(); as l) {
          <li><span class="swatch line-key"></span>{{ l.label }}</li>
        }
      </ul>
    }
    <div
      class="plot"
      tabindex="0"
      role="group"
      [attr.aria-label]="label() + ' ' + i18n.t('chart.keys')"
      (keydown)="ctl.key($event, count() - 1)"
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
        @for (area of areas(); track area.key) {
          <path
            class="area"
            [class.single]="single()"
            [attr.d]="area.d"
            [style.fill]="area.color"
          />
          @if (single()) {
            <path class="area-line" [attr.d]="area.top" [style.stroke]="area.color" />
          }
        }
        @if (linePath(); as d) {
          <path class="load-line" [attr.d]="d" />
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
        @if (crosshair(); as x) {
          <line
            class="crosshair"
            [attr.x1]="x"
            [attr.x2]="x"
            [attr.y1]="top"
            [attr.y2]="height - bottom"
          />
        }
      </svg>
      @if (tip(); as t) {
        <div class="tooltip" aria-hidden="true" [style.left.px]="t.x">
          <span>{{ t.time }}</span>
          @for (row of t.rows; track row.label) {
            <span class="tip-row">
              @if (row.color) {
                <i class="swatch" [style.background]="row.color"></i>
              }
              {{ row.label }} <strong>{{ row.value }}</strong></span
            >
          }
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ srText() }}</p>
    </div>
  `,
})
export class StackChart {
  protected readonly i18n = inject(I18nService);
  /** Start of each interval, epoch ms. */
  readonly times = input.required<number[]>();
  readonly stepMs = input.required<number>();
  readonly layers = input.required<Layer[]>();
  readonly line = input<{ label: string; values: Values } | null>(null);
  readonly label = input.required<string>();
  readonly max = input<number | null>(null);
  readonly axisFormat = input<(v: number) => string>((v) => String(v));
  readonly valueFormat = input<(v: number) => string>((v) => String(v));
  readonly highlight = input<Window | null>(null);
  readonly now = input<number | null>(null);

  protected readonly height = HEIGHT;
  protected readonly top = MARGIN.top;
  protected readonly bottom = MARGIN.bottom;
  protected readonly left = MARGIN.left;
  protected readonly right = MARGIN.right;
  protected readonly width = trackWidth();

  protected readonly count = computed(() => this.times().length);
  protected readonly single = computed(() => this.layers().length === 1);
  protected readonly step = computed(
    () => (this.width() - MARGIN.left - MARGIN.right) / Math.max(1, this.count()),
  );
  protected readonly ctl = activeIndexController(
    () => this.count(),
    () => MARGIN.left,
    () => this.step(),
  );
  protected readonly legend = computed(() => [...this.layers()].reverse());

  private readonly totals = computed(() => {
    const totals = new Array(this.count()).fill(0);
    for (const layer of this.layers()) layer.values.forEach((v, i) => (totals[i] += v ?? 0));
    return totals as number[];
  });

  protected readonly yTicks = computed(() => {
    const lineMax = Math.max(0, ...(this.line()?.values ?? []).map((v) => v ?? 0));
    return niceTicks(0, this.max() ?? Math.max(lineMax, ...this.totals()));
  });
  protected readonly y = computed(() => {
    const t = this.yTicks();
    return linear([t[0], t[t.length - 1]], [HEIGHT - MARGIN.bottom, MARGIN.top]);
  });
  private readonly x = (i: number) => MARGIN.left + (i + 0.5) * this.step();

  protected readonly areas = computed(() => {
    const y = this.y(),
      n = this.count();
    const base = new Array(n).fill(0);
    return this.layers().map((layer) => {
      const lower = [...base];
      layer.values.forEach((v, i) => (base[i] += v ?? 0));
      const upper = [...base];
      const topPts = upper.map((v, i) => `${this.x(i).toFixed(1)},${y(v).toFixed(1)}`);
      const bottomPts = lower.map((v, i) => `${this.x(i).toFixed(1)},${y(v).toFixed(1)}`).reverse();
      return {
        key: layer.key,
        color: layer.color,
        d: `M${topPts.join('L')}L${bottomPts.join('L')}Z`,
        top: `M${topPts.join('L')}`,
      };
    });
  });

  protected readonly linePath = computed(() => {
    const line = this.line();
    if (!line) return null;
    const y = this.y();
    let d = '',
      pen = false;
    line.values.forEach((v, i) => {
      if (v === null) return void (pen = false);
      d += `${pen ? 'L' : 'M'}${this.x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d || null;
  });

  protected readonly band = computed(() => {
    const hl = this.highlight(),
      times = this.times(),
      step = this.stepMs();
    if (!hl || !times.length) return null;
    const end = times[times.length - 1] + step;
    if (hl.end <= times[0] || hl.start >= end) return null;
    const xOf = (t: number) => MARGIN.left + ((t - times[0]) / step) * this.step();
    const x = xOf(Math.max(hl.start, times[0]));
    return { x, w: xOf(Math.min(hl.end, end)) - x };
  });

  protected readonly xTicks = computed(() => {
    const every = this.width() < 520 ? 6 : 3;
    return this.times().flatMap((t, i) => {
      const label = this.i18n.clock(t);
      const [h, m] = label.split(':').map(Number);
      return m === 0 && h % every === 0 ? [{ x: MARGIN.left + i * this.step(), label }] : [];
    });
  });

  protected readonly nowX = computed(() => {
    const now = this.now(),
      times = this.times();
    if (
      now === null ||
      !times.length ||
      now < times[0] ||
      now >= times[times.length - 1] + this.stepMs()
    )
      return null;
    return MARGIN.left + ((now - times[0]) / this.stepMs()) * this.step();
  });

  protected readonly crosshair = computed(() => {
    const i = this.ctl.active();
    return i === null ? null : this.x(i);
  });

  protected readonly tip = computed(() => {
    const i = this.ctl.active();
    if (i === null || i >= this.count()) return null;
    const t = this.times()[i];
    const format = this.valueFormat();
    const rows = this.legend()
      .filter((l) => l.values[i] !== null && l.values[i] !== undefined)
      .map((l) => ({
        label: l.label,
        color: this.single() ? '' : l.color,
        value: format(l.values[i]!),
      }));
    const line = this.line();
    if (line && line.values[i] !== null && line.values[i] !== undefined)
      rows.push({ label: line.label, color: '', value: format(line.values[i]!) });
    const x = Math.min(this.width() - 100, Math.max(100, this.x(i)));
    return { x, time: `${this.i18n.clock(t)}–${this.i18n.clock(t + this.stepMs())}`, rows };
  });

  protected readonly srText = computed(() => {
    const tip = this.tip();
    return tip ? `${tip.time}: ${tip.rows.map((r) => `${r.label} ${r.value}`).join(', ')}` : '';
  });
}
