import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { DE } from './de';
import { EN, TranslationKey } from './en';

export const LANGUAGES = [
  { code: 'en', name: 'English', locale: 'en-GB' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE' },
] as const;

export type Lang = (typeof LANGUAGES)[number]['code'];
export const DICTIONARIES: Record<Lang, Record<TranslationKey, string>> = { en: EN, de: DE };
const STORAGE_KEY = 'stromblick-lang';
const ZONE = 'Europe/Berlin';

export function isLang(value: string | null | undefined): value is Lang {
  return LANGUAGES.some((language) => language.code === value);
}

/** Saved choice first, then the browser language, then English. */
export function initialLanguage(saved: string | null, browser: string | undefined): Lang {
  if (isLang(saved)) return saved;
  const prefix = browser?.toLowerCase().slice(0, 2);
  return isLang(prefix) ? prefix : 'en';
}

/**
 * Translations without a library: the language is a signal, so every template that calls t()
 * re-renders when it changes. Values are inserted as text, never as HTML.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly document = inject(DOCUMENT);
  readonly lang = signal<Lang>(
    initialLanguage(readSaved(), this.document.defaultView?.navigator.language),
  );
  readonly locale = computed(
    () => LANGUAGES.find((language) => language.code === this.lang())!.locale,
  );
  private readonly clockFormat = computed(
    () =>
      new Intl.DateTimeFormat(this.locale(), {
        timeZone: ZONE,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
  );
  private readonly dateTimeFormat = computed(
    () =>
      new Intl.DateTimeFormat(this.locale(), {
        timeZone: ZONE,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
  );

  constructor() {
    effect(() => {
      const lang = this.lang();
      this.document.documentElement.lang = lang;
      try {
        localStorage.setItem(STORAGE_KEY, lang);
      } catch {
        // Storage can be unavailable (private mode); the choice then lasts for this visit only.
      }
    });
  }

  use(lang: string): void {
    if (isLang(lang)) this.lang.set(lang);
  }

  t(key: TranslationKey, params?: Record<string, string | number>): string {
    const text = DICTIONARIES[this.lang()][key] ?? EN[key] ?? key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (match, name: string) => {
      if (!(name in params)) return match;
      const value = params[name];
      return typeof value === 'number' ? this.number(value) : value;
    });
  }

  number(value: number, digits = 0): string {
    return new Intl.NumberFormat(this.locale(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  }

  /** "16:05" in Central European time, wherever the visitor is. */
  clock(ms: number): string {
    return this.clockFormat().format(ms);
  }

  /** "Thu 3 Dec, 16:05" in Central European time. */
  dateTime(ms: number): string {
    return this.dateTimeFormat().format(ms);
  }

  /** "45 min", "3 h", "2 days" */
  age(ms: number): string {
    const minutes = Math.round(ms / 60_000);
    const unit = (value: number, u: Intl.RelativeTimeFormatUnit) =>
      new Intl.NumberFormat(this.locale(), {
        style: 'unit',
        unit: u.replace(/s$/, ''),
        unitDisplay: 'long',
      }).format(value);
    if (minutes < 120) return unit(minutes, 'minute');
    if (minutes < 48 * 60) return unit(Math.round(minutes / 60), 'hour');
    return unit(Math.round(minutes / 1440), 'day');
  }
}

function readSaved(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
