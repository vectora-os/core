// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import type { IssueStatusRef } from '@vectora-os/contracts';
import { STATUS_ICON } from './issue-display';

/**
 * A status as people see it everywhere (docs/ux.md §3, VX-131): the icon of its type, tinted by its
 * colour token, and its name. Colour is never the only cue: the icon's shape follows the type, and
 * the name says the rest. Pickers use it for their options and for the picked value.
 */
@Component({
  selector: 'vec-status-label',
  imports: [TuiIcon],
  template: `<tui-icon
      aria-hidden="true"
      class="status-label-icon"
      [class]="'status-label-icon status_' + status().color"
      [icon]="icon()"
    /><span class="status-label-name">{{ status().name }}</span>`,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      min-inline-size: 0;
    }

    .status-label-icon {
      flex: none;
      inline-size: 1rem;
      block-size: 1rem;
    }

    .status-label-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .status_neutral {
      color: var(--color-text-muted);
    }

    .status_info {
      color: var(--color-info);
    }

    .status_warning {
      color: var(--color-warning);
    }

    .status_success {
      color: var(--color-success);
    }

    .status_danger {
      color: var(--color-danger);
    }

    .status_accent {
      color: var(--color-indicator);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusLabel {
  readonly status =
    input.required<Pick<IssueStatusRef, 'name' | 'type' | 'color'>>();
  protected readonly icon = computed(() => STATUS_ICON[this.status().type]);
}
