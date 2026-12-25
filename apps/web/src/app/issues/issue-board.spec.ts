// SPDX-License-Identifier: AGPL-3.0-only
import type { CdkDragDrop } from '@angular/cdk/drag-drop';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import type {
  CreateIssueRequest,
  Issue,
  IssueStatus,
  UpdateIssueRequest,
} from '@vectora-os/contracts';
import { IssueBoard } from './issue-board';
import { IssuesApi } from './issues.api';
import {
  S,
  STATUSES,
  STATUS_PROJECT_ID,
  type StatusCode,
  codeOf,
  ref,
} from './statuses.testing';

const issue = (n: number, status: StatusCode): Issue => ({
  id: `5e1c7a2b-3d4f-4a6b-8c9d-${String(n).padStart(12, '0')}`,
  key: `VX-${n}`,
  projectId: STATUS_PROJECT_ID,
  projectKey: 'VX',
  number: n,
  title: `Issue ${n}`,
  description: '',
  status: ref(status),
  priority: n === 1 ? 'urgent' : 'none',
  assigneeId: null,
  createdBy: null,
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
});

@Component({
  imports: [IssueBoard, TuiRoot],
  template: `<tui-root
    ><vec-issue-board
      [canEdit]="canEdit()"
      [issues]="issues()"
      [statuses]="statuses()"
      projectKey="VX"
      (changed)="onChanged($event)"
      (created)="onCreated($event)"
  /></tui-root>`,
})
class Host {
  readonly issues = signal<Issue[]>([
    issue(1, 'todo'),
    issue(2, 'todo'),
    issue(3, 'in_progress'),
  ]);
  readonly statuses = signal<IssueStatus[]>(STATUSES);
  readonly canEdit = signal(true);
  readonly changed: Issue[] = [];
  readonly board = viewChild.required(IssueBoard);

  onCreated(created: Issue): void {
    this.issues.update((all) => [created, ...all]);
  }

  /** As the page does: the changed issue replaces the one on screen. */
  onChanged(changed: Issue): void {
    this.changed.push(changed);
    this.issues.update((all) =>
      all.map((i) => (i.id === changed.id ? changed : i)),
    );
  }
}

const text = (el: Element | null | undefined) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function setup() {
  const api = {
    update: vi.fn<
      (ref: string, request: UpdateIssueRequest, key: string) => Promise<Issue>
    >(async (ref, request) => ({
      ...issue(1, codeOf(request.statusId) ?? 'todo'),
      id: ref,
      version: request.expectedVersion + 1,
    })),
    get: vi.fn(async (): Promise<Issue> => issue(1, 'done')),
    create: vi.fn<
      (
        project: string,
        request: CreateIssueRequest,
        key: string,
      ) => Promise<Issue>
    >(async (_, request) => ({
      ...issue(9, codeOf(request.statusId ?? '') ?? 'todo'),
      title: request.title,
    })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([]),
      { provide: IssuesApi, useValue: api },
    ],
  });
  return { api };
}

async function render(canEdit = true) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.canEdit.set(canEdit);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const column = (name: string) =>
    [...root.querySelectorAll('section')].find((s) =>
      text(s.querySelector('h2')).startsWith(name),
    );
  const card = (key: string) =>
    root.querySelector<HTMLElement>(`[data-issue="${key}"] .card-title`);
  return { fixture, root, column, card };
}

const press = (target: HTMLElement | null, key: string, shiftKey = false) =>
  target?.dispatchEvent(
    new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }),
  );

