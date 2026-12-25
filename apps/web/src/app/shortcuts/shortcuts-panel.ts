// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { I18n } from '../i18n/i18n';
import { sectionsFor } from './shortcuts';

/**
 * The shortcuts, beside the page and not over it: the page stays usable, so a key can be tried while
 * reading (VX-161). The field takes focus; Escape closes, and the shell gives focus back.
 */
@Component({
  selector: 'vec-shortcuts-panel',
  imports: [TuiButton],
  template: `
    <section class="panel" aria-labelledby="shortcuts-title">
      <div class="head">
        <h2 class="title" id="shortcuts-title">{{ t('shortcuts.title') }}</h2>
        <button
          appearance="flat-grayscale"
          iconStart="@tui.x"
          size="s"
          tuiIconButton
          type="button"
          [attr.aria-label]="t('shortcuts.close')"
          (click)="closed.emit()"
        ></button>
      </div>
      <input
        #field
        autocomplete="off"
        class="field"
        type="search"
        [attr.aria-label]="t('shortcuts.search')"
        [placeholder]="t('shortcuts.search')"
        [value]="query()"
        (input)="onQuery($event)"
      />
      <!-- Focusable, so the keyboard scrolls it (WCAG 2.1.1). -->
      <div
        class="sections"
        role="group"
        tabindex="0"
        [attr.aria-labelledby]="'shortcuts-title'"
      >
        @for (section of sections(); track section.title) {
          <h3 class="section-title">{{ section.title }}</h3>
          <ul class="list">
            @for (shortcut of section.shortcuts; track shortcut.label) {
              <li class="row">
                <span>{{ shortcut.label }}</span>&ngsp;
                <span class="keys">
                  @for (key of shortcut.keys; track key) {
                    <kbd class="key">{{ key }}</kbd>&ngsp;
                  }
                </span>
              </li>
            }
          </ul>
        }
      </div>
      <p class="nothing" role="status">
        @if (sections().length === 0) {
          {{ t('palette.nothing', { query: query().trim() }) }}
        }
      </p>
    </section>
  `,
  styleUrl: './shortcuts-panel.less',
  host: { '(keydown.escape)': 'onEscape($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShortcutsPanel {
  protected readonly t = inject(I18n).t;
  private readonly field =
    viewChild.required<ElementRef<HTMLInputElement>>('field');

  /** The page on screen: its shortcuts come first. */
  readonly url = input.required<string>();
  readonly closed = output<void>();

  protected readonly query = signal('');
  /** Every word has to be in the name of the shortcut, its keys or its section. */
  protected readonly sections = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return sectionsFor(this.url())
      .map((section) => {
        const title = this.t(section.title);
        return {
          title,
          shortcuts: section.shortcuts
            .map(({ label, keys }) => ({ label: this.t(label), keys }))
            .filter(({ label, keys }) => {
              const text = [title, label, ...keys].join(' ').toLowerCase();
              return words.every((word) => text.includes(word));
            }),
        };
      })
      .filter((section) => section.shortcuts.length > 0);
  });

  constructor() {
    afterNextRender(() => this.field().nativeElement.focus());
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected onEscape(event: Event): void {
    // Only the panel closes; a selection in the list behind it stays.
    event.preventDefault();
    event.stopPropagation();
    this.closed.emit();
  }
}
