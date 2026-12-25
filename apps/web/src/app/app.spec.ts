// SPDX-License-Identifier: AGPL-3.0-only
import { type Observable, Subject, of, throwError } from 'rxjs';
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
import { SHORTCUTS } from './shortcuts/shortcuts';
import { type Found, PaletteSearch } from './command-palette/palette-search';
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
  let find: ReturnType<typeof vi.fn<(text: string) => Observable<Found>>>;

  beforeEach(async () => {
    localStorage.clear();
    auth = new FakeAuth();
    hardNavigate = vi.fn();
    find = vi.fn(() => of({ issues: [], documents: [] }));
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
        { provide: PaletteSearch, useValue: { find } },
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
      useValue: {
        list: async () => ({ issues: [], nextBefore: null }),
        counts: async () => null,
      },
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

  it('says what the palette is about, until Backspace in the empty field', async () => {
    const { fixture } = await render();
    const change = vi.fn();
    const pages = TestBed.inject(PageCommands);
    pages.registerSubject(
      (focused) =>
        focused?.id === 'row'
          ? {
              key: 'VX-1',
              title: 'Fix login',
              commands: [
                { id: 'x', label: 'Change it', icon: '@tui.x', run: change },
              ],
            }
          : null,
      TestBed.inject(DestroyRef),
    );
    const openPalette = async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
      );
      await fixture.whenStable();
    };
    const dialog = () => document.querySelector('tui-dialog');
    const field = () =>
      dialog()?.querySelector<HTMLInputElement>('.query-field');
    const press = async (key: string) => {
      field()?.dispatchEvent(new KeyboardEvent('keydown', { key }));
      await fixture.whenStable();
    };
    const first = () =>
      dialog()?.querySelector('[tuiOption]')?.textContent?.trim();

    const row = document.createElement('button');
    row.id = 'row';
    document.body.append(row);
    row.focus();
    await openPalette();
    expect(dialog()?.querySelector('.subject')?.textContent).toContain(
      'Fix login',
    );
    expect(first()).toBe('Change it');
    // Typing narrows; Backspace while there is text only edits it.
    const input = field();
    if (input) {
      input.value = 'zzz';
      input.dispatchEvent(new Event('input'));
    }
    await press('Backspace');
    expect(dialog()?.querySelector('.subject')).not.toBeNull();
    await vi.waitFor(() =>
      expect(dialog()?.textContent).toContain('Nothing found for “zzz”'),
    );
    if (input) {
      input.value = '';
      input.dispatchEvent(new Event('input'));
    }
    await press('Backspace');
    expect(dialog()?.querySelector('.subject')).toBeNull();
    expect(first()).not.toBe('Change it');
    row.remove();
  });

  it('keeps focus in the palette when ↓ comes right after typing, before a render', async () => {
    const { fixture } = await render();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
    );
    await fixture.whenStable();
    const field = document.querySelector<HTMLInputElement>('tui-dialog input');
    if (!field) throw new Error('No field');
    field.value = 'knowledge';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await fixture.whenStable();
    // Not an option of the list before it was filtered, which is gone by now.
    const focused = document.activeElement;
    expect(focused?.getAttribute('role')).toBe('option');
    expect(focused?.textContent).toContain('Go to Knowledge');
  });

  describe('the shortcuts panel and the sidebar', () => {
    const press = (target: EventTarget, init: KeyboardEventInit) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
    const HELP = { code: 'Slash', key: '?', shiftKey: true };
    const BRACKET = { code: 'BracketLeft', key: '[' };

    it('? opens the shortcuts with a search; Escape closes and gives focus back', async () => {
      const { fixture, root } = await render('/settings');
      const panel = () => root.querySelector('vec-shortcuts-panel');
      const link = root.querySelector<HTMLElement>('a.crumb-link');
      link?.focus();
      press(link as HTMLElement, HELP);
      await fixture.whenStable();
      await vi.waitFor(() => expect(panel()).not.toBeNull());
      const field = panel()?.querySelector('input') as HTMLInputElement;
      await vi.waitFor(() => expect(document.activeElement).toBe(field));
      expect(panel()?.querySelector('h3')?.textContent).toBe('Anywhere');

      field.value = 'undo ctrl';
      field.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      expect(
        [...(panel()?.querySelectorAll('li') ?? [])].map((li) =>
          li.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      ).toEqual(['Undo the last move Ctrl Z ⌘ Z']);
      // Typed in the field, ? and [ are text.
      press(field, HELP);
      press(field, BRACKET);
      field.value = 'zzz';
      field.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      expect(panel()?.textContent).toContain('Nothing found for “zzz”');
      expect(root.querySelector('.layout_wide')).toBeNull();

      press(field, { key: 'Escape' });
      await fixture.whenStable();
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(link);
    });

    it('leaves focus where the user has put it since', async () => {
      const { fixture, root } = await render('/settings');
      press(document.body, HELP);
      await fixture.whenStable();
      await vi.waitFor(() =>
        expect(document.activeElement?.tagName).toBe('INPUT'),
      );
      const link = root.querySelector<HTMLElement>('a.crumb-link');
      link?.focus();
      press(link as HTMLElement, { key: 'Escape' });
      await fixture.whenStable();
      expect(root.querySelector('vec-shortcuts-panel')).toBeNull();
      expect(document.activeElement).toBe(link);
    });

    it('[ puts the sidebar away and the browser remembers it', async () => {
      const { fixture, root } = await render('/settings');
      const toggle = () =>
        root.querySelector<HTMLElement>('[aria-controls="sidebar"]');
      expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
      const inSidebar = root.querySelector<HTMLElement>('aside a.nav-link');
      inSidebar?.focus();
      press(inSidebar as HTMLElement, BRACKET);
      await fixture.whenStable();
      expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
      expect(root.querySelector('.layout_wide')).not.toBeNull();
      // Its links are gone with it.
      expect(document.activeElement).toBe(toggle());
      expect(localStorage.getItem('vecSidebarCollapsed')).toBe('true');

      toggle()?.click();
      await fixture.whenStable();
      expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
      expect(localStorage.getItem('vecSidebarCollapsed')).toBe('false');
    });

    it('starts without the sidebar when it was put away before', async () => {
      localStorage.setItem('vecSidebarCollapsed', 'true');
      const { root } = await render('/settings');
      expect(root.querySelector('.layout_wide')).not.toBeNull();
    });

    it('lists every key the palette shows', async () => {
      const { fixture } = await render('/settings');
      press(document.body, { code: 'KeyK', key: 'k', ctrlKey: true });
      await fixture.whenStable();
      const listed = SHORTCUTS.flatMap((s) => s.shortcuts).flatMap(
        (s) => s.keys,
      );
      const shown = [...document.querySelectorAll('tui-dialog kbd')].map(
        (k) => k.textContent?.trim() ?? '',
      );
      expect(shown).toEqual(expect.arrayContaining(['?', '[']));
      for (const key of shown) expect(listed).toContain(key);
    });
  });

  describe('finding issues and documents from the palette', () => {
    const FOUND = {
      issues: [
        { key: 'VX-7', title: 'Fix login', status: { type: 'started' } },
      ],
      documents: [{ key: 'VX-D3', title: 'Login guide' }],
    } as unknown as Found;

    async function palette() {
      const { fixture } = await render();
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigate')
        .mockResolvedValue(true);
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
      );
      await fixture.whenStable();
      const dialog = () => document.querySelector('tui-dialog');
      const field = () =>
        dialog()?.querySelector<HTMLInputElement>('.query-field');
      return {
        fixture,
        navigate,
        dialog,
        type: async (text: string) => {
          const input = field();
          if (!input) throw new Error('No field');
          input.value = text;
          input.dispatchEvent(new Event('input'));
          await fixture.whenStable();
        },
        enter: async () => {
          field()?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter' }),
          );
          await fixture.whenStable();
        },
        options: () =>
          [...(dialog()?.querySelectorAll('[tuiOption]') ?? [])].map((o) =>
            o.textContent?.replace(/\s+/g, ' ').trim(),
          ),
      };
    }

    it('lists what was found below the commands, once typing pauses', async () => {
      find.mockReturnValue(of(FOUND));
      const { type, options, dialog, navigate, fixture } = await palette();
      await type('l');
      await type('lo');
      await type('login');
      await vi.waitFor(() =>
        expect(options()).toEqual(['VX-7 Fix login', 'VX-D3 Login guide']),
      );
      expect(find.mock.calls).toEqual([['login']]);
      expect(
        [...(dialog()?.querySelectorAll('tui-opt-group') ?? [])].map((g) =>
          g.getAttribute('data-label'),
        ),
      ).toEqual(['Issues', 'Documents']);
      dialog()?.querySelectorAll<HTMLElement>('[tuiOption]')[1]?.click();
      await fixture.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/documents', 'VX-D3']);
    });

    it('does not let what is found take the place of a command', async () => {
      find.mockReturnValue(of(FOUND));
      const { type, options } = await palette();
      await type('go to issues');
      await vi.waitFor(() => expect(options()).toHaveLength(3));
      expect(options()[0]).toBe('Go to Issues');
    });

    it('drops the search on its way when typing goes on', async () => {
      const first = new Subject<Found>();
      find.mockReturnValueOnce(first).mockReturnValue(of(FOUND));
      const { type, options } = await palette();
      await type('zzz');
      await vi.waitFor(() => expect(first.observed).toBe(true));
      await type('login');
      expect(first.observed).toBe(false);
      await vi.waitFor(() => expect(options()).toHaveLength(2));
    });

    it('opens the first thing found when Enter came before the answer', async () => {
      const answer = new Subject<Found>();
      find.mockReturnValue(answer);
      const { type, enter, navigate, dialog } = await palette();
      await type('VX-7');
      await enter();
      expect(navigate).not.toHaveBeenCalled();
      expect(dialog()?.textContent).toContain('Searching');
      await vi.waitFor(() => expect(answer.observed).toBe(true));
      answer.next(FOUND);
      expect(navigate).toHaveBeenCalledWith(['/issues', 'VX-7']);
    });

    it('says when the search failed, keeps the commands and searches again', async () => {
      find.mockReturnValueOnce(throwError(() => new Error('offline')));
      const { type, dialog, options } = await palette();
      await type('theme');
      await vi.waitFor(() =>
        expect(
          dialog()?.querySelector('[role="status"]')?.textContent,
        ).toContain('Could not search'),
      );
      expect(options().length).toBeGreaterThan(0);
      find.mockReturnValue(of(FOUND));
      await type('login');
      await vi.waitFor(() => expect(options()).toHaveLength(2));
    });
  });

  describe('creating from any page', () => {
    const PROJECT = {
      id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
      key: 'VX',
      name: 'Vectora',
      description: '',
      version: 1,
      updatedAt: '2026-12-04T09:00:00.000Z',
      department: null,
      role: 'member',
    };
    const withProject = (role: string) =>
      TestBed.overrideProvider(ProjectsApi, {
        useValue: {
          list: async () => [{ ...PROJECT, role }],
          get: async () => PROJECT,
          people: async () => [],
        },
      });
    const press = (code: string, target: EventTarget = document.body) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }),
      );
    const items = () =>
      [...document.querySelectorAll('tui-dropdown [role="menuitem"]')].map(
        (i) => i.textContent?.replace(/\s+/g, ' ').trim(),
      );
    const openMenu = async (
      root: HTMLElement,
      fixture: { whenStable(): Promise<unknown> },
    ) => {
      root
        .querySelector<HTMLButtonElement>('.sidebar button[aria-label="New…"]')
        ?.click();
      await fixture.whenStable();
    };

    it('the "+" menu offers what the user may create, with the keys', async () => {
      withProject('member');
      const { fixture, root } = await render('/decisions');
      await openMenu(root, fixture);
      expect(items()).toEqual([
        'New issueNI',
        'New documentND',
        'New projectNP',
        'New departmentNT',
      ]);
    });

    it('offers no projects and departments to a plain user', async () => {
      auth.current.set({ ...ADMIN, instanceAdmin: false });
      withProject('member');
      const { fixture, root } = await render('/decisions');
      await openMenu(root, fixture);
      expect(items()).toEqual(['New issueNI', 'New documentND']);
    });

    it('shows no "+" to someone who only reads', async () => {
      auth.current.set({ ...ADMIN, instanceAdmin: false });
      withProject('viewer');
      const { root } = await render('/decisions');
      expect(root.querySelector('vec-new-menu button')).toBeNull();
    });

    it('N and a letter create, but neither while typing nor too late', async () => {
      withProject('member');
      const { fixture, root } = await render('/decisions');
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigate')
        .mockResolvedValue(true);
      const field = document.createElement('input');
      root.append(field);
      press('KeyN', field);
      press('KeyD', field);
      press('KeyD');
      expect(navigate).not.toHaveBeenCalled();

      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      press('KeyN');
      now.mockReturnValue(1_000_000 + 1500);
      press('KeyD');
      expect(navigate).not.toHaveBeenCalled();
      press('KeyN');
      press('KeyD');
      now.mockRestore();
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/documents/new'], {
        queryParams: {},
      });
      await fixture.whenStable();
    });

    it("runs the page's own command where there is one, once in the palette", async () => {
      withProject('member');
      const { fixture } = await render('/decisions');
      const own = vi.fn();
      TestBed.inject(PageCommands).register(
        signal([
          { id: 'issue:new', label: 'Mine', icon: '@tui.plus', run: own },
        ]),
        TestBed.inject(DestroyRef),
      );
      press('KeyN');
      press('KeyI');
      expect(own).toHaveBeenCalledOnce();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true }),
      );
      await fixture.whenStable();
      const options = [
        ...document.querySelectorAll('tui-dialog [tuiOption]'),
      ].map((o) => o.textContent?.replace(/\s+/g, ' ').trim());
      expect(options.slice(0, 4)).toEqual([
        'Mine',
        'New document N D',
        'New project N P',
        'New department N T',
      ]);
    });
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
    expect(document.querySelector('tui-dialog input')).not.toBeNull();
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
