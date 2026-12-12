// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTaiga, TuiRoot } from '@taiga-ui/core';
import {
  type CreateIssueRelationRequest,
  type IssueRelation,
} from '@vectora-os/contracts';
import { IssueRelations } from './issue-relations';
import { IssuesApi } from './issues.api';
import { ref } from './statuses.testing';

const ISSUE_ID = '5e1c7a2b-3d4f-4a6b-8c9d-0e1f2a3b4c5d';

const relation = (
  n: number,
  type: IssueRelation['type'],
  extra: Partial<IssueRelation> = {},
): IssueRelation => ({
  id: `0b6f3c1e-7a52-4d8e-9f1a-${String(n).padStart(12, '0')}`,
  type,
  issue: {
    id: `1b6f3c1e-7a52-4d8e-9f1a-${String(n).padStart(12, '0')}`,
    key: `VX-${n}`,
    title: `Issue ${n}`,
    status: ref('todo'),
  },
  version: 1,
  createdBy: null,
  createdAt: '2026-12-04T09:00:00.000Z',
  ...extra,
});

@Component({
  imports: [IssueRelations, TuiRoot],
  // The list of the picker opens in the portal of tui-root.
  template: `<tui-root
    ><vec-issue-relations issueKey="VX-12" [canEdit]="canEdit()" [issueId]="id"
  /></tui-root>`,
})
class Host {
  readonly id = ISSUE_ID;
  readonly canEdit = signal(true);
}

const httpError = (status: number, code?: string) =>
  new HttpErrorResponse({
    status,
    error: { statusCode: status, code, message: 'from server' },
  });

