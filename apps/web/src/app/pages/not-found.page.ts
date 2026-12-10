// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiLink } from '@taiga-ui/core';

@Component({
  selector: 'vec-not-found-page',
  imports: [RouterLink, TuiLink],
  template: `
    <h1 class="title">{{ t('page.notFoundTitle') }}</h1>
    <p class="text">
      {{ t('page.notFoundText') }}
      <a routerLink="/" tuiLink>{{ t('page.goToProjects') }}</a>
    </p>
  `,
  styles: `
    .title {
      margin: 0 0 0.5rem;
      font: var(--tui-typography-heading-h3);
    }

    .text {
      margin: 0;
      font: var(--tui-typography-body-l);
      color: var(--tui-text-secondary);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotFoundPage {
  protected readonly t = inject(I18n).t;
}
