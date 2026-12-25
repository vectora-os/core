// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from './i18n/i18n';
import { LanguageMenu } from './language-menu/language-menu';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './auth/auth.service';
import { HARD_NAVIGATE } from './auth/hard-navigate';
import { ProjectTree } from './departments/project-tree';
import { TuiButton, TuiIcon, TuiRoot } from '@taiga-ui/core';
import { CommandPalette } from './command-palette/command-palette';
import { PageCommands } from './command-palette/page-commands';
import {
  isPaletteShortcut,
  isShortcutsKey,
  isSidebarKey,
} from './command-palette/shortcut';
import { VecTooltip, isTypingTarget } from '@vectora-os/ui';
import { NAV_GROUPS, type NavItem, sectionOf } from './navigation';
import { NewCommands } from './new-menu/new-commands';
import { NewMenu } from './new-menu/new-menu';
import { ShellState } from './shell-state';
import { ShortcutsPanel } from './shortcuts/shortcuts-panel';
import { ThemeService } from './theme';
import { ThemeMenu } from './theme-menu/theme-menu';

/** `true` when the deepest active route asks for no shell (sign-in, setup). */
function isBare(route: ActivatedRouteSnapshot): boolean {
  let current: ActivatedRouteSnapshot | null = route;
  while (current?.firstChild) current = current.firstChild;
  return current?.data['bare'] === true;
}

/** Longest a closing dialog stays in the DOM (Taiga's leave animation) before we stop waiting. */
const CLOSE_TIMEOUT_MS = 2000;