const text = (el: Element | null) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function setup(relations: IssueRelation[] = []) {
  const api = {
    listAll: vi.fn(async () => ({ issues: [], nextBefore: null, people: [] })),
    relations: vi.fn(async (): Promise<IssueRelation[]> => relations),
    addRelation: vi.fn<
      (
        ref: string,
        request: CreateIssueRelationRequest,
        key: string,
      ) => Promise<IssueRelation>
    >(async (_, request) => relation(3, request.type)),
    removeRelation: vi.fn(async () => undefined),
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
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

/** The popover's search field, in Taiga's portal. */
const field = () =>
  document.querySelector<HTMLInputElement>('.popover input[role="combobox"]');

const press = (target: Element | null, key: string) =>
  target?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );

/** Opens the popover (unless it is open), marks the kind of link, types and presses Enter. */
async function add(
  fixture: { whenStable: () => Promise<unknown> },
  root: HTMLElement,
  kind: string,
  target: string,
) {
  if (!field()) {
    root.querySelector<HTMLButtonElement>('.add-toggle')?.click();
    await fixture.whenStable();
  }
  document.querySelector<HTMLButtonElement>('.kind-button')?.click();
  await fixture.whenStable();
  const item = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((i) => i.querySelector('.kind-name')?.textContent?.trim() === kind);
  if (!item) throw new Error(`no kind ${kind}`);
  item.click();
  await fixture.whenStable();
  const input = field();
  if (!input) throw new Error('no popover');
  input.value = target;
  input.dispatchEvent(new Event('input'));
  press(input, 'Enter');
  await fixture.whenStable();
}

describe('IssueRelations', () => {
  it('groups relations by type, each with status, key, title and a link', async () => {
    setup([
      relation(7, 'relates'),
      relation(3, 'blocks', {
        issue: { ...relation(3, 'blocks').issue, status: ref('done') },
      }),
      relation(5, 'blocked_by'),
    ]);
    const { root } = await render();
    expect([...root.querySelectorAll('h3')].map(text)).toEqual([
      'Blocks',
      'Blocked by',
      'Related to',
    ]);
    const first = root.querySelector('.relation');
    expect(text(first)).toContain('Done');
    expect(text(first)).toContain('VX-3 Issue 3');
    expect(first?.querySelector('a')?.getAttribute('href')).toBe(
      '/issues/VX-3',
    );
  });

  it('says when there are none, and shows a viewer no form or remove buttons', async () => {
    setup([relation(3, 'blocks')]);
    const { root } = await render(false);
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
    TestBed.resetTestingModule();
    setup([]);
    const empty = await render(false);
    expect(text(empty.root)).toContain('No relations.');
  });

  it('adds a relation by key and reloads the list', async () => {
    const { api } = setup([]);
    const { fixture, root } = await render();
    api.relations.mockResolvedValue([relation(3, 'blocked_by')]);
    await add(fixture, root, 'Blocked by', ' vx-3 ');
    expect(api.addRelation).toHaveBeenCalledWith(
      ISSUE_ID,
      { type: 'blocked_by', target: 'vx-3' },
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expect(text(root)).toContain('Blocked by VX-3 added');
    expect(root.querySelectorAll('.relation')).toHaveLength(1);
    // Linked: the popover closes and focus goes back to "+".
    await vi.waitFor(() => expect(field()).toBeNull());
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(root.querySelector('.add-toggle')),
    );
  });

  it('finds issues by words and links the one chosen with the arrows', async () => {
    const { api } = setup([]);
    const issue = (n: number) => ({ key: `VX-${n}`, title: `Issue ${n}` });
    api.listAll.mockResolvedValue({
      issues: [issue(4), issue(5)],
      nextBefore: null,
      people: [],
    } as never);
    const { fixture, root } = await render();
    root.querySelector<HTMLButtonElement>('.add-toggle')?.click();
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[role="option"]')).toHaveLength(2),
    );
    // The field takes focus, named like the "+" that opened it.
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    expect(
      document.querySelector('tui-dropdown')?.getAttribute('aria-label'),
    ).toBe('Add a relation');
    // Related is the kind until another is marked.
    expect(text(document.querySelector('.kind-button'))).toBe('Related to');
    press(field(), 'ArrowDown');
    await fixture.whenStable();
    expect(field()?.getAttribute('aria-activedescendant')).toMatch(/-1$/);
    press(field(), 'Enter');
    await fixture.whenStable();
    expect(api.addRelation.mock.calls[0][1]).toEqual({
      type: 'relates',
      target: 'VX-5',
    });
  });

  it('closes the kind menu, then the popover, with Escape', async () => {
    setup([]);
    const { fixture, root } = await render();
    root.querySelector<HTMLButtonElement>('.add-toggle')?.click();
    await fixture.whenStable();
    document.querySelector<HTMLButtonElement>('.kind-button')?.click();
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('role')).toBe(
        'menuitemradio',
      ),
    );
    // The menu opens at the kind marked now, Related to.
    expect(text(document.activeElement)).toContain('Related to');
    press(document.activeElement, 'ArrowUp');
    expect(text(document.activeElement)).toContain('Blocks');
    press(document.activeElement, 'Escape');
    await fixture.whenStable();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(field()).not.toBeNull();
    press(field(), 'Escape');
    await fixture.whenStable();
    await vi.waitFor(() => expect(field()).toBeNull());
  });

  it('turns refusals into plain sentences tied to the field', async () => {
    const { api } = setup([]);
    const { fixture, root } = await render();
    const input = field;
    const error = () => text(document.querySelector('.popover .error'));
    for (const [failure, message] of [
      [httpError(422, 'RELATION_CYCLE'), 'block each other'],
      [httpError(409, 'RELATION_EXISTS'), 'already have this relation'],
      [httpError(422, 'RELATION_OTHER_PROJECT'), 'Only issues of this project'],
      [httpError(404), 'No issue VX-99 in this project.'],
    ] as const) {
      api.addRelation.mockRejectedValueOnce(failure);
      await add(fixture, root, 'Blocks', 'vx-99');
      expect(error()).toContain(message);
      expect(input()?.getAttribute('aria-invalid')).toBe('true');
      expect(input()?.getAttribute('aria-describedby')).toBe(
        document.querySelector('.popover .error')?.id,
      );
      await vi.waitFor(() => expect(document.activeElement).toBe(input()));
    }
    await add(fixture, root, 'Blocks', '   ');
    expect(error()).toContain('Enter the key of an issue');
  });

  it('removes a relation at its version; a stale one just refreshes the list', async () => {
    const { api } = setup([relation(3, 'blocks', { version: 1 })]);
    const { fixture, root } = await render();
    api.relations.mockResolvedValue([]);
    root
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Remove: Blocks VX-3"]',
      )
      ?.click();
    await fixture.whenStable();
    expect(api.removeRelation).toHaveBeenCalledWith(
      ISSUE_ID,
      relation(3, 'blocks').id,
      1,
      expect.any(String),
    );
    expect(text(root)).toContain('Blocks VX-3 removed');
    expect(text(root)).toContain('No relations.');

    TestBed.resetTestingModule();
    const stale = setup([relation(4, 'relates')]);
    stale.api.removeRelation.mockRejectedValueOnce(
      httpError(409, 'VERSION_CONFLICT'),
    );
    const second = await render();
    second.root
      .querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')
      ?.click();
    await second.fixture.whenStable();
    expect(text(second.root)).toContain('The relations changed meanwhile');
    expect(stale.api.relations).toHaveBeenCalledTimes(2);
  });
});
