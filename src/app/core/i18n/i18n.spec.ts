import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { EN, TranslationKey } from './en';
import { DICTIONARIES, I18nService, initialLanguage } from './i18n.service';

describe('I18nService', () => {
  it('has every key in every language', () => {
    const keys = Object.keys(EN).sort();
    for (const dict of Object.values(DICTIONARIES)) expect(Object.keys(dict).sort()).toEqual(keys);
  });

  it('keeps the same placeholders in every translation', () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const dict of Object.values(DICTIONARIES)) {
      for (const key of Object.keys(EN) as TranslationKey[])
        expect(placeholders(dict[key])).toEqual(placeholders(EN[key]));
    }
  });

  it('picks the saved language, then the browser language, then English', () => {
    expect(initialLanguage('de', 'en-US')).toBe('de');
    expect(initialLanguage(null, 'de-AT')).toBe('de');
    expect(initialLanguage('xx', 'fr-CH')).toBe('en');
  });

  it('formats numbers, times and ages for the language', () => {
    const i18n = TestBed.inject(I18nService);
    i18n.use('de');
    expect(i18n.number(4.256, 2)).toBe('4,26');
    expect(i18n.clock(Date.UTC(2026, 11, 3, 15, 5))).toBe('16:05');
    expect(i18n.clock(Date.UTC(2026, 6, 1, 15, 5))).toBe('17:05');
    expect(i18n.age(3 * 3_600_000)).toBe('3 Stunden');
    i18n.use('en');
    expect(i18n.age(45 * 60_000)).toBe('45 minutes');
    expect(i18n.t('plan.saving', { value: '1.20' })).toBe('1.20 ct/kWh less than now');
  });
});
