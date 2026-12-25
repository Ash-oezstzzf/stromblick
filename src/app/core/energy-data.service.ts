import { DOCUMENT } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { DestroyRef, Injectable, Signal, inject, signal } from '@angular/core';
import { CountryData, CountryId, parseCountryData } from './energy';

/** The data files change hourly; checking every 10 minutes picks up a new run soon after it lands. */
export const RELOAD_MS = 10 * 60_000;

/**
 * Loads public/data/<country>.json, published hourly by the GitHub Actions pipeline.
 * The response is validated (parseCountryData) before any component sees it.
 */
@Injectable({ providedIn: 'root' })
export class EnergyDataService {
  private readonly document = inject(DOCUMENT);
  private readonly window = this.document.defaultView;
  /** A clock for "now" markers and windows, ticking every 30 seconds. */
  readonly now = signal(Date.now());
  readonly online = signal(this.window?.navigator.onLine ?? true);

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    const onOnline = () => this.online.set(true);
    const onOffline = () => this.online.set(false);
    this.window?.addEventListener('online', onOnline);
    this.window?.addEventListener('offline', onOffline);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      this.window?.removeEventListener('online', onOnline);
      this.window?.removeEventListener('offline', onOffline);
    });
  }

  /** A resource for one country that reloads while the page is visible. Call in an injection context. */
  country(id: Signal<CountryId>) {
    // GitHub Pages lets browsers keep a file for 10 minutes. 'no-cache' asks the server first, so a new
    // run shows at once; an unchanged file still costs only a small "not modified" answer.
    const resource = httpResource<CountryData>(
      () => ({ url: `data/${id()}.json`, cache: 'no-cache' }),
      { parse: parseCountryData },
    );
    const reload = () => {
      if (this.document.visibilityState === 'visible') resource.reload();
    };
    const timer = setInterval(reload, RELOAD_MS);
    const onVisible = () => this.document.visibilityState === 'visible' && reload();
    this.document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', onVisible);
    });
    return resource;
  }
}
