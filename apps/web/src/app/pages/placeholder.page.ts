// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import type { PlainKey } from '@vectora-os/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';

/** Stands in for a module that has not shipped its screens yet. */
@Component({
  selector: 'vec-placeholder-page',
  template: `
    <h1 class="title">{{ title() }}</h1>
    <p class="text">{{ t('page.notBuilt') }}</p>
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
export class PlaceholderPage {
  protected readonly t = inject(I18n).t;
  /** Bound from the route's `data.section` (withComponentInputBinding). */
  readonly section = input<PlainKey | ''>('');
  protected readonly title = computed(() => {
    const key = this.section();
    return key === '' ? '' : this.t(key);
  });
}
