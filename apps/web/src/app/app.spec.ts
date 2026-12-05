// SPDX-License-Identifier: AGPL-3.0-only
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TUI_DARK_MODE, provideTaiga } from '@taiga-ui/core';
import type { CurrentUser } from '@vectora-os/contracts';
import { App } from './app';
import { appRoutes } from './app.routes';
import { AuthService } from './auth/auth.service';
import { HARD_NAVIGATE } from './auth/hard-navigate';
import { NAV_ITEMS } from './navigation';
import { ProjectsApi } from './projects/projects.api';

const ADMIN: CurrentUser = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'admin@example.test',
  instanceAdmin: true,
};

/** Stands in for the server session: signed in as ADMIN unless a test signs out. */
class FakeAuth {
  readonly current = signal<CurrentUser | null>(ADMIN);
  readonly user = this.current.asReadonly();
  readonly signOut = vi.fn(async () => this.current.set(null));
  session = async () => this.current();
  setupRequired = async () => false;
  sessionEnded = async () => true;
}

describe('App shell', () => {
  let auth: FakeAuth;
  let hardNavigate: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    localStorage.clear();
    auth = new FakeAuth();
    hardNavigate = vi.fn();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideTaiga(),
        provideRouter(appRoutes),
        { provide: AuthService, useValue: auth },
        // The shell's tests land on /projects; the page's own tests cover the API.
        { provide: ProjectsApi, useValue: { list: async () => [] } },
        { provide: HARD_NAVIGATE, useValue: hardNavigate },
      ],
    }).compileComponents();
  });

  async function render(url = '/projects') {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl(url);
    await fixture.whenStable();
    return {
      fixture,
      root: fixture.nativeElement as HTMLElement,
    };
  }

  it('renders the layout inside tui-root', async () => {
    const { root } = await render();
    expect(root.querySelector('tui-root')).not.toBeNull();
    expect(root.querySelector('header')).not.toBeNull();
    expect(root.querySelector('nav[aria-label="Main"]')).not.toBeNull();
    expect(root.querySelector('main#main')).not.toBeNull();
    expect(root.querySelector('a.skip-link')?.getAttribute('href')).toBe(
      '#main',
    );
    // The brand sits on the sidebar, which is dark in every theme: the dark-background mark.
    const logo = root.querySelector<HTMLImageElement>('aside a.brand img');
    expect(logo?.getAttribute('alt')).toBe('Vectora OS');
    expect(logo?.getAttribute('src')).toBe('assets/brand/vectora-mark.svg');
  });

  it('links every MVP module from the sidebar', async () => {
    const { root } = await render();
    const links = [
      ...root.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Main"] a'),
    ];
    expect(links.map((link) => link.textContent?.trim())).toEqual(
      NAV_ITEMS.map((item) => item.label),
    );
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      NAV_ITEMS.map((item) => `/${item.path}`),
    );
  });

  it('groups the sections under titled headings', async () => {
    const { root } = await render();
    const titles = [...root.querySelectorAll('nav[aria-label="Main"] h2')].map(
      (h) => h.textContent?.trim(),
    );
    expect(titles).toEqual(['Work', 'Knowledge', 'Agents']);
  });

  it('shows where the page is in the breadcrumb', async () => {
    const { root } = await render('/decisions');
    const crumbs = root.querySelector('nav[aria-label="Breadcrumb"]');
    expect(
      [...(crumbs?.querySelectorAll('li') ?? [])].map((li) =>
        li.textContent?.trim(),
      ),
    ).toEqual(['Knowledge', 'Decisions']);
    expect(crumbs?.querySelector('a')?.getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('toggles the theme and labels the button with the next action', async () => {
    const { fixture, root } = await render();
    const darkMode = TestBed.inject(TUI_DARK_MODE);
    const toggle = () =>
      root.querySelector<HTMLButtonElement>('.account button[tuiIconButton]');

    darkMode.set(false);
    await fixture.whenStable();
    expect(toggle()?.getAttribute('aria-label')).toBe('Switch to dark theme');

    toggle()?.click();
    await fixture.whenStable();
    expect(darkMode()).toBe(true);
    expect(localStorage.getItem('tuiDark')).toBe('true');
    expect(toggle()?.getAttribute('aria-label')).toBe('Switch to light theme');
  });

  it('opens the command palette with Ctrl+K', async () => {
    const { fixture } = await render();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
    );
    await fixture.whenStable();
    expect(document.querySelector('tui-dialog')).not.toBeNull();
    expect(document.querySelector('tui-dialog input[tuiInput]')).not.toBeNull();
  });

  it('shows who is signed in and reloads into sign-in after signing out', async () => {
    const { fixture, root } = await render();
    expect(root.querySelector('.account .user')?.textContent?.trim()).toBe(
      `Signed in as ${ADMIN.email}`,
    );
    root
      .querySelector<HTMLButtonElement>(
        '.account button[aria-label="Sign out"]',
      )
      ?.click();
    await vi.waitFor(() =>
      expect(hardNavigate).toHaveBeenCalledWith('/sign-in'),
    );
    await fixture.whenStable();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('stays in the shell and says so when sign-out fails', async () => {
    auth.signOut.mockRejectedValueOnce(new Error('offline'));
    const { fixture, root } = await render();
    root
      .querySelector<HTMLButtonElement>(
        '.account button[aria-label="Sign out"]',
      )
      ?.click();
    await vi.waitFor(() =>
      expect(root.querySelector('[role="alert"]')?.textContent).toContain(
        'still signed in',
      ),
    );
    await fixture.whenStable();
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(root.querySelector('nav[aria-label="Main"]')).not.toBeNull();
  });

  it('sends a signed-out visitor to sign-in, keeping the page to return to', async () => {
    auth.current.set(null);
    const { root } = await render('/issues');
    expect(TestBed.inject(Router).url).toBe('/sign-in?next=%2Fissues');
    expect(root.querySelector('nav[aria-label="Main"]')).toBeNull();
  });

  it('shows no shell and no palette on the bare screens', async () => {
    auth.current.set(null);
    const { fixture, root } = await render('/sign-in');
    expect(root.querySelector('header')).toBeNull();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
    );
    await fixture.whenStable();
    expect(document.querySelector('tui-dialog')).toBeNull();
  });
});
