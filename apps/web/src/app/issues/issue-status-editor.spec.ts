// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
        current = [...current, status];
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
  return { fixture, root, rows, row, action, dialog, button, settle };
}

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
    const { root } = await render(false);
    expect(root.querySelector('[data-action]')).toBeNull();
    expect(text(root)).not.toContain('Add status');
  });

  it('moves a status down at its version, announces it and keeps focus on the button', async () => {
    const { api } = setup();
    const { rows, action, root, settle } = await render();
    action('Todo', 'down')?.click();
    await settle();
    expect(api.updateStatus).toHaveBeenCalledWith(
      'VX',
      S.todo.id,
      { position: 2, expectedVersion: 1 },
      expect.any(String),
    );
    expect(rows().map((r) => r.dataset['status'])).toEqual([
      'Backlog',
      'In progress',
      'Todo',
      'In review',
      'Done',
      'Canceled',
    ]);
    expect(text(root.querySelector('[aria-live]'))).toBe(
      'Todo moved to 3 of 6',
    );
    expect(document.activeElement).toBe(action('Todo', 'down'));
  });

  it('cannot move the first status up or the last one down', async () => {
    setup();
    const { action } = await render();
    expect(action('Backlog', 'up')?.disabled).toBe(true);
    expect(action('Canceled', 'down')?.disabled).toBe(true);
    expect(action('Todo', 'up')?.disabled).toBe(false);
  });

  it('on a version conflict shows the latest order and overwrites nothing', async () => {
    const { api, set } = setup();
    const { rows, action, root, settle } = await render();
    set(moved(STATUSES, S.done.id, 0));
    api.updateStatus.mockRejectedValueOnce(
      new HttpErrorResponse({
        status: 409,
        error: { statusCode: 409, code: 'VERSION_CONFLICT' },
      }),
    );
    action('Todo', 'down')?.click();
    await settle();
    expect(rows()[0]?.dataset['status']).toBe('Done');
    expect(text(root.querySelector('[role="alert"]'))).toContain(
      'Someone changed the statuses meanwhile',
    );
    expect(api.updateStatus).toHaveBeenCalledTimes(1);
  });

  it('adds a status at the end', async () => {
    const { api } = setup();
    const { root, rows, dialog, button, settle } = await render();
    button(root, 'Add status')?.click();
    await settle();
    expect(dialog()).not.toBeNull();
    type(dialog(), 'input[formcontrolname="name"]', '  QA  ');
    button(dialog(), 'Add status')?.click();
    await settle();
    expect(api.createStatus).toHaveBeenCalledWith(
      'VX',
      { name: 'QA', type: 'unstarted', color: 'neutral' },
      expect.any(String),
    );
    expect(rows().at(-1)?.dataset['status']).toBe('QA');
    expect(text(root.querySelector('[aria-live]'))).toBe('QA added');
  });

  it('refuses a name the project already has, ignoring case', async () => {
    const { api } = setup();
    const { root, dialog, button, settle } = await render();
    button(root, 'Add status')?.click();
    await settle();
    type(dialog(), 'input[formcontrolname="name"]', 'in review');
    button(dialog(), 'Add status')?.click();
    await settle();
    expect(api.createStatus).not.toHaveBeenCalled();
    expect(text(dialog())).toContain(
      'The project already has a status with this name',
    );
  });

  it('renames a status and makes it the default', async () => {
    const { api } = setup();
    const { action, row, dialog, button, settle } = await render();
    action('Todo', 'edit')?.click();
    await settle();
    type(dialog(), 'input[formcontrolname="name"]', 'Ready');
    const check = dialog()?.querySelector<HTMLInputElement>(
      'input[formcontrolname="isDefault"]',
    );
    expect(check?.disabled).toBe(false);
    check?.click();
    button(dialog(), 'Save')?.click();
    await settle();
    expect(api.updateStatus).toHaveBeenCalledWith(
      'VX',
      S.todo.id,
      { name: 'Ready', isDefault: true, expectedVersion: 1 },
      expect.any(String),
    );
    expect(text(row('Ready'))).toContain('Default');
    expect(text(row('Backlog'))).not.toContain('Default');
  });

  it('does not offer to make a started status the default', async () => {
    setup();
    const { action, dialog, settle } = await render();
    action('In progress', 'edit')?.click();
    await settle();
    expect(
      dialog()?.querySelector<HTMLInputElement>(
        'input[formcontrolname="isDefault"]',
      )?.disabled,
    ).toBe(true);
    expect(text(dialog())).toContain(
      'Only a Backlog or Not started status can be the default',
    );
  });

  it('deletes a status, moving its issues to the default by default', async () => {
    const { api } = setup();
    const { action, rows, dialog, button, settle } = await render();
    action('In review', 'delete')?.click();
    await settle();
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
    const { action, dialog, button, settle } = await render();
    action('Backlog', 'delete')?.click();
    await settle();
    expect(text(dialog())).toContain('Make another status the default first');
    expect(button(dialog(), 'Delete status')).toBeUndefined();
    button(dialog(), 'Close')?.click();
    await settle();
    action('Done', 'delete')?.click();
    await settle();
    expect(text(dialog())).toContain('only status of type Done');
    expect(api.deleteStatus).not.toHaveBeenCalled();
  });
});
