// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import type { Issue, UpdateIssueRequest } from '@vectora-os/contracts';
import { PageCommands } from '../command-palette/page-commands';
import { IssueList } from './issue-list';
import { IssuesApi } from './issues.api';
import { S, STATUSES, STATUS_PROJECT_ID, ref } from './statuses.testing';

const ANA = {
  userId: '1a2b3c4d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'ana@example.test',
};
const issue = (n: number, extra: Partial<Issue> = {}): Issue => ({
  id: `id-${n}`,
  key: `VX-${n}`,
  projectId: STATUS_PROJECT_ID,
  projectKey: 'VX',
  number: n,
  title: `Issue ${n}`,
  description: '',
  status: ref('todo'),
  priority: 'none',
  assigneeId: null,
  createdBy: null,
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
  ...extra,
});

@Component({
  imports: [IssueList, TuiRoot],
  template: `<tui-root
    ><vec-issue-list
      [canEdit]="canEdit()"
      [emails]="emails"
      [issues]="issues()"
      [people]="people"
      [statuses]="statuses"
      (announced)="said.push($event)"
      (changed)="onChanged($event)"
  /></tui-root>`,
})
class Host {
  readonly statuses = STATUSES;
  readonly people = [ANA];
  readonly emails = new Map([[ANA.userId, ANA.email]]);
  readonly canEdit = signal(true);
  readonly issues = signal<Issue[]>([issue(1), issue(2), issue(3)]);
  readonly said: string[] = [];
  onChanged(changed: readonly Issue[]): void {
    this.issues.update((all) =>
      all.map((i) => changed.find((c) => c.id === i.id) ?? i),
    );
  }
}

