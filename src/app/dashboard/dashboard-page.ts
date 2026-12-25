import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { BarChart } from '../charts/bar-chart';
import { Layer, StackChart } from '../charts/stack-chart';
import {
  CountryId,
  LAST_COUNTRY_KEY,
  MIX_ORDER,
  Point,
  Values,
  Window,
  bestWindow,
  cetDay,
  hasDay,
  hourly,
  isStale,
  latest,
  nextDay,
  pointsOnDay,
  priceLevel,
  stats,
  toCentsPerKwh,
  toPoints,
  valueAt,
} from '../core/energy';
import { EnergyDataService } from '../core/energy-data.service';
import { TranslationKey } from '../core/i18n/en';
import { I18nService } from '../core/i18n/i18n.service';

const ZONES: Record<CountryId, string> = { de: 'DE-LU', at: 'AT', ch: 'CH' };
const DURATIONS = [1, 2, 3, 4, 5, 6];

@Component({
  selector: 'app-dashboard-page',
  imports: [BarChart, StackChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="hero" aria-labelledby="page-heading">
      <p class="eyebrow">{{ i18n.t('hero.eyebrow', { zone: zone() }) }}</p>
      <h1 id="page-heading">{{ i18n.t('hero.heading', { country: countryName() }) }}</h1>
      @if (data(); as d) {
        <p class="updated">
          {{ i18n.t('hero.updated', { time: i18n.dateTime(Date.parse(d.generatedAt)) }) }}
        </p>
      }
    </section>

    @if (!energy.online()) {
      <p class="notice" role="status">{{ i18n.t('state.offline') }}</p>
    }
    @if (staleAge(); as age) {
      <p class="notice warn" role="status">{{ i18n.t('state.stale', { age }) }}</p>
    }

    @if (resource.error() && !data()) {
      <div class="notice error" role="alert">
        <p>{{ i18n.t('state.error') }}</p>
        <button type="button" class="button" (click)="resource.reload()">
          {{ i18n.t('state.retry') }}
        </button>
      </div>
    } @else if (!data()) {
      <p class="loading" role="status">{{ i18n.t('state.loading') }}</p>
    } @else {
      <section class="tiles" aria-label="{{ i18n.t('tile.priceNow') }}">
        <article class="tile tile-hero">
          <h2>{{ i18n.t('tile.priceNow') }}</h2>
          @if (priceNow(); as p) {
            <p class="value">
              {{ ct(p.v) }} <span class="unit">{{ i18n.t('tile.priceUnit') }}</span>
            </p>
            @if (level(); as l) {
              <p class="level" [attr.data-level]="l">
                <span class="level-icon" aria-hidden="true">{{
                  l === 'low' ? '↓' : l === 'high' ? '↑' : '→'
                }}</span>
                {{ i18n.t(levelKey(l)) }}
              </p>
            }
            <p class="note">
              {{ i18n.t('tile.priceEur', { value: i18n.number(p.v, 2) }) }} ·
              <span class="nowrap">{{ i18n.clock(p.t) }}–{{ i18n.clock(p.t + priceStep()) }}</span>
            </p>
          } @else {
            <p class="value muted">{{ i18n.t('tile.noValue') }}</p>
          }
        </article>
        <article class="tile">
          <h2>{{ i18n.t('tile.renewable') }}</h2>
          @if (renewableNow(); as r) {
            <p class="value">{{ i18n.number(r.v, 0) }} <span class="unit">%</span></p>
            <div class="meter" aria-hidden="true"><span [style.width.%]="r.v"></span></div>
            <p class="note">{{ i18n.t('tile.renewableNote', { time: pastClock(r.t) }) }}</p>
          } @else {
            <p class="value muted">{{ i18n.t('tile.noValue') }}</p>
          }
        </article>
        <article class="tile">
          <h2>{{ i18n.t('tile.low') }}</h2>
          @if (todayStats(); as s) {
            <p class="value">{{ ct(s.min.v) }} <span class="unit">ct/kWh</span></p>
            <p class="note">{{ i18n.t('tile.at', { time: i18n.clock(s.min.t) }) }}</p>
          } @else {
            <p class="value muted">{{ i18n.t('tile.noValue') }}</p>
          }
        </article>
        <article class="tile">
          <h2>{{ i18n.t('tile.high') }}</h2>
          @if (todayStats(); as s) {
            <p class="value">{{ ct(s.max.v) }} <span class="unit">ct/kWh</span></p>
            <p class="note">{{ i18n.t('tile.at', { time: i18n.clock(s.max.t) }) }}</p>
          } @else {
            <p class="value muted">{{ i18n.t('tile.noValue') }}</p>
          }
        </article>
        <article class="tile">
          <h2>{{ i18n.t('tile.tomorrow') }}</h2>
          @if (tomorrowStats(); as s) {
            <p class="value">{{ ct(s.average) }} <span class="unit">ct/kWh</span></p>
            <p class="note">{{ ct(s.min.v) }}–{{ ct(s.max.v) }} ct/kWh</p>
          } @else {
            <p class="note">{{ i18n.t('tile.tomorrowPending') }}</p>
          }
        </article>
        <article class="tile tile-co2">
          <h2>{{ i18n.t('tile.co2') }}</h2>
          @if (co2Now(); as c) {
            <p class="value">
              {{ i18n.number(c.v, 0) }} <span class="unit">{{ i18n.t('co2.unit') }}</span>
            </p>
            @if (co2Level(); as l) {
              <p class="co2-level" [attr.data-level]="l">
                <span class="level-icon" aria-hidden="true">{{
                  l === 'low' ? '↓' : l === 'high' ? '↑' : '→'
                }}</span>
                {{ i18n.t(co2LevelKey(l)) }}
              </p>
            }
            <p class="note">{{ i18n.t('tile.co2Note', { time: pastClock(c.t) }) }}</p>
          } @else {
            <p class="value muted">{{ i18n.t('tile.noValue') }}</p>
            <p class="note">{{ i18n.t('co2.missing') }}</p>
          }
        </article>
      </section>

      <section class="card planner" aria-labelledby="plan-heading">
        <h2 id="plan-heading">{{ i18n.t('plan.heading') }}</h2>
        <p class="lead">{{ i18n.t('plan.intro') }}</p>
        <fieldset class="segmented">
          <legend>{{ i18n.t('plan.duration') }}</legend>
          @for (h of durations; track h) {
            <label>
              <input
                type="radio"
                name="duration"
                [value]="h"
                [checked]="hours() === h"
                (change)="hours.set(h)"
              />
              <span>{{ i18n.t('plan.hours', { hours: h }) }}</span>
            </label>
          }
        </fieldset>
        <div class="answers" aria-live="polite">
          <article class="answer cheap">
            <h3>{{ i18n.t('plan.cheapest', { hours: hours() }) }}</h3>
            @if (cheapest(); as w) {
              <p class="answer-time">{{ range(w) }}</p>
              <p>{{ i18n.t('plan.average', { value: ct(w.average) }) }}</p>
              @if (saving(); as s) {
                <p class="good">{{ i18n.t('plan.saving', { value: s }) }}</p>
              } @else {
                <p class="good">{{ i18n.t('plan.dearer') }}</p>
              }
            } @else {
              <p>{{ i18n.t('plan.none') }}</p>
            }
          </article>
          <article class="answer green">
            <h3>{{ i18n.t('plan.greenest', { hours: hours() }) }}</h3>
            @if (greenest(); as w) {
              <p class="answer-time">{{ range(w) }}</p>
              <p>{{ i18n.t('plan.share', { value: i18n.number(w.average, 0) }) }}</p>
            } @else {
              <p>{{ i18n.t('plan.none') }}</p>
            }
            <p class="basis">{{ i18n.t('plan.greenBasis') }}</p>
          </article>
        </div>
      </section>

      <section class="card" aria-labelledby="price-heading">
        <div class="card-head">
          <h2 id="price-heading">{{ i18n.t('price.heading') }}</h2>
          @if (hasTomorrow()) {
            <div class="day-switch" role="group" [attr.aria-label]="i18n.t('price.heading')">
              <button
                type="button"
                [attr.aria-pressed]="priceDay() === 'today'"
                (click)="priceDay.set('today')"
              >
                {{ i18n.t('day.Today') }}
              </button>
              <button
                type="button"
                [attr.aria-pressed]="priceDay() === 'tomorrow'"
                (click)="priceDay.set('tomorrow')"
              >
                {{ i18n.t('day.Tomorrow') }}
              </button>
            </div>
          }
        </div>
        <p class="caption">{{ i18n.t('price.caption', { hours: hours() }) }}</p>
        @if (dayPrices().length) {
          <app-bar-chart
            [points]="dayPrices()"
            [stepMs]="priceStep()"
            [label]="priceSummary()"
            [axisFormat]="ctAxis"
            [valueFormat]="ctValue"
            [highlight]="cheapest()"
            [now]="energy.now()"
          />
          @if (hasNegative()) {
            <p class="caption">{{ i18n.t('price.negative') }}</p>
          }
          <details>
            <summary>{{ i18n.t('chart.table') }}</summary>
            <table>
              <caption>
                {{
                  priceSummary()
                }}
                {{
                  i18n.t('chart.hourly')
                }}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{{ i18n.t('chart.time') }}</th>
                  <th scope="col">ct/kWh</th>
                </tr>
              </thead>
              <tbody>
                @for (row of priceTable(); track row.t) {
                  <tr>
                    <th scope="row">{{ i18n.clock(row.t) }}</th>
                    <td>{{ row.v === null ? '–' : ct(row.v) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </details>
        } @else {
          <p class="notice">{{ i18n.t('state.missing') }}</p>
        }
      </section>

      <div class="two-up">
        <section class="card" aria-labelledby="mix-heading">
          <h2 id="mix-heading">{{ i18n.t('mix.heading') }}</h2>
          <p class="caption">{{ i18n.t('mix.caption') }}</p>
          @if (mix(); as m) {
            <app-stack-chart
              [times]="m.times"
              [stepMs]="m.stepMs"
              [layers]="m.layers"
              [line]="m.line"
              [label]="mixSummary()"
              [axisFormat]="gwAxis"
              [valueFormat]="gwValue"
            />
            <details>
              <summary>{{ i18n.t('chart.table') }}</summary>
              <div class="table-scroll" tabindex="0" role="group" aria-labelledby="mix-heading">
                <table>
                  <caption>
                    {{
                      mixSummary()
                    }}
                    {{
                      i18n.t('chart.hourly')
                    }}
                    {{
                      i18n.t('chart.gw')
                    }}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{{ i18n.t('chart.time') }}</th>
                      @for (layer of m.layers; track layer.key) {
                        <th scope="col">{{ layer.label }}</th>
                      }
                      <th scope="col">{{ i18n.t('mix.load') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of mixTable(); track row.t) {
                      <tr>
                        <th scope="row">{{ i18n.clock(row.t) }}</th>
                        @for (v of row.values; track $index) {
                          <td>{{ v === null ? '–' : gw(v) }}</td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </details>
          } @else {
            <p class="notice">{{ i18n.t('state.missing') }}</p>
          }
        </section>

        <section class="card" aria-labelledby="forecast-heading">
          <h2 id="forecast-heading">{{ i18n.t('forecast.heading') }}</h2>
          <p class="caption">{{ i18n.t('forecast.caption', { hours: hours() }) }}</p>
          @if (forecast(); as f) {
            <app-stack-chart
              [times]="f.times"
              [stepMs]="f.stepMs"
              [layers]="f.layers"
              [label]="forecastSummary()"
              [max]="100"
              [axisFormat]="percentAxis"
              [valueFormat]="percentValue"
              [highlight]="greenest()"
              [now]="energy.now()"
            />
            <details>
              <summary>{{ i18n.t('chart.table') }}</summary>
              <table>
                <caption>
                  {{
                    forecastSummary()
                  }}
                  {{
                    i18n.t('chart.hourly')
                  }}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{{ i18n.t('chart.time') }}</th>
                    <th scope="col">%</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of forecastTable(); track row.t) {
                    <tr>
                      <th scope="row">{{ dayClock(row.t) }}</th>
                      <td>{{ row.v === null ? '–' : i18n.number(row.v, 0) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </details>
          } @else {
            <p class="notice">{{ i18n.t('state.missing') }}</p>
          }
        </section>
      </div>

      <section class="card" aria-labelledby="co2-heading">
        <h2 id="co2-heading">{{ i18n.t('co2.heading') }}</h2>
        <p class="caption">{{ i18n.t('co2.caption', { hours: hours() }) }}</p>
        @if (co2Points().length) {
          @if (co2Greenest(); as w) {
            <p class="co2-best">
              <span class="level-icon" aria-hidden="true">↓</span>
              {{
                i18n.t('co2.best', {
                  hours: hours(),
                  from: pastClock(w.start),
                  to: i18n.clock(w.end),
                  value: i18n.number(w.average, 0),
                })
              }}
            </p>
          }
          <app-bar-chart
            [points]="co2Points()"
            [stepMs]="co2Step()"
            [label]="co2Summary()"
            [axisFormat]="intAxis"
            [valueFormat]="co2Value"
            [highlight]="co2Greenest()"
            [now]="null"
          />
          <details>
            <summary>{{ i18n.t('chart.table') }}</summary>
            <table>
              <caption>
                {{
                  co2Summary()
                }}
                {{
                  i18n.t('chart.hourly')
                }}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{{ i18n.t('chart.time') }}</th>
                  <th scope="col">{{ i18n.t('co2.unit') }}</th>
                  <th scope="col">{{ i18n.t('co2.greenColumn') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (row of co2Table(); track row.t) {
                  <tr>
                    <th scope="row">{{ pastClock(row.t) }}</th>
                    <td>{{ row.v === null ? '–' : i18n.number(row.v, 0) }}</td>
                    <td>{{ row.green ? i18n.t('co2.yes') : '' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </details>
          <p class="caption">{{ i18n.t('co2.method') }}</p>
        } @else {
          <p class="notice">{{ i18n.t('co2.missing') }}</p>
        }
      </section>

      <section class="card about" aria-labelledby="about-heading">
        <h2 id="about-heading">{{ i18n.t('about.heading') }}</h2>
        <p>{{ i18n.t('about.prices', { zone: zone() }) }}</p>
        <p>{{ i18n.t('about.source') }}</p>
        <p>{{ i18n.t('about.co2') }}</p>
        <p>{{ i18n.t('about.privacy') }}</p>
        <p class="muted">{{ i18n.t('about.noAdvice') }}</p>
      </section>
    }
  `,
})
export class DashboardPage {
  protected readonly i18n = inject(I18nService);
  protected readonly energy = inject(EnergyDataService);
  private readonly title = inject(Title);
  protected readonly Date = Date;
  protected readonly durations = DURATIONS;

  /** Bound from the route (:country), already checked by the route's canMatch. */
  readonly country = input.required<CountryId>();
  protected readonly resource = this.energy.country(this.country);
  /** Keeps showing the last good data while a reload is in flight or fails. */
  protected readonly data = computed(() =>
    this.resource.hasValue() ? this.resource.value() : undefined,
  );

  protected readonly hours = signal(3);
  protected readonly priceDay = signal<'today' | 'tomorrow'>('today');

  protected readonly zone = computed(() => ZONES[this.country()]);
  protected readonly countryName = computed(() =>
    this.i18n.t(`country.${this.country()}` as TranslationKey),
  );
  private readonly today = computed(() => cetDay(this.energy.now()));
  private readonly tomorrow = computed(() => nextDay(this.today()));

  // ---------- prices ----------
  private readonly price = computed(() => this.data()?.price ?? null);
  protected readonly priceStep = computed(() => (this.price()?.step ?? 900) * 1000);
  private readonly pricePoints = computed(() => (this.price() ? toPoints(this.price()!) : []));
  protected readonly priceNow = computed(() =>
    this.price() ? valueAt(this.price()!, this.energy.now()) : null,
  );
  protected readonly level = computed(() => {
    const now = this.priceNow();
    return now ? priceLevel(now.v, pointsOnDay(this.pricePoints(), this.today())) : null;
  });
  protected levelKey = (level: string) => `level.${level}` as TranslationKey;
  protected readonly todayStats = computed(() =>
    stats(pointsOnDay(this.pricePoints(), this.today())),
  );
  protected readonly hasTomorrow = computed(() => hasDay(this.pricePoints(), this.tomorrow()));
  protected readonly tomorrowStats = computed(() =>
    this.hasTomorrow() ? stats(pointsOnDay(this.pricePoints(), this.tomorrow())) : null,
  );
  protected readonly dayPrices = computed(() =>
    pointsOnDay(
      this.pricePoints(),
      this.priceDay() === 'tomorrow' && this.hasTomorrow() ? this.tomorrow() : this.today(),
    ),
  );
  protected readonly hasNegative = computed(() =>
    this.dayPrices().some((p) => p.v !== null && p.v < 0),
  );
  protected readonly priceTable = computed(() => hourly(this.dayPrices()));
  protected readonly cheapest = computed(() =>
    this.price() ? bestWindow(this.price()!, this.hours(), this.energy.now(), 'min') : null,
  );
  protected readonly saving = computed(() => {
    const now = this.priceNow(),
      best = this.cheapest();
    if (!now || !best) return null;
    const diff = toCentsPerKwh(now.v - best.average);
    return diff >= 0.01 ? this.i18n.number(diff, 2) : null;
  });
  protected readonly priceSummary = computed(() => {
    const s = stats(this.dayPrices());
    const day = this.i18n.t(
      this.priceDay() === 'tomorrow' && this.hasTomorrow() ? 'day.Tomorrow' : 'day.Today',
    );
    return s
      ? this.i18n.t('price.summary', { day, min: this.ct(s.min.v), max: this.ct(s.max.v) })
      : day;
  });

  // ---------- generation ----------
  protected readonly renewableNow = computed(() => {
    const power = this.data()?.power;
    return power?.renewableShare
      ? latest({ start: power.start, step: power.step, values: power.renewableShare })
      : null;
  });

  protected readonly mix = computed(() => {
    const power = this.data()?.power;
    if (!power) return null;
    const present = MIX_ORDER.filter((key) => power.groups[key]?.some((v) => v !== null));
    const length = Math.max(0, ...present.map((key) => power.groups[key]!.length));
    if (length < 2) return null;
    const perDay = Math.round(86_400 / power.step);
    const from = Math.max(0, length - perDay);
    const cut = (values: Values | null | undefined) => (values ?? []).slice(from, length);
    const layers: Layer[] = present.map((key) => ({
      key,
      label: this.i18n.t(`group.${key}` as TranslationKey),
      color: `var(--mix-${key})`,
      values: cut(power.groups[key]),
    }));
    const times = Array.from(
      { length: length - from },
      (_, i) => (power.start + (from + i) * power.step) * 1000,
    );
    return {
      times,
      stepMs: power.step * 1000,
      layers,
      line: power.load ? { label: this.i18n.t('mix.load'), values: cut(power.load) } : null,
    };
  });

  protected readonly mixTable = computed(() => {
    const m = this.mix();
    if (!m) return [];
    const columns = [...m.layers.map((l) => l.values), m.line?.values ?? []];
    // Every column shares the same timestamps, so the hourly buckets line up row by row.
    const perColumn = columns.map((values) =>
      hourly(m.times.map((t, i) => ({ t, v: values[i] ?? null }))),
    );
    return perColumn[0].map((row, r) => ({
      t: row.t,
      values: perColumn.map((column) => column[r]?.v ?? null),
    }));
  });

  protected readonly mixSummary = computed(() => {
    const m = this.mix();
    if (!m) return '';
    const last = m.times.length - 1;
    const parts = [...m.layers]
      .filter((l) => l.values[last] !== null)
      .sort((a, b) => (b.values[last] ?? 0) - (a.values[last] ?? 0))
      .slice(0, 3)
      .map((l) => `${l.label} ${this.gw(l.values[last]!)} GW`)
      .join(', ');
    return this.i18n.t('mix.summary', { parts });
  });

  // ---------- forecast ----------
  protected readonly forecast = computed(() => {
    const f = this.data()?.forecast;
    if (!f) return null;
    const first = Math.max(0, Math.floor((this.energy.now() / 1000 - f.start) / f.step));
    const values = f.values.slice(first);
    if (values.filter((v) => v !== null).length < 2) return null;
    const times = values.map((_, i) => (f.start + (first + i) * f.step) * 1000);
    return {
      times,
      stepMs: f.step * 1000,
      layers: [
        {
          key: 'share',
          label: this.i18n.t('forecast.share'),
          color: 'var(--series-green)',
          values,
        },
      ] as Layer[],
    };
  });
  protected readonly greenest = computed(() => {
    const f = this.data()?.forecast;
    return f ? bestWindow(f, this.hours(), this.energy.now(), 'max') : null;
  });
  protected readonly forecastTable = computed(() => {
    const f = this.forecast();
    return f ? hourly(f.times.map((t, i) => ({ t, v: f.layers[0].values[i] }))) : [];
  });
  protected readonly forecastSummary = computed(() => {
    const f = this.forecast();
    const s = f ? stats(f.times.map((t, i) => ({ t, v: f.layers[0].values[i] }))) : null;
    return s
      ? this.i18n.t('forecast.summary', {
          min: this.i18n.number(s.min.v, 0),
          max: this.i18n.number(s.max.v, 0),
        })
      : '';
  });

  // ---------- CO2 (estimated from the measured mix; no forecast exists) ----------
  private readonly co2 = computed(() => this.data()?.co2 ?? null);
  protected readonly co2Step = computed(() => (this.co2()?.step ?? 900) * 1000);
  /** The last 24 hours that have values, like the mix chart. */
  protected readonly co2Points = computed(() => {
    const c = this.co2();
    if (!c) return [];
    const points = toPoints(c);
    let last = points.length - 1;
    while (last >= 0 && points[last].v === null) last--;
    if (last < 1) return [];
    const perDay = Math.round(86_400 / c.step);
    return points.slice(Math.max(0, last + 1 - perDay), last + 1);
  });
  protected readonly co2Now = computed(() => {
    const c = this.co2();
    return c ? latest(c) : null;
  });
  protected readonly co2Level = computed(() => {
    const now = this.co2Now();
    return now ? priceLevel(now.v, this.co2Points()) : null;
  });
  protected co2LevelKey = (level: string) => `co2.level.${level}` as TranslationKey;
  /** The lowest-CO2 stretch of the chosen length within the last 24 hours. */
  protected readonly co2Greenest = computed(() => {
    const points = this.co2Points();
    if (!points.length) return null;
    const step = this.co2Step() / 1000;
    return bestWindow(
      { start: points[0].t / 1000, step, values: points.map((p) => p.v) },
      this.hours(),
      points[0].t,
      'min',
    );
  });
  protected readonly co2Table = computed(() => {
    const w = this.co2Greenest();
    return hourly(this.co2Points()).map((row) => ({
      ...row,
      green: !!w && row.t >= w.start && row.t < w.end,
    }));
  });
  protected readonly co2Summary = computed(() => {
    const s = stats(this.co2Points());
    return s
      ? this.i18n.t('co2.summary', {
          min: this.i18n.number(s.min.v, 0),
          max: this.i18n.number(s.max.v, 0),
        })
      : '';
  });

  // ---------- freshness ----------
  protected readonly staleAge = computed(() => {
    const d = this.data();
    if (!d) return null;
    const stamps = [d.price, d.power, d.forecast].flatMap((s) => (s ? [s.fetchedAt] : []));
    const oldest = stamps.length
      ? stamps.reduce((a, b) => (Date.parse(a) < Date.parse(b) ? a : b))
      : d.generatedAt;
    return isStale(oldest, this.energy.now())
      ? this.i18n.age(this.energy.now() - Date.parse(oldest))
      : null;
  });

  // ---------- formatting ----------
  protected ct = (eurPerMwh: number) => this.i18n.number(toCentsPerKwh(eurPerMwh), 2);
  protected gw = (mw: number) => this.i18n.number(mw / 1000, 1);
  protected readonly ctAxis = (v: number) => this.i18n.number(toCentsPerKwh(v), 0);
  protected readonly ctValue = (v: number) => `${this.ct(v)} ct/kWh`;
  protected readonly gwAxis = (v: number) => this.i18n.number(v / 1000, 0);
  protected readonly gwValue = (v: number) => `${this.gw(v)} GW`;
  protected readonly percentAxis = (v: number) => this.i18n.number(v, 0);
  protected readonly intAxis = (v: number) => this.i18n.number(v, 0);
  protected readonly co2Value = (v: number) =>
    `${this.i18n.number(v, 0)} ${this.i18n.t('co2.unit')}`;
  protected readonly percentValue = (v: number) => `${this.i18n.number(v, 0)} %`;

  protected range(w: Window): string {
    if (w.start <= this.energy.now())
      return this.i18n.t('plan.rangeNow', { to: this.i18n.clock(w.end) });
    const day = this.i18n.t(cetDay(w.start) === this.today() ? 'day.today' : 'day.tomorrow');
    const label = this.i18n.t('plan.range', {
      day,
      from: this.i18n.clock(w.start),
      to: this.i18n.clock(w.end),
    });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  protected dayClock(t: number): string {
    return cetDay(t) === this.today()
      ? this.i18n.clock(t)
      : `${this.i18n.t('day.Tomorrow')} ${this.i18n.clock(t)}`;
  }

  /** For past times: "22:15" today, "Yesterday 22:15", and the date for anything older. */
  protected pastClock(t: number): string {
    const day = cetDay(t);
    if (day === this.today()) return this.i18n.clock(t);
    return nextDay(day) === this.today()
      ? `${this.i18n.t('day.Yesterday')} ${this.i18n.clock(t)}`
      : this.i18n.dateTime(t);
  }

  constructor() {
    effect(() => {
      this.title.setTitle(this.i18n.t('title.page', { country: this.countryName() }));
      try {
        localStorage.setItem(LAST_COUNTRY_KEY, this.country());
      } catch {
        // ignore: storage unavailable
      }
    });
    // A new country starts on today's prices.
    effect(() => {
      this.country();
      this.priceDay.set('today');
    });
  }
}
