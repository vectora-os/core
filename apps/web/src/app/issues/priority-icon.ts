// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import type { IssuePriority } from '@vectora-os/contracts';

/** How many of the three bars a priority fills. */
const LEVEL: Record<Exclude<IssuePriority, 'urgent' | 'none'>, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * A priority's icon (docs/ux.md §3): three bars, as many filled as the priority is high; urgent is a
 * filled square with "!", none is three dashes. Drawn centred in a 16 px square, so it lines up with
 * the text beside it, and coloured by the priority tokens of packages/ui. Decorative: the priority's
 * name is always written next to it.
 */
@Component({
  selector: 'vec-priority-icon',
  template: `
    <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16">
      @switch (priority()) {
        @case ('urgent') {
          <path
            fill-rule="evenodd"
            d="M4 1.5h8A2.5 2.5 0 0 1 14.5 4v8a2.5 2.5 0 0 1-2.5 2.5H4A2.5 2.5 0 0 1 1.5 12V4A2.5 2.5 0 0 1 4 1.5ZM7 4h2v5H7Zm0 6.5h2v2H7Z"
          />
        }
        @case ('none') {
          <rect class="off" x="1.5" y="7.25" width="3" height="1.5" rx="0.75" />
          <rect class="off" x="6.5" y="7.25" width="3" height="1.5" rx="0.75" />
          <rect
            class="off"
            x="11.5"
            y="7.25"
            width="3"
            height="1.5"
            rx="0.75"
          />
        }
        @default {
          <rect
            [class.off]="level() < 1"
            x="1.5"
            y="9"
            width="3"
            height="4.5"
            rx="1"
          />
          <rect
            [class.off]="level() < 2"
            x="6.5"
            y="6"
            width="3"
            height="7.5"
            rx="1"
          />
          <rect
            [class.off]="level() < 3"
            x="11.5"
            y="2.5"
            width="3"
            height="11"
            rx="1"
          />
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      inline-size: 1rem;
      block-size: 1rem;
      color: var(--color-priority-low);
    }

    :host(.priority_urgent) {
      color: var(--color-priority-urgent);
    }

    :host(.priority_high) {
      color: var(--color-priority-high);
    }

    :host(.priority_medium) {
      color: var(--color-priority-medium);
    }

    svg {
      inline-size: 100%;
      block-size: 100%;
      fill: currentColor;
    }

    // Bars above the level: the same colour, faint, so the scale still reads as three steps.
    .off {
      opacity: 0.35;
    }
  `,
  host: { '[class]': "'priority_' + priority()" },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PriorityIcon {
  readonly priority = input.required<IssuePriority>();
  protected readonly level = computed(() => {
    const p = this.priority();
    return p === 'urgent' || p === 'none' ? 0 : LEVEL[p];
  });
}
