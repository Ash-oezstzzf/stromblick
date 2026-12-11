import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  afterNextRender,
  inject,
} from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { COUNTRY_IDS } from './core/energy';
import { TranslationKey } from './core/i18n/en';
import { I18nService, LANGUAGES } from './core/i18n/i18n.service';
import { ThemeService } from './core/theme.service';

import { UpdateNotice } from './core/update-notice';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, UpdateNotice],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" href="#main">{{ i18n.t('nav.skip') }}</a>
    <!-- Soft glows and a faint grid behind every page. The "price" glow takes the colour of the
         current price level (styles.css); all of them drift slowly as you scroll. -->
    <div class="backdrop" aria-hidden="true">
      <div class="orb orb-price"></div>
      <div class="orb orb-haze"></div>
      <div class="orb orb-lime"></div>
      <div class="grid-layer"></div>
    </div>
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" routerLink="/">
          <svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" />
            <path d="M18 4 8 18h7l-2 10 10-14h-7z" />
          </svg>
          <span>{{ i18n.t('app.name') }}</span>
        </a>
        <nav class="countries" [attr.aria-label]="i18n.t('nav.countries')">
          @for (id of countries; track id) {
            <a [routerLink]="['/', id]" routerLinkActive="active" ariaCurrentWhenActive="page">
              <span class="code" aria-hidden="true">{{ id.toUpperCase() }}</span>
              <span class="name">{{ i18n.t(countryKey(id)) }}</span>
            </a>
          }
        </nav>
        <div class="tools">
          <label class="lang-picker">
            <span class="sr-only">{{ i18n.t('nav.language') }}</span>
            <select (change)="i18n.use($any($event.target).value)">
              @for (language of languages; track language.code) {
                <option
                  [value]="language.code"
                  [attr.lang]="language.code"
                  [selected]="language.code === i18n.lang()"
                >
                  {{ language.name }}
                </option>
              }
            </select>
          </label>
          <button
            type="button"
            class="theme-toggle"
            (click)="theme.toggle()"
            [attr.aria-label]="i18n.t(theme.theme() === 'dark' ? 'theme.toLight' : 'theme.toDark')"
          >
            @if (theme.theme() === 'dark') {
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="4.5" />
                <path
                  d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"
                />
              </svg>
            } @else {
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
              </svg>
            }
          </button>
        </div>
      </div>
    </header>
    <main id="main" tabindex="-1">
      <router-outlet />
    </main>
    <footer class="site-footer">
      <p>{{ i18n.t('app.tagline') }}.</p>
      <p>
        Data:
        <a href="https://www.energy-charts.info" rel="noopener">Energy-Charts.info</a> (Fraunhofer
        ISE), <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener">CC BY 4.0</a> ·
        Bundesnetzagentur | <a href="https://www.smard.de" rel="noopener">SMARD.de</a>
      </p>
      <p>
        <a [href]="sourceCode" rel="noopener">{{ i18n.t('footer.code') }}</a> ·
        {{ i18n.t('footer.license') }}
      </p>
    </footer>
    <app-update-notice />
  `,
})
export class App {
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  protected readonly languages = LANGUAGES;
  protected readonly countries = COUNTRY_IDS;
  protected readonly sourceCode = 'https://github.com/Ash-oezstzzf/stromblick';
  protected countryKey = (id: string) => `country.${id}` as TranslationKey;

  constructor() {
    const document = inject(DOCUMENT);
    // Parallax: publish the scroll position as --sy (once per frame); the CSS moves the glows by a
    // fraction of it. Nothing moves for visitors who prefer reduced motion.
    afterNextRender(() => {
      const view = document.defaultView;
      if (!view || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const root = document.documentElement;
      let queued = false;
      const update = () => {
        queued = false;
        root.style.setProperty('--sy', String(Math.round(view.scrollY)));
      };
      view.addEventListener(
        'scroll',
        () => {
          if (!queued) {
            queued = true;
            view.requestAnimationFrame(update);
          }
        },
        { passive: true },
      );
      update();
    });
  }
}
