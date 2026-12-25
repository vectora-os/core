// SPDX-License-Identifier: AGPL-3.0-only
import { type CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import type {
  CreateIssueStatusRequest,
  IssueStatus,
  UpdateIssueStatusRequest,
} from '@vectora-os/contracts';
import { IssueStatusEditor } from './issue-status-editor';
import { IssuesApi } from './issues.api';
import { S, STATUSES, STATUS_PROJECT_ID } from './statuses.testing';

@Component({
  imports: [IssueStatusEditor, TuiRoot],
  template: `<tui-root
    ><vec-issue-status-editor projectId="VX" [canManage]="canManage()"
  /></tui-root>`,
})
class Host {
  readonly canManage = signal(true);
}

const text = (el: Element | null | undefined) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** Moves `id` to `position`, shifting the others, as the server does. */
function moved(
  statuses: IssueStatus[],
  id: string,
  position: number,
): IssueStatus[] {
  const list = [...statuses];
  const from = list.findIndex((s) => s.id === id);
  const [status] = list.splice(from, 1);
  list.splice(position, 0, { ...status, version: status.version + 1 });
  return list.map((s, i) => ({ ...s, position: i }));
}

function setup() {
  let current = STATUSES.map((s) => ({ ...s }));
  const api = {
    statuses: vi.fn(async () => current),
    createStatus: vi.fn(
      async (
        _project: string,
        request: CreateIssueStatusRequest,
      ): Promise<IssueStatus> => {
        const status: IssueStatus = {
          id: '5a7e0000-0000-4000-8000-000000000099',
          projectId: STATUS_PROJECT_ID,
          name: request.name,
          type: request.type,
          color: request.color,
          position: current.length,
          isDefault: false,
          version: 1,
        };
        const at = request.position ?? current.length;
        current = [...current.slice(0, at), status, ...current.slice(at)].map(
          (s, i) => ({ ...s, position: i }),
        );
        return status;
      },
    ),
    updateStatus: vi.fn(
      async (
        _project: string,
        id: string,
        request: UpdateIssueStatusRequest,
      ): Promise<IssueStatus> => {
        if (request.position !== undefined) {
          current = moved(current, id, request.position);
        } else {
          current = current.map((s) =>
            s.id === id
              ? {
                  ...s,
                  ...(request.name && { name: request.name }),
                  ...(request.type && { type: request.type }),
                  ...(request.color && { color: request.color }),
                  ...(request.isDefault && { isDefault: true }),
                  version: s.version + 1,
                }
              : request.isDefault
                ? { ...s, isDefault: false }
                : s,
          );
        }
        return current.find((s) => s.id === id) as IssueStatus;
      },
    ),
    deleteStatus: vi.fn(async (_project: string, id: string) => {
      current = current
        .filter((s) => s.id !== id)
        .map((s, i) => ({ ...s, position: i }));
    }),
  };
  TestBed.configureTestingModule({
    providers: [provideTaiga(), { provide: IssuesApi, useValue: api }],
  });
  return { api, set: (next: IssueStatus[]) => (current = next) };
}

async function render(canManage = true) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.canManage.set(canManage);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const rows = () => [...root.querySelectorAll<HTMLElement>('.status-row')];
  const row = (name: string) =>
    root.querySelector<HTMLElement>(`.status-row[data-status="${name}"]`);
  const action = (name: string, a: string) =>
    row(name)?.querySelector<HTMLButtonElement>(`[data-action="${a}"]`);
  const dialog = () => document.querySelector<HTMLElement>('tui-dialog');
  const button = (scope: HTMLElement | null, label: string) =>
    [...(scope?.querySelectorAll('button') ?? [])].find(
      (b) => text(b) === label,
    );
  const settle = () => fixture.whenStable();
  /** A menu or a picker's options, in Taiga's portal. */
  const pick = async (label: string) => {
    const option = [
      ...document.querySelectorAll<HTMLElement>(
        'tui-dropdown [role="menuitem"], tui-dropdown [role="option"]',
      ),
    ].find((o) => text(o.querySelector('.content') ?? o) === label);
    if (!option) throw new Error(`no option ${label}`);
    option.click();
    await settle();
  };
  const menu = async (name: string, label: string) => {
    action(name, 'menu')?.click();
    await settle();
    await pick(label);
  };
  const picker = (name: string, a: string) =>
    row(name)?.querySelector<HTMLButtonElement>(`[data-action="${a}"] button`);
  const order = () => rows().map((r) => r.dataset['status']);
  const status = () => text(root.querySelector('p[aria-live]'));
  return {
    fixture,
    root,
    rows,
    row,
    action,
    dialog,
    button,
    settle,
    pick,
    menu,
    picker,
    order,
    status,
  };
}

