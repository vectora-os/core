// SPDX-License-Identifier: AGPL-3.0-only
import { DestroyRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  Router,
  provideRouter,
  withComponentInputBinding,
} from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import type { CurrentUser } from '@vectora-os/contracts';
import { en } from '@vectora-os/i18n';
import { App } from './app';
import { appRoutes } from './app.routes';
import { AuthService } from './auth/auth.service';
import { HARD_NAVIGATE } from './auth/hard-navigate';
import { DepartmentsApi } from './departments/departments.api';
import { PageCommands } from './command-palette/page-commands';
import { IssuesApi } from './issues/issues.api';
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
        provideRouter(
          appRoutes,
          withComponentInputBinding({ queryParams: false }),
        ),
        { provide: AuthService, useValue: auth },
        // The shell's tests land on /projects; the page's own tests cover the API.
        { provide: ProjectsApi, useValue: { list: async () => [] } },
        { provide: DepartmentsApi, useValue: { list: async () => [] } },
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
    // The mark is drawn as a mask in the sidebar's colour; the link keeps its accessible name.
    const logo = root.querySelector('aside a.brand [role="img"]');
    expect(logo?.getAttribute('aria-label')).toBe('Vectora OS');
  });

  it('links every MVP module from the sidebar', async () => {
    const { root } = await render();
    const links = [
      ...root.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Main"] a'),
    ];
    expect(links.map((link) => link.textContent?.trim())).toEqual(
      NAV_ITEMS.map((item) => en[item.labelKey]),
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

  it('files the issues of a project under Issues in the sidebar and the breadcrumb', async () => {
    TestBed.overrideProvider(ProjectsApi, {
      useValue: {
        get: async () => ({
          id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
          key: 'VX',
          name: 'Vectora',
          description: '',
          version: 1,
          updatedAt: '2026-12-04T09:00:00.000Z',
        }),
        people: async () => [],
        list: async () => [],
      },
    });
    TestBed.overrideProvider(IssuesApi, {
      useValue: { list: async () => ({ issues: [], nextBefore: null }) },
    });
    const { root } = await render('/projects/VX/issues');
    const current = root.querySelectorAll(
      'nav[aria-label="Main"] a[aria-current="page"]',
    );
    expect([...current].map((a) => a.textContent?.trim())).toEqual(['Issues']);
    const crumbs = root.querySelector('nav[aria-label="Breadcrumb"]');
    expect(
      [...(crumbs?.querySelectorAll('li') ?? [])].map((li) =>
        li.textContent?.trim(),
      ),
    ).toEqual(['Work', 'Issues']);
  });

  it('lists the commands of the page first in the palette, with their key', async () => {
    const { fixture } = await render();
    TestBed.inject(PageCommands).register(
      signal([
        {
          id: 'test:new',
          label: 'New thing',
          icon: '@tui.plus',
          shortcut: 'C',
          run: () => undefined,
        },
      ]),
      TestBed.inject(DestroyRef),
    );
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
    );
    await fixture.whenStable();
    const first = document.querySelector('tui-dialog [tuiOption]');
    expect(first?.textContent).toContain('New thing');
    expect(first?.querySelector('kbd')?.textContent).toBe('C');
    expect(first?.getAttribute('aria-keyshortcuts')).toBe('c');
  });

  it('offers the theme picker in the account area', async () => {
    const { root } = await render();
    expect(
      root.querySelector('.account vec-theme-menu button[aria-label="Theme"]'),
    ).not.toBeNull();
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
