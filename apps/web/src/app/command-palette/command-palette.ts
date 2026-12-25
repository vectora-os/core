// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { LOCALES, LOCALE_NAMES } from '@vectora-os/i18n';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { TuiDataList, TuiDialog, TuiIcon } from '@taiga-ui/core';
import { THEME_FAMILIES } from '@vectora-os/ui';
import { NAV_ITEMS } from '../navigation';
import { NewCommands } from '../new-menu/new-commands';
import {
  FAMILY_LABELS,
  MODE_LABELS,
  THEME_MODES,
  ThemeService,
} from '../theme';
import { filterCommands, type PaletteCommand } from './commands';
import { type CommandSubject, PageCommands } from './page-commands';

/**
 * A dialog that filters commands as you type. Enter runs the first match, the arrow keys move through
 * the list, Escape closes it (Taiga's dialog traps focus and restores it on close). The shell opens it
 * (Ctrl/Cmd+K or the header button) and loads it lazily on first use.
 */
@Component({
  selector: 'vec-command-palette',
  imports: [TuiDataList, TuiDialog, TuiIcon],
  templateUrl: './command-palette.html',
  styleUrl: './command-palette.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandPalette {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeService);
  private readonly injector = inject(Injector);
  private readonly app = inject(ApplicationRef);
  // The dialog content is this component's template rendered through Taiga's portal; queries see it.
  private readonly queryInput =
    viewChild<ElementRef<HTMLInputElement>>('queryInput');
  private readonly list = viewChild('list', { read: ElementRef });

  readonly open = model(false);
  protected readonly query = signal('');

  private readonly pageCommands = inject(PageCommands);
  private readonly newCommands = inject(NewCommands);

  /** What the palette was opened on; Backspace in the empty field lets it go. */
  protected readonly subject = signal<CommandSubject | null>(null);

  private readonly commands = computed<readonly PaletteCommand[]>(() => [
    ...(this.subject()?.commands ?? []),
    ...this.pageCommands.commands(),
    // The page's own "New …" is above already, with its own key.
    ...this.newCommands
      .commands()
      .filter(
        ({ id }) => !this.pageCommands.commands().some((c) => c.id === id),
      ),
    ...NAV_ITEMS.map((item) => ({
      id: `go:${item.path}`,
      label: this.t('palette.goTo', { section: this.t(item.labelKey) }),
      icon: item.icon,
      run: () => void this.router.navigate(['/', item.path]),
    })),
    {
      id: 'theme:toggle',
      label: this.theme.dark()
        ? this.t('palette.toLight')
        : this.t('palette.toDark'),
      icon: this.theme.dark() ? '@tui.sun' : '@tui.moon',
      run: () => this.theme.toggleDark(),
    },
    ...THEME_FAMILIES.filter((family) => family !== this.theme.family()).map(
      (family) => ({
        id: `theme:family:${family}`,
        label: this.t('palette.family', {
          family: this.t(FAMILY_LABELS[family]),
        }),
        icon: '@tui.palette',
        run: () => this.theme.setFamily(family),
      }),
    ),
    ...THEME_MODES.filter((mode) => mode !== this.theme.mode()).map((mode) => ({
      id: `theme:mode:${mode}`,
      label: this.t('palette.mode', { mode: this.t(MODE_LABELS[mode]) }),
      icon:
        mode === 'dark'
          ? '@tui.moon'
          : mode === 'light'
            ? '@tui.sun'
            : '@tui.monitor',
      run: () => this.theme.setMode(mode),
    })),
    ...LOCALES.filter((locale) => locale !== this.i18n.locale()).map(
      (locale) => ({
        id: `language:${locale}`,
        label: this.t('palette.language', { language: LOCALE_NAMES[locale] }),
        icon: '@tui.languages',
        run: () => void this.i18n.setLocale(locale),
      }),
    ),
  ]);

  protected readonly matches = computed(() =>
    filterCommands(this.commands(), this.query()),
  );

  constructor() {
    // A fresh query and a focused field every time the palette opens.
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.query.set('');
          this.subject.set(this.pageCommands.subject());
          this.focusQueryOnOpen();
        });
      }
    });
  }

  /**
   * Taiga's focus trap focuses the dialog itself in a microtask once it is created; this runs after
   * it. Unlike `tuiAutoFocus`, which waits for the enter animation, it never pulls focus back from an
   * option the user already reached with the arrow keys.
   */
  private focusQueryOnOpen(): void {
    afterNextRender(
      () =>
        queueMicrotask(() => {
          const list = this.list()?.nativeElement as HTMLElement | undefined;
          if (!list?.contains(list.ownerDocument.activeElement)) {
            this.queryInput()?.nativeElement.focus();
          }
        }),
      { injector: this.injector },
    );
  }

  /** One key only: the attribute has no way to say "N, then I". */
  protected ariaKey(command: PaletteCommand): string | null {
    const key = command.shortcut;
    return key && !key.includes(' ') ? key.toLowerCase() : null;
  }

  protected onBackspace(): void {
    if (this.query() === '') this.forgetSubject();
  }

  protected forgetSubject(): void {
    this.subject.set(null);
    this.queryInput()?.nativeElement.focus();
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected onEnter(event: Event): void {
    // Enter that confirms an IME composition must not run a command.
    if ((event as KeyboardEvent).isComposing) {
      return;
    }
    const [first] = this.matches();
    if (first) {
      this.run(first);
    }
  }

  protected focusList(): void {
    // ↓ right after typing: the list on screen is still the one before it, and its options are about
    // to go, focus with them. Render first.
    this.app.tick();
    const list = this.list()?.nativeElement as HTMLElement | undefined;
    list?.querySelector<HTMLElement>('[tuiOption]')?.focus();
  }

  protected run(command: PaletteCommand): void {
    this.open.set(false);
    command.run();
  }
}
