// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TuiButton, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { I18n } from '../i18n/i18n';
import { PickerField } from '../picker/picker';

/** Something that can be linked. */
export interface LinkTarget {
  readonly key: string;
  readonly title: string;
}

/** A kind of link to choose in "Mark as", with the letter that picks it after M on the page. */
export interface LinkKind {
  readonly id: string;
  readonly label: string;
  readonly letter?: string;
}

/** How long typing must pause before a search. */
export const SEARCH_DELAY_MS = 200;
const SHOWN = 8;

let popovers = 0;

/**
 * Linking an issue or a document from one search (docs/ux.md, as in Linear): the "+" of a block
 * opens a popover with a field that finds by words of the title or by the key; ↑ ↓ choose, Enter or a
 * click links, and Enter on a key that the list does not show links by that key. With `kinds`, "Mark
 * as" above the field is a menu of the kind of link. Escape closes the menu, then the popover, and
 * gives focus back to "+". Whoever uses it does the linking and answers with `done()` or `refuse()`.
 */
@Component({
  selector: 'vec-link-popover',
  imports: [PickerField, TuiButton, TuiDropdown, TuiIcon],
  template: `
    <button
      #trigger
      appearance="flat-grayscale"
      class="add-toggle"
      iconStart="@tui.plus"
      size="xs"
      tuiDropdownRole="dialog"
      tuiIconButton
      type="button"
      [attr.aria-expanded]="open()"
      [attr.aria-keyshortcuts]="shortcut().toLowerCase()"
      [attr.aria-label]="label()"
      [attr.title]="t('links.shortcut', { name: label(), key: shortcut() })"
      [tuiDropdown]="menu"
      [tuiDropdownOpen]="open()"
      (tuiDropdownOpenChange)="setOpen($event)"
    ></button>
    <ng-template #menu>
      <div class="popover" role="group" (keydown)="onKey($event)">
        @if (kinds(); as list) {
          <div class="kind">
            <span class="kind-label" [id]="id + '-mark'">{{
              t('links.markAs')
            }}</span>
            <button
              aria-haspopup="menu"
              class="kind-button"
              type="button"
              [attr.aria-controls]="id + '-kinds'"
              [attr.aria-expanded]="kindsOpen()"
              [attr.aria-labelledby]="id + '-mark ' + id + '-kind'"
              (click)="setKindsOpen(!kindsOpen())"
            >
              <span [id]="id + '-kind'">{{ kindLabel() }}</span>
              <tui-icon
                aria-hidden="true"
                class="kind-chevron"
                icon="@tui.chevron-down"
              />
            </button>
          </div>
          @if (kindsOpen()) {
            <ul
              class="kinds"
              role="menu"
              tabindex="-1"
              [attr.aria-label]="t('links.markAs')"
              [id]="id + '-kinds'"
              (keydown)="onMenuKey($event)"
            >
              @for (k of list; track k.id) {
                <li
                  class="kind-item"
                  role="menuitemradio"
                  tabindex="-1"
                  [attr.aria-checked]="k.id === kind()"
                  [attr.aria-keyshortcuts]="
                    k.letter ? 'm ' + k.letter.toLowerCase() : null
                  "
                  (click)="pickKind(k.id)"
                  (keydown.enter)="$event.preventDefault(); pickKind(k.id)"
                  (keydown.space)="$event.preventDefault(); pickKind(k.id)"
                >
                  <span class="kind-name">{{ k.label }}</span>
                  @if (k.id === kind()) {
                    <tui-icon
                      aria-hidden="true"
                      class="check"
                      icon="@tui.check"
                    />
                  }
                  @if (k.letter) {
                    <span aria-hidden="true" class="keys"
                      ><kbd>M</kbd><kbd>{{ k.letter }}</kbd></span
                    >
                  }
                </li>
              }
            </ul>
          }
        }
        <div class="search">
          <input
            aria-autocomplete="list"
            autocomplete="off"
            class="field"
            role="combobox"
            type="text"
            aria-expanded="true"
            [vecPickerField]="label()"
            [attr.aria-activedescendant]="activeId()"
            [attr.aria-controls]="id + '-list'"
            [attr.aria-describedby]="error() ? id + '-error' : null"
            [attr.aria-invalid]="error() ? true : null"
            [attr.aria-label]="placeholder()"
            [placeholder]="placeholder()"
            [value]="query()"
            (input)="onInput($any($event.target).value)"
          />
        </div>
        <ul
          class="options"
          role="listbox"
          [attr.aria-busy]="items() === null"
          [attr.aria-label]="label()"
          [id]="id + '-list'"
        >
          @for (item of items() ?? []; track item.key; let i = $index) {
            <li
              class="option"
              role="option"
              tabindex="-1"
              [attr.aria-selected]="i === active()"
              [class.option_active]="i === active()"
              [id]="id + '-' + i"
              (click)="pick(item.key)"
              (keydown.enter)="pick(item.key)"
              (mousedown)="$event.preventDefault()"
              (mousemove)="active.set(i)"
            >
              <span class="key">{{ item.key }}</span>
              <span class="title">{{ item.title }}</span>
            </li>
          } @empty {
            <li class="empty" role="presentation">
              {{ items() === null ? t('links.searching') : t('links.nothing') }}
            </li>
          }
        </ul>
        @if (error(); as message) {
          <p class="error" role="alert" [id]="id + '-error'">{{ message }}</p>
        }
        <p aria-hidden="true" class="hints">
          <kbd>↑</kbd><kbd>↓</kbd>{{ t('hint.choose') }} <kbd>Enter</kbd
          >{{ submitLabel() }} <kbd>Esc</kbd>{{ t('hint.close') }}
        </p>
      </div>
    </ng-template>
  `,
  styleUrl: './link-popover.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkPopover {
  protected readonly t = inject(I18n).t;
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly trigger =
    viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

  /** What the "+" does ("Add a relation"); the popover and its list are named after it. */
  readonly label = input.required<string>();
  /** The key that opens it from the page, shown on "+". */
  readonly shortcut = input.required<string>();
  readonly placeholder = input.required<string>();
  /** What Enter does, in the hints ("add", "link"). */
  readonly submitLabel = input.required<string>();
  readonly busy = input(false);
  /** What matches the words; the newest ones when there are none. */
  readonly search =
    input.required<(text: string) => Promise<readonly LinkTarget[]>>();
  /** The kinds of link to choose from in "Mark as"; none, no menu. */
  readonly kinds = input<readonly LinkKind[] | null>(null);
  readonly kind = model('');
  /** The key to link: chosen in the list, or typed; empty if nothing was entered. */
  readonly chosen = output<string>();

  protected readonly id = `link-${++popovers}`;
  protected readonly open = signal(false);
  protected readonly kindsOpen = signal(false);
  protected readonly query = signal('');
  /** `null` while a search runs. */
  protected readonly items = signal<readonly LinkTarget[] | null>(null);
  protected readonly active = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly kindLabel = computed(
    () => this.kinds()?.find((k) => k.id === this.kind())?.label ?? '',
  );
  protected readonly activeId = computed(() =>
    (this.items()?.length ?? 0) > 0 ? `${this.id}-${this.active()}` : null,
  );

  private searches = 0;
  private unwatch: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.unwatch?.();
    });
  }

  /** Opens it with the field focused, as the block's key does; `kind` first, when given. */
  openMenu(kind?: string): void {
    if (kind) this.kind.set(kind);
    this.setOpen(true);
  }

  /** Linked: the popover closes and focus goes back to "+". */
  done(): void {
    this.close();
  }

  /** Says why it could not link, at the field, which keeps what was typed. */
  refuse(message: string): void {
    this.error.set(message);
    this.focusField();
  }

  protected setOpen(open: boolean): void {
    const was = this.open();
    this.open.set(open);
    this.kindsOpen.set(false);
    this.unwatch?.();
    this.unwatch = undefined;
    if (!open) {
      // Closed by Escape or a click outside: focus left with the popover comes back to "+".
      const focused = this.document.activeElement;
      if (
        was &&
        (!focused ||
          focused === this.document.body ||
          focused.closest('tui-dropdown'))
      ) {
        this.close();
      }
      return;
    }
    this.query.set('');
    this.error.set(null);
    this.find('');
  }

  protected onInput(text: string): void {
    this.query.set(text);
    this.error.set(null);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.find(text), SEARCH_DELAY_MS);
  }

  /**
   * "Mark as" opens in the popover. While it is open, Escape is its own: a close watcher made after
   * the popover's is asked first (Taiga closes the popover on Escape through one of its own).
   */
  protected setKindsOpen(open: boolean): void {
    this.kindsOpen.set(open);
    this.unwatch?.();
    this.unwatch = undefined;
    if (!open) {
      this.focusKindButton();
      return;
    }
    const view = this.document.defaultView;
    if (view) this.unwatch = watchEscape(view, () => this.setKindsOpen(false));
    afterNextRender(
      () => {
        const items = this.menuItems();
        (
          items.find((i) => i.getAttribute('aria-checked') === 'true') ??
          items[0]
        )?.focus();
      },
      { injector: this.injector },
    );
  }

  protected pickKind(id: string): void {
    this.kind.set(id);
    this.kindsOpen.set(false);
    this.unwatch?.();
    this.unwatch = undefined;
    this.focusField();
  }

  protected pick(key: string): void {
    if (this.busy()) return;
    this.chosen.emit(key);
  }

  protected onKey(event: KeyboardEvent): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const count = this.items()?.length ?? 0;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.update((i) => (i + step + count) % count);
      this.scrollToActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // A key typed in full links that issue, whatever the list shows.
      const typed = this.query().trim();
      const item = this.items()?.[this.active()];
      const exact = this.items()?.find(
        (i) => i.key.toLowerCase() === typed.toLowerCase(),
      );
      this.pick(
        exact?.key ?? (item && !looksLikeKey(typed) ? item.key : typed),
      );
    }
  }

  /** ↑ ↓ Home End move in the "Mark as" menu. */
  protected onMenuKey(event: KeyboardEvent): void {
    const items = this.menuItems();
    const at = items.indexOf(event.target as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  }

  private menuItems(): HTMLElement[] {
    return [
      ...this.document.querySelectorAll<HTMLElement>(
        `#${this.id}-kinds [role="menuitemradio"]`,
      ),
    ];
  }

  private close(): void {
    this.open.set(false);
    this.kindsOpen.set(false);
    this.unwatch?.();
    this.unwatch = undefined;
    // Unless it opened again meanwhile (Taiga may report a close and an open for one click).
    afterNextRender(
      () => {
        if (!this.open()) this.trigger().nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  private focusField(): void {
    afterNextRender(
      () =>
        this.document
          .querySelector<HTMLInputElement>(
            `input[aria-controls="${this.id}-list"]`,
          )
          ?.focus(),
      { injector: this.injector },
    );
  }

  private focusKindButton(): void {
    afterNextRender(
      () =>
        this.document
          .querySelector<HTMLElement>(`[aria-controls="${this.id}-kinds"]`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  private async find(text: string): Promise<void> {
    const search = ++this.searches;
    this.items.set(null);
    const found = await this.search()(text.trim()).catch(() => []);
    if (search !== this.searches) return;
    this.items.set(found.slice(0, SHOWN));
    this.active.set(0);
  }

  private scrollToActive(): void {
    afterNextRender(
      () =>
        this.document
          .getElementById(`${this.id}-${this.active()}`)
          // Not in every environment (tests): scrolling is a nicety.
          ?.scrollIntoView?.({ block: 'nearest' }),
      { injector: this.injector },
    );
  }
}

/** "VX-12", "vx-doc-7": a key, which Enter links as typed. */
function looksLikeKey(text: string): boolean {
  return /^[a-z][a-z0-9]*(-[a-z]+)?-\d+$/i.test(text);
}

/** The browser's close watcher, where there is one (Chrome, Edge). */
interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy(): void;
}

/**
 * Takes the next Escape before anything opened earlier: a close watcher, which the browser asks
 * newest first; without one, a listener on the window in the capture phase, which runs before the
 * document's. Returns how to stop.
 */
function watchEscape(view: Window, onEscape: () => void): () => void {
  const Watcher = (
    view as unknown as { CloseWatcher?: new () => CloseWatcherLike }
  ).CloseWatcher;
  if (Watcher) {
    const watcher = new Watcher();
    watcher.onclose = onEscape;
    return () => {
      watcher.onclose = null;
      watcher.destroy();
    };
  }
  const listener = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onEscape();
  };
  view.addEventListener('keydown', listener, { capture: true });
  return () => view.removeEventListener('keydown', listener, { capture: true });
}