describe('IssueBoard', () => {
  it('shows a column per status with its count, cards with key, priority, title and assignee', async () => {
    setup();
    const { column } = await render();
    expect(text(column('Todo')?.querySelector('h2'))).toBe('Todo 2');
    const first = column('Todo')?.querySelector('.card');
    expect(text(first)).toContain('VX-1');
    expect(text(first)).toContain('Urgent');
    expect(text(first)).toContain('Issue 1');
    expect(text(first)).toContain('Unassigned');
    expect(first?.querySelector('a')?.getAttribute('href')).toBe(
      '/issues/VX-1',
    );
    expect(text(column('Done'))).toContain('No issues');
  });

  it('shows only the columns of the status filter', async () => {
    setup();
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.statuses.set([S.todo, S.done]);
    await fixture.whenStable();
    const titles = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('h2'),
    ].map((h) => text(h).replace(/ \d+$/, ''));
    expect(titles).toEqual(['Todo', 'Done']);
  });

  it('moves focus with the arrows: within a column and to the nearest column with cards', async () => {
    setup();
    const { card } = await render();
    card('VX-1')?.focus();
    press(card('VX-1'), 'ArrowDown');
    expect(document.activeElement).toBe(card('VX-2'));
    press(card('VX-2'), 'ArrowRight');
    expect(document.activeElement).toBe(card('VX-3'));
    // Back to the same row in the column beside: VX-3 is the first card, so VX-1.
    press(card('VX-3'), 'ArrowLeft');
    expect(document.activeElement).toBe(card('VX-1'));
    press(card('VX-1'), 'ArrowUp');
    expect(document.activeElement).toBe(card('VX-1'));
  });

  it('moves an issue with Shift + →, at its version, and keeps focus on it', async () => {
    const { api } = setup();
    const { fixture, column, card } = await render();
    card('VX-1')?.focus();
    press(card('VX-1'), 'ArrowRight', true);
    // The card moves at once, before the server answers.
    fixture.detectChanges();
    expect(text(column('In progress'))).toContain('VX-1');
    await fixture.whenStable();
    expect(api.update).toHaveBeenCalledWith(
      issue(1, 'todo').id,
      { statusId: S.in_progress.id, expectedVersion: 1 },
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expect(fixture.componentInstance.changed[0]?.status).toEqual(
      ref('in_progress'),
    );
    expect(document.activeElement).toBe(card('VX-1'));
    expect(text(fixture.nativeElement)).toContain('VX-1 moved to In progress');
  });

  it('moves an issue dropped on another column, and ignores a drop in its own', async () => {
    const { api } = setup();
    const { fixture } = await render();
    const board = fixture.componentInstance.board() as unknown as {
      dropped(e: Partial<CdkDragDrop<IssueStatus, IssueStatus, Issue>>): void;
    };
    const drop = (from: IssueStatus, to: IssueStatus) =>
      board.dropped({
        previousContainer: { data: from },
        container: { data: to },
        item: { data: issue(2, 'todo') },
      } as unknown as CdkDragDrop<IssueStatus, IssueStatus, Issue>);
    drop(S.todo, S.todo);
    expect(api.update).not.toHaveBeenCalled();
    drop(S.todo, S.done);
    await fixture.whenStable();
    expect(api.update.mock.calls[0]?.[1]).toEqual({
      statusId: S.done.id,
      expectedVersion: 1,
    });
  });

  it('on a version conflict overwrites nothing and shows the latest state', async () => {
    const { api } = setup();
    api.update.mockRejectedValueOnce(
      new HttpErrorResponse({
        status: 409,
        error: { statusCode: 409, code: 'VERSION_CONFLICT', currentVersion: 2 },
      }),
    );
    const { fixture, card } = await render();
    card('VX-1')?.focus();
    press(card('VX-1'), 'ArrowRight', true);
    await fixture.whenStable();
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.get).toHaveBeenCalledWith(issue(1, 'todo').id);
    expect(fixture.componentInstance.changed).toEqual([issue(1, 'done')]);
    expect(text(fixture.nativeElement)).toContain(
      'VX-1 changed meanwhile and was not moved',
    );
  });

  it('puts a refused move back where it was', async () => {
    const { api } = setup();
    api.update.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    const { fixture, column, card } = await render();
    card('VX-2')?.focus();
    press(card('VX-2'), 'ArrowRight', true);
    await fixture.whenStable();
    expect(text(column('Todo'))).toContain('VX-2');
    expect(text(fixture.nativeElement)).toContain('Cannot reach the server');
  });

  it('shows a viewer no pickers and moves nothing', async () => {
    const { api } = setup();
    const { root, card } = await render(false);
    expect(root.querySelector('vec-picker')).toBeNull();
    card('VX-1')?.focus();
    press(card('VX-1'), 'ArrowRight', true);
    expect(api.update).not.toHaveBeenCalled();
    expect(text(root)).not.toContain('move the issue');
  });

  it('has the status as an icon that opens its menu, with a press or S', async () => {
    const { api } = setup();
    const { fixture, root, card, column } = await render();
    const button = root.querySelector<HTMLButtonElement>(
      '[data-issue="VX-3"] .card-status button',
    );
    expect(button?.getAttribute('aria-label')).toBe(
      'Status of VX-3: In progress',
    );
    // The column says the word; the full name of the person is one hover away.
    expect(text(button)).toBe('');
    expect(
      root
        .querySelector('[data-issue="VX-3"] .assignee')
        ?.getAttribute('title'),
    ).toBe('Unassigned');

    card('VX-3')?.focus();
    card('VX-3')?.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyS', key: 's', bubbles: true }),
    );
    await fixture.whenStable();
    const option = [
      ...document.querySelectorAll<HTMLElement>('tui-dropdown [role="option"]'),
    ].find((o) => text(o).startsWith('Done'));
    option?.click();
    await fixture.whenStable();
    expect(api.update.mock.calls[0]?.[1]).toEqual({
      statusId: S.done.id,
      expectedVersion: 1,
    });
    expect(column('Done')).toBeDefined();
  });

  it('undoes the last move at the new version, with the button or Ctrl+Z', async () => {
    const { api } = setup();
    const { fixture, root, card } = await render();
    const undo = () =>
      [...root.querySelectorAll('button')].find((b) =>
        text(b).startsWith('Undo'),
      );
    const ctrlZ = () =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true }),
      );
    ctrlZ();
    expect(api.update).not.toHaveBeenCalled();
    press(card('VX-1'), 'ArrowRight', true);
    await fixture.whenStable();
    undo()?.click();
    await fixture.whenStable();
    ctrlZ();
    await fixture.whenStable();
    expect(api.update.mock.calls.map(([, r]) => r)).toEqual([
      { statusId: S.in_progress.id, expectedVersion: 1 },
      { statusId: S.todo.id, expectedVersion: 2 },
      { statusId: S.in_progress.id, expectedVersion: 3 },
    ]);
    root
      .querySelector<HTMLButtonElement>('.board-message [aria-label="Close"]')
      ?.click();
    await fixture.whenStable();
    expect(undo()).toBeUndefined();
  });

  it('Ctrl+Z before the server answered waits for it, and undoes then', async () => {
    const { api } = setup();
    const { fixture, card, column } = await render();
    press(card('VX-1'), 'ArrowRight', true);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true }),
    );
    expect(api.update).toHaveBeenCalledOnce();
    await fixture.whenStable();
    expect(api.update.mock.calls[1]?.[1]).toEqual({
      statusId: S.todo.id,
      expectedVersion: 2,
    });
    expect(column('Todo')?.contains(card('VX-1'))).toBe(true);
  });

  it('a second move before the server answered follows the first, at its version', async () => {
    const { api } = setup();
    const { fixture, card, column } = await render();
    press(card('VX-1'), 'ArrowRight', true);
    fixture.detectChanges();
    press(card('VX-1'), 'ArrowRight', true);
    fixture.detectChanges();
    // Shown at once where it is going.
    expect(column('In review')?.contains(card('VX-1'))).toBe(true);
    expect(api.update).toHaveBeenCalledOnce();
    await fixture.whenStable();
    expect(api.update.mock.calls.map(([, r]) => r)).toEqual([
      { statusId: S.in_progress.id, expectedVersion: 1 },
      { statusId: S.in_review.id, expectedVersion: 2 },
    ]);
    expect(column('In review')?.contains(card('VX-1'))).toBe(true);
    expect(document.activeElement).toBe(card('VX-1'));
  });

  it('a move that waited is dropped when the one before it is refused', async () => {
    const { api } = setup();
    api.update.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    const { fixture, card, column } = await render();
    press(card('VX-1'), 'ArrowRight', true);
    fixture.detectChanges();
    press(card('VX-1'), 'ArrowRight', true);
    await fixture.whenStable();
    expect(api.update).toHaveBeenCalledOnce();
    expect(column('Todo')?.contains(card('VX-1'))).toBe(true);
    expect(text(fixture.nativeElement)).toContain('Cannot reach the server');
  });

  it('Escape gives a drag up: the drop moves nothing', async () => {
    const { api } = setup();
    const { fixture } = await render();
    const board = fixture.componentInstance.board() as unknown as {
      onDragStarted(): void;
      dropped(e: Partial<CdkDragDrop<IssueStatus, IssueStatus, Issue>>): void;
    };
    const event = {
      previousContainer: { data: S.todo },
      container: { data: S.done },
      item: { data: issue(2, 'todo') },
    } as unknown as CdkDragDrop<IssueStatus, IssueStatus, Issue>;
    board.onDragStarted();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    board.dropped(event);
    expect(api.update).not.toHaveBeenCalled();
    board.onDragStarted();
    board.dropped(event);
    expect(api.update).toHaveBeenCalledOnce();
    await fixture.whenStable();
  });

  describe('new issues in a column', () => {
    async function openLine() {
      const { api } = setup();
      const board = await render();
      const add = () =>
        board
          .column('In progress')
          ?.querySelector<HTMLButtonElement>('[data-add]');
      add()?.click();
      await board.fixture.whenStable();
      const field = () =>
        board
          .column('In progress')
          ?.querySelector<HTMLInputElement>('vec-issue-inline-create input');
      const enter = async (title: string) => {
        const input = field();
        if (!input) throw new Error('no line');
        input.value = title;
        input.dispatchEvent(new Event('input'));
        input.form?.requestSubmit();
        await board.fixture.whenStable();
      };
      return { api, ...board, add, field, enter };
    }

    it('Enter creates one with only a title, in the status of the column, and stays', async () => {
      const { api, add, field, enter, card, column } = await openLine();
      expect(add()?.getAttribute('aria-expanded')).toBe('true');
      expect(field()?.getAttribute('aria-label')).toBe(
        'New issue in In progress',
      );
      expect(document.activeElement).toBe(field());
      await enter('  Ship it ');
      expect(api.create).toHaveBeenCalledExactlyOnceWith(
        'VX',
        {
          title: 'Ship it',
          description: '',
          statusId: S.in_progress.id,
          priority: 'none',
        },
        expect.any(String),
      );
      expect(column('In progress')?.contains(card('VX-9'))).toBe(true);
      expect(field()?.value).toBe('');
      expect(document.activeElement).toBe(field());
      await enter('   ');
      expect(api.create).toHaveBeenCalledOnce();
    });

    it('keeps the title when it fails, and tries again with the same key', async () => {
      const { api, field, enter, root } = await openLine();
      api.create.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
      await enter('Ship it');
      expect(field()?.value).toBe('Ship it');
      expect(text(root.querySelector('[role="alert"]'))).toContain(
        'Cannot reach the server',
      );
      await enter('Ship it');
      expect(api.create.mock.calls[1]?.[2]).toBe(api.create.mock.calls[0]?.[2]);
      expect(root.querySelector('[role="alert"]')).toBeNull();
    });

    it('Escape closes it and gives focus back to the "+"', async () => {
      const { fixture, add, field } = await openLine();
      press(field() ?? null, 'Escape');
      await fixture.whenStable();
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(add());
    });

    it('is not offered to someone who only reads', async () => {
      setup();
      const { root } = await render(false);
      expect(root.querySelector('[data-add]')).toBeNull();
    });
  });
});
