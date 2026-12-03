import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { I18nService } from './core/i18n/i18n.service';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card not-found">
      <h1>{{ i18n.t('notFound.heading') }}</h1>
      <p>{{ i18n.t('notFound.body') }}</p>
      <a class="button" routerLink="/">{{ i18n.t('notFound.back') }}</a>
    </section>
  `,
})
export class NotFoundPage {
  protected readonly i18n = inject(I18nService);

  constructor() {
    inject(Title).setTitle(this.i18n.t('title.notFound'));
  }
}