const press = (
  target: Element | null | undefined,
  key: string,
  init: KeyboardEventInit = {},
) =>
  target?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...init }),
  );

const conflict = () =>
  new HttpErrorResponse({
    status: 409,
    error: { statusCode: 409, code: 'VERSION_CONFLICT' },
  });

function type(scope: HTMLElement | null, selector: string, value: string) {
  const field = scope?.querySelector<HTMLInputElement>(selector);
  if (!field) throw new Error(`no field ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

describe('IssueStatusEditor', () => {
  it('lists the statuses in order with icon, name, type and the default', async () => {
    setup();
    const { rows, row } = await render(false);
    expect(rows().map((r) => r.dataset['status'])).toEqual([
      'Backlog',
      'Todo',
      'In progress',
      'In review',
      'Done',
      'Canceled',
    ]);
    // Never colour alone: the type's icon and the name.
    expect(
      row('In progress')?.querySelector('tui-icon')?.getAttribute('class'),
    ).toContain('status_warning');
    expect(text(row('In progress'))).toContain('In progress');
    expect(text(row('Todo'))).toContain('Not started');
    expect(text(row('Backlog'))).toContain('Default');
    expect(text(row('Todo'))).not.toContain('Default');
  });

  it('offers no changes to someone below maintainer', async () => {
    setup();
    const { root, row } = await render(false);
    expect(root.querySelector('[data-action], .handle, vec-picker')).toBeNull();
    expect(text(root)).not.toContain('Add status');
    press(row('Todo'), 'ArrowDown', { altKey: true });
    expect(TestBed.inject(IssuesApi).updateStatus).not.toHaveBeenCalled();
  });

  it('moves a status with Alt+arrow at its version, announces it and keeps focus', async () => {
    const { api } = setup();
    const { action, picker, order, status, settle } = await render();
    action('Todo', 'name')?.focus();
    press(action('Todo', 'name'), 'ArrowDown', { altKey: true });
    await settle();
    expect(api.updateStatus).toHaveBeenCalledWith(
      'VX',
      S.todo.id,
      { position: 2, expectedVersion: 1 },
      expect.any(String),
    );
    expect(order()).toEqual([
      'Backlog',
      'In progress',
      'Todo',
      'In review',
      'Done',
      'Canceled',
    ]);
    expect(status()).toBe('Todo moved to 3 of 6');
    expect(document.activeElement).toBe(action('Todo', 'name'));
    // From another control of the row, focus stays there.
    press(picker('Todo', 'color'), 'ArrowUp', { altKey: true });
    await settle();
    expect(status()).toBe('Todo moved to 2 of 6');
    expect(document.activeElement).toBe(picker('Todo', 'color'));
  });

  it('sends quick moves one after another, each at the version the one before left', async () => {
    const { api } = setup();
    const { action, order, settle } = await render();
    press(action('Todo', 'name'), 'ArrowDown', { altKey: true });
    press(action('Todo', 'name'), 'ArrowDown', { altKey: true });
    await settle();
    expect(api.updateStatus.mock.calls.map(([, , r]) => r)).toEqual([
      { position: 2, expectedVersion: 1 },
      { position: 3, expectedVersion: 2 },
    ]);
    expect(order().indexOf('Todo')).toBe(3);
  });

  it('moves from the menu too: one press, no dragging; not past the ends', async () => {
    const { api } = setup();
    const { menu, action, order, settle } = await render();
    await menu('Todo', 'Move up');
    expect(order()[0]).toBe('Todo');
    expect(document.activeElement).toBe(action('Todo', 'menu'));
    action('Todo', 'menu')?.click();
    await settle();
    expect(
      [...document.querySelectorAll('tui-dropdown [role="menuitem"]')].map(
        text,
      ),
    ).toEqual(['Make default', 'Move down', 'Delete status']);
    press(action('Todo', 'name'), 'ArrowUp', { altKey: true });
    await settle();
    expect(api.updateStatus).toHaveBeenCalledTimes(1);
  });

  it('puts a dragged row down at once, and back when it is refused', async () => {
    const { api } = setup();
    const { fixture, order, root, settle } = await render();
    let refuse: (error: unknown) => void = () => undefined;
    api.updateStatus.mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = reject)),
    );
    const list = fixture.debugElement
      .query(By.directive(CdkDropList))
      .injector.get(CdkDropList);
    list.dropped.emit({
      item: { data: S.done },
      previousIndex: 4,
      currentIndex: 0,
    } as unknown as CdkDragDrop<unknown>);
    fixture.detectChanges();
    expect(order()[0]).toBe('Done');
    await vi.waitFor(() => expect(api.updateStatus).toHaveBeenCalled());
    refuse(new HttpErrorResponse({ status: 0 }));
    await settle();
    expect(order()[4]).toBe('Done');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('on a version conflict shows the latest order and overwrites nothing', async () => {
    const { api, set } = setup();
    const { order, action, root, settle } = await render();
    set(moved(STATUSES, S.done.id, 0));
    api.updateStatus.mockRejectedValueOnce(conflict());
    press(action('Todo', 'name'), 'ArrowDown', { altKey: true });
    await settle();
    expect(order()[0]).toBe('Done');
    expect(order()[2]).toBe('Todo');
    expect(text(root.querySelector('[role="alert"]'))).toContain(
      'Someone changed the statuses meanwhile',
    );
    expect(api.updateStatus).toHaveBeenCalledTimes(1);
  });

  it('adds statuses in a line that stays, each at the end of its type', async () => {
    const { api } = setup();
    const { root, button, order, status, pick, settle } = await render();
    button(root, 'Add status')?.click();
    await settle();
    const field = () =>
      root.querySelector<HTMLInputElement>('input[data-new-name]');
    expect(document.activeElement).toBe(field());
    type(root, 'input[data-new-name]', '  QA  ');
    root
      .querySelector<HTMLButtonElement>('.add-row .status-type button')
      ?.click();
    await settle();
    await pick('Started');
    root.querySelector<HTMLFormElement>('.add-row')?.requestSubmit();
    await settle();
    expect(api.createStatus).toHaveBeenCalledWith(
      'VX',
      { name: 'QA', type: 'started', color: 'neutral', position: 4 },
      expect.any(String),
    );
    expect(order()).toEqual([
      'Backlog',
      'Todo',
      'In progress',
      'In review',
      'QA',
      'Done',
      'Canceled',
    ]);
    expect(status()).toBe('QA added');
    // Ready for the next one; Escape puts the line away.
    expect(field()?.value).toBe('');
    expect(document.activeElement).toBe(field());
    press(field(), 'Escape');
    await settle();
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(button(root, 'Add status'));
  });

  it('refuses a name the project already has, ignoring case', async () => {
    const { api } = setup();
    const { root, button, settle } = await render();
    button(root, 'Add status')?.click();
    await settle();
    type(root, 'input[data-new-name]', 'in review');
    root.querySelector<HTMLFormElement>('.add-row')?.requestSubmit();
    await settle();
    expect(api.createStatus).not.toHaveBeenCalled();
    expect(text(root)).toContain(
      'The project already has a status with this name',
    );
  });

  it('renames in place: Enter saves, Escape and an empty name change nothing', async () => {
    const { api } = setup();
    const { root, action, status, settle } = await render();
    const field = () =>
      root.querySelector<HTMLInputElement>('input[data-rename]');
    action('Todo', 'name')?.click();
    await settle();
    expect(document.activeElement).toBe(field());
    expect(field()?.value).toBe('Todo');
    type(root, 'input[data-rename]', 'Nope');
    press(field(), 'Escape');
    await settle();
    expect(document.activeElement).toBe(action('Todo', 'name'));

    action('Todo', 'name')?.click();
    await settle();
    type(root, 'input[data-rename]', ' ');
    press(field(), 'Enter');
    await settle();
    expect(text(root)).toContain('Required');
    field()?.dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(field()).toBeNull();
    expect(api.updateStatus).not.toHaveBeenCalled();

    action('Todo', 'name')?.click();
    await settle();
    type(root, 'input[data-rename]', ' Ready ');
    press(field(), 'Enter');
    await settle();
    expect(api.updateStatus).toHaveBeenCalledExactlyOnceWith(
      'VX',
      S.todo.id,
      { name: 'Ready', expectedVersion: 1 },
      expect.any(String),
    );
    expect(document.activeElement).toBe(action('Ready', 'name'));
    expect(status()).toBe('Ready saved');
  });

  it('keeps a typed name when someone changed the set, and saves it at the latest version', async () => {
    const { api, set } = setup();
    const { root, action, row, settle } = await render();
    action('Todo', 'name')?.click();
    await settle();
    type(root, 'input[data-rename]', 'Ready');
    set(STATUSES.map((s) => (s.id === S.todo.id ? { ...s, version: 5 } : s)));
    api.updateStatus.mockRejectedValueOnce(conflict());
    const field = root.querySelector<HTMLInputElement>('input[data-rename]');
    press(field, 'Enter');
    await settle();
    expect(field?.isConnected).toBe(true);
    expect(field?.value).toBe('Ready');
    press(field, 'Enter');
    await settle();
    expect(api.updateStatus).toHaveBeenLastCalledWith(
      'VX',
      S.todo.id,
      { name: 'Ready', expectedVersion: 5 },
      expect.any(String),
    );
    expect(row('Ready')).not.toBeNull();
  });

  it('changes the type and the colour from quiet buttons that name the status', async () => {
    const { api } = setup();
    const { picker, pick, settle } = await render();
    expect(picker('Todo', 'type')?.getAttribute('aria-label')).toBe(
      'Type of Todo: Not started',
    );
    picker('Todo', 'type')?.click();
    await settle();
    await pick('Started');
    picker('Todo', 'color')?.click();
    await settle();
    await pick('Accent');
    expect(api.updateStatus.mock.calls.map(([, , r]) => r)).toEqual([
      { type: 'started', expectedVersion: 1 },
      { color: 'accent', expectedVersion: 2 },
    ]);
    expect(document.activeElement).toBe(picker('Todo', 'color'));
  });

  it('makes a status the default from its menu; a started one is not offered it', async () => {
    const { api } = setup();
    const { menu, row, action, settle } = await render();
    await menu('Todo', 'Make default');
    expect(api.updateStatus).toHaveBeenCalledWith(
      'VX',
      S.todo.id,
      { isDefault: true, expectedVersion: 1 },
      expect.any(String),
    );
    expect(text(row('Todo'))).toContain('Default');
    expect(text(row('Backlog'))).not.toContain('Default');
    action('In progress', 'menu')?.click();
    await settle();
    expect(text(document.querySelector('tui-dropdown'))).not.toContain(
      'Make default',
    );
  });

  it('deletes a status, moving its issues to the default by default', async () => {
    const { api } = setup();
    const { menu, rows, dialog, button, settle } = await render();
    await menu('In review', 'Delete status');
    expect(text(dialog())).toContain('Issues in In review, if any, move');
    button(dialog(), 'Delete status')?.click();
    await settle();
    expect(api.deleteStatus).toHaveBeenCalledWith(
      'VX',
      S.in_review.id,
      1,
      S.backlog.id,
      expect.any(String),
    );
    expect(rows().map((r) => r.dataset['status'])).not.toContain('In review');
  });

  it('explains why the default and the only Done status cannot be deleted', async () => {
    const { api } = setup();
    const { menu, dialog, button, settle } = await render();
    await menu('Backlog', 'Delete status');
    expect(text(dialog())).toContain('Make another status the default first');
    expect(button(dialog(), 'Delete status')).toBeUndefined();
    button(dialog(), 'Close')?.click();
    await settle();
    await menu('Done', 'Delete status');
    expect(text(dialog())).toContain('only status of type Done');
    expect(api.deleteStatus).not.toHaveBeenCalled();
  });
});