@Component({
  imports: [
    CommandPalette,
    LanguageMenu,
    NewMenu,
    ProjectTree,
    RouterLink,
    RouterOutlet,
    ShortcutsPanel,
    ThemeMenu,
    TuiButton,
    TuiIcon,
    TuiRoot,
    VecTooltip,
  ],
  selector: 'vec-root',
  templateUrl: './app.html',
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  styleUrl: './app.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly t = inject(I18n).t;

  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  protected readonly user = this.auth.user;
  /**
   * Shell or bare screen, decided after each navigation. `undefined` until the first one ends,
   * so the shell never flashes before the guard sends a signed-out visitor to sign-in.
   */
  protected readonly bare = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => isBare(this.router.routerState.snapshot.root)),
    ),
  );
  protected readonly signingOut = signal(false);
  /** Sign-out failed on the server: the session may still be valid, so the user is told. */
  protected readonly signOutFailed = signal(false);
  private readonly hardNavigate = inject(HARD_NAVIGATE);
  private readonly newCommands = inject(NewCommands);
  private readonly pageCommands = inject(PageCommands);
  protected readonly navGroups = NAV_GROUPS;
  protected readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  /** The breadcrumb: the section's group, the section, and whether the page is the section itself. */
  protected readonly section = computed(() => {
    const url = this.url();
    const item: NavItem | undefined = sectionOf(url);
    if (!item) return null;
    const group =
      NAV_GROUPS.find((g) => g.items.includes(item))?.titleKey ?? null;
    const exact = url.split(/[?#]/)[0].replace(/\/+$/, '') === `/${item.path}`;
    return { group, item, exact };
  });
  /** The first letter of the signed-in email, for the avatar. */
  protected readonly initial = computed(
    () => this.user()?.email.charAt(0).toUpperCase() ?? '',
  );

  protected readonly shell = inject(ShellState);
  private readonly sidebar = viewChild<ElementRef<HTMLElement>>('sidebar');
  private readonly sidebarToggle = viewChild('sidebarToggle', {
    read: ElementRef<HTMLElement>,
  });
  private readonly shortcuts = viewChild('shortcuts', {
    read: ElementRef<HTMLElement>,
  });
  private readonly main = viewChild<ElementRef<HTMLElement>>('main');

  /** The palette's code loads on first use (`@defer`), not with the initial bundle. */
  protected readonly paletteLoaded = signal(false);
  protected readonly paletteOpen = signal(false);

  /** Where focus was before the palette opened; Taiga loses it when the palette is reopened mid-close. */
  private returnFocus: HTMLElement | null = null;
  private restoreTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // Created with the shell, so `data-theme` follows the user's choice from the first render.
    inject(ThemeService);
    // The sidebar takes focus away with it: the button that brings it back gets it.
    effect(() => {
      if (!this.shell.sidebarCollapsed()) return;
      const sidebar = untracked(this.sidebar)?.nativeElement;
      if (sidebar?.contains(this.document.activeElement)) {
        untracked(this.sidebarToggle)?.nativeElement.focus();
      }
    });
    effect(() => {
      if (!this.paletteOpen()) {
        this.restoreFocusAfterClose();
      }
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.restoreTimer));
  }

  /** Focus goes back where it was, unless the user has moved it out of the panel since. */
  protected closeShortcuts(): void {
    const inside = this.shortcuts()?.nativeElement.contains(
      this.document.activeElement,
    );
    const before = this.shell.closeShortcuts();
    if (inside) (before ?? this.main()?.nativeElement)?.focus();
  }

  protected openPalette(): void {
    const active = this.document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== this.document.body &&
      !active.closest('tui-dialog')
    ) {
      this.returnFocus = active;
    }
    this.pageCommands.opened(active);
    this.paletteLoaded.set(true);
    this.paletteOpen.set(true);
  }

  /**
   * Ends the session on the server, then loads sign-in afresh so nothing of this session stays in
   * memory. If the server did not confirm, the user stays here and is told to try again.
   */
  protected async signOut(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    this.signOutFailed.set(false);
    try {
      await this.auth.signOut();
      this.hardNavigate('/sign-in');
    } catch {
      this.signOutFailed.set(true);
    } finally {
      this.signingOut.set(false);
    }
  }

  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (this.bare() !== false) return;
    if (!isPaletteShortcut(event)) {
      this.onPlainKey(event);
      return;
    }
    event.preventDefault();
    if (this.paletteOpen()) {
      this.paletteOpen.set(false);
    } else {
      this.openPalette();
    }
  }

  /**
   * `N` and a letter create something from any page, `?` lists the shortcuts, `[` puts the sidebar
   * away (docs/ux.md §1). The shell listens before the page does, so the letter after `N` is not the
   * page's own shortcut too.
   */
  private onPlainKey(event: KeyboardEvent): void {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      this.document.querySelector('tui-dialog, tui-dropdown')
    ) {
      return;
    }
    if (this.runPlainKey(event)) event.preventDefault();
  }

  private runPlainKey(event: KeyboardEvent): boolean {
    const open = this.shell.shortcutsOpen();
    if (isShortcutsKey(event) && !open) this.shell.openShortcuts();
    else if (open && (isShortcutsKey(event) || event.key === 'Escape')) {
      this.closeShortcuts();
    } else if (event.shiftKey) return false;
    else if (this.newCommands.onKey(event.code)) return true;
    else if (isSidebarKey(event)) this.shell.toggleSidebar();
    else return false;
    return true;
  }

  /**
   * Taiga's focus trap restores focus when the dialog leaves the DOM, after its animation. If the palette
   * was reopened and closed again meanwhile, the trap only knows `body`; put focus back where it was.
   */
  private restoreFocusAfterClose(): void {
    clearTimeout(this.restoreTimer);
    const deadline = Date.now() + CLOSE_TIMEOUT_MS;
    const check = () => {
      if (this.paletteOpen()) {
        return;
      }
      if (this.document.querySelector('tui-dialog') && Date.now() < deadline) {
        this.restoreTimer = setTimeout(check, 50);
        return;
      }
      const active = this.document.activeElement;
      if (
        (!active || active === this.document.body) &&
        this.returnFocus?.isConnected
      ) {
        this.returnFocus.focus();
      }
    };
    this.restoreTimer = setTimeout(check, 0);
  }
}
