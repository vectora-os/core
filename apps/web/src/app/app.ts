// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './auth/auth.service';
import { HARD_NAVIGATE } from './auth/hard-navigate';
import { TUI_DARK_MODE, TuiButton, TuiIcon, TuiRoot } from '@taiga-ui/core';
import { CommandPalette } from './command-palette/command-palette';
import { isPaletteShortcut } from './command-palette/shortcut';
import { NAV_GROUPS, type NavItem, sectionOf } from './navigation';
import { themeName } from '@vectora-os/ui';
import { storedThemeFamily } from './theme';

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
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TuiButton,
    TuiIcon,
    TuiRoot,
  ],
  selector: 'vec-root',
  templateUrl: './app.html',
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  styleUrl: './app.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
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
  protected readonly navGroups = NAV_GROUPS;
  private readonly url = toSignal(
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
    const group = NAV_GROUPS.find((g) => g.items.includes(item))?.title ?? null;
    const exact = url.split(/[?#]/)[0].replace(/\/+$/, '') === `/${item.path}`;
    return { group, item, exact };
  });
  /** The first letter of the signed-in email, for the avatar. */
  protected readonly initial = computed(
    () => this.user()?.email.charAt(0).toUpperCase() ?? '',
  );
  /** Follows the OS until the user picks a theme; the choice is kept in localStorage (`tuiDark`). */
  protected readonly darkMode = inject(TUI_DARK_MODE);
  /** The colour family of the theme (`styles/tokens.css` in packages/ui); a picker comes with VX-116. */
  private readonly themeFamily = storedThemeFamily(this.document.defaultView);

  /** The palette's code loads on first use (`@defer`), not with the initial bundle. */
  protected readonly paletteLoaded = signal(false);
  protected readonly paletteOpen = signal(false);

  /** Where focus was before the palette opened; Taiga loses it when the palette is reopened mid-close. */
  private returnFocus: HTMLElement | null = null;
  private restoreTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      this.document.documentElement.dataset['theme'] = themeName(
        this.themeFamily,
        this.darkMode(),
      );
    });
    effect(() => {
      if (!this.paletteOpen()) {
        this.restoreFocusAfterClose();
      }
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.restoreTimer));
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
    if (this.bare() !== false || !isPaletteShortcut(event)) {
      return;
    }
    event.preventDefault();
    if (this.paletteOpen()) {
      this.paletteOpen.set(false);
    } else {
      this.openPalette();
    }
  }

  protected toggleTheme(): void {
    this.darkMode.set(!this.darkMode());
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