async function setup(canEdit = true) {
  const api = {
    update: vi.fn<
      (id: string, request: UpdateIssueRequest, key: string) => Promise<Issue>
    >(async (id, { expectedVersion, statusId, ...change }) => ({
      ...issue(Number(id.slice(3))),
      ...change,
      ...(statusId === S.done.id && { status: ref('done') }),
      version: expectedVersion + 1,
    })),
    get: vi.fn(async (id: string) =>
      issue(Number(id.slice(3)), { title: 'Theirs', version: 7 }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([]),
      { provide: IssuesApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  host.canEdit.set(canEdit);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const link = (n: number) =>
    root.querySelector<HTMLElement>(`[data-issue="VX-${n}"] a`);
  const press = async (n: number, code: string, shiftKey = false) => {
    link(n)?.focus();
    link(n)?.dispatchEvent(
      new KeyboardEvent('keydown', { code, shiftKey, bubbles: true }),
    );
    await fixture.whenStable();
  };
  const pick = async (label: string) => {
    [...document.querySelectorAll<HTMLElement>('tui-dropdown [role="option"]')]
      .find((o) => o.textContent?.includes(label))
      ?.click();
    await fixture.whenStable();
  };
  const selected = () =>
    [...root.querySelectorAll('.item_selected')].map((r) =>
      r.getAttribute('data-issue'),
    );
  const bar = () => root.querySelector('vec-bulk-bar [role="region"]');
  return { api, host, fixture, root, link, press, pick, selected, bar };
}

const sent = (api: { update: ReturnType<typeof vi.fn> }) =>
  api.update.mock.calls.map(([id, request]) => [id, request]);

describe('IssueList: changing the selection', () => {
  it('changes every selected issue at its own version, then lets them go', async () => {
    const { api, host, press, pick, selected, bar, link } = await setup();
    host.issues.set([
      issue(1),
      issue(2, { version: 4 }),
      issue(3, { status: ref('done') }),
    ]);
    await press(1, 'KeyX');
    await press(2, 'KeyX');
    await press(3, 'KeyX');
    expect(selected()).toEqual(['VX-1', 'VX-2', 'VX-3']);
    await press(1, 'KeyS');
    await pick('Done');
    // The third has the status already: nothing to send.
    expect(sent(api)).toEqual([
      ['id-1', { statusId: S.done.id, expectedVersion: 1 }],
      ['id-2', { statusId: S.done.id, expectedVersion: 4 }],
    ]);
    const keys = api.update.mock.calls.map(([, , key]) => key);
    expect(new Set(keys).size).toBe(2);
    expect(host.said).toEqual(['2 changed']);
    expect(selected()).toEqual([]);
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(link(1));
  });

  it('keeps what did not go through selected, says so, and tries it again', async () => {
    const { api, host, press, pick, selected, bar, root } = await setup();
    api.update.mockImplementation(async (id, request) => {
      if (id === 'id-1')
        throw new HttpErrorResponse({
          status: 409,
          error: { statusCode: 409, code: 'VERSION_CONFLICT' },
        });
      if (id === 'id-2') throw new HttpErrorResponse({ status: 0 });
      return issue(3, { priority: 'high', version: request.expectedVersion });
    });
    for (const n of [1, 2, 3]) await press(n, 'KeyX');
    await press(3, 'KeyP');
    await pick('High');
    expect(host.said).toEqual(['1 changed, 1 conflict, 1 failed']);
    expect(bar()?.textContent).toContain('1 changed, 1 conflict, 1 failed');
    expect(selected()).toEqual(['VX-1', 'VX-2']);
    // Someone else's change is on screen, not overwritten.
    expect(root.querySelector('[data-issue="VX-1"]')?.textContent).toContain(
      'Theirs',
    );

    const first = api.update.mock.calls.find(([id]) => id === 'id-2')?.[2];
    api.update.mockClear();
    await press(1, 'KeyP');
    await pick('High');
    expect(sent(api)).toEqual([
      ['id-1', { priority: 'high', expectedVersion: 7 }],
      ['id-2', { priority: 'high', expectedVersion: 1 }],
    ]);
    // The lost answer: the same request with the same key, so nothing is done twice.
    expect(api.update.mock.calls[1]?.[2]).toBe(first);
  });

  it('without a selection the key is about the issue in focus', async () => {
    const { api, press, pick } = await setup();
    await press(2, 'KeyA');
    await pick(ANA.email);
    expect(sent(api)).toEqual([
      ['id-2', { assigneeId: ANA.userId, expectedVersion: 1 }],
    ]);
  });

  it('tells the palette about the issue in focus, and changes that one', async () => {
    const { api, host, press, pick, link, fixture, selected } = await setup();
    const pages = TestBed.inject(PageCommands);
    expect(pages.subjectFor(document.body)).toBeNull();
    await press(1, 'KeyX');
    link(2)?.focus();
    const subject = pages.subjectFor(document.activeElement);
    expect([subject?.key, subject?.title]).toEqual(['VX-2', 'Issue 2']);
    expect(subject?.commands.map((c) => [c.label, c.shortcut])).toEqual([
      ['Open', 'Enter'],
      ['Change status…', 'S'],
      ['Set priority…', 'P'],
      ['Assign to…', 'A'],
      ['Copy key', undefined],
    ]);
    subject?.commands[2]?.run();
    await vi.waitFor(() =>
      expect(document.querySelector('tui-dropdown')).not.toBeNull(),
    );
    expect(selected()).toEqual(['VX-2']);
    await pick('Low');
    expect(sent(api)).toEqual([
      ['id-2', { priority: 'low', expectedVersion: 1 }],
    ]);
    host.canEdit.set(false);
    await fixture.whenStable();
    expect(pages.subjectFor(link(3))?.commands.map((c) => c.label)).toEqual([
      'Open',
      'Copy key',
    ]);
  });

  it('offers no changes to someone who only reads', async () => {
    const { press, bar, selected } = await setup(false);
    await press(1, 'KeyS');
    expect(selected()).toEqual([]);
    await press(1, 'KeyX');
    expect(bar()?.querySelector('vec-picker')).toBeNull();
    expect(bar()?.textContent).toContain('Copy');
  });
});
