// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import type { Issue } from '@vectora-os/contracts';
import { IssuesApi } from './issues.api';
import { NewIssueDialog } from './new-issue-dialog';
import { STATUSES, ref } from './statuses.testing';

const ISSUE: Issue = {
  id: '5e1c7a2b-3d4f-4a6b-8c9d-0e1f2a3b4c5d',
  key: 'VX-7',
  projectId: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  projectKey: 'VX',
  number: 7,
  title: 'Write the docs',
  description: '',
  status: ref('todo'),
  priority: 'high',
  assigneeId: null,
  createdBy: null,
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
};

@Component({
  imports: [NewIssueDialog, TuiRoot],
  template: `<tui-root
    ><vec-new-issue-dialog
      projectKey="VX"
      [statuses]="statuses"
      [(open)]="open"
      (created)="created.push($event)"
  /></tui-root>`,
})
class Host {
  readonly open = signal(true);
  readonly statuses = STATUSES;
  readonly created: Issue[] = [];
}

function setup() {
  const api = { create: vi.fn(async (): Promise<Issue> => ISSUE) };
  TestBed.configureTestingModule({
    providers: [provideTaiga(), { provide: IssuesApi, useValue: api }],
  });
  const fixture = TestBed.createComponent(Host);
  return { api, fixture };
}

const dialog = () => document.querySelector('tui-dialog') as HTMLElement;

function fill(selector: string, value: string) {
  const field = dialog().querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  );
  if (!field) throw new Error(`no field ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

/** Opens a Taiga select and clicks the option with this label. */
async function choose(
  fixture: { whenStable: () => Promise<unknown> },
  control: string,
  label: string,
) {
  dialog()
    .querySelector<HTMLInputElement>(`input[formcontrolname="${control}"]`)
    ?.click();
  await fixture.whenStable();
  const option = [
    ...document.querySelectorAll<HTMLButtonElement>('[tuiOption]'),
  ].find((o) => o.textContent?.trim() === label);
  if (!option) throw new Error(`no option ${label}`);
  option.click();
  await fixture.whenStable();
}

const submit = () =>
  dialog().querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

describe('NewIssueDialog', () => {
  it('creates the issue with its title, description, status and priority', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    fill('input[formcontrolname="title"]', '  Write the docs  ');
    fill('textarea', 'Start with the API');
    await choose(fixture, 'status', 'Todo');
    await choose(fixture, 'priority', 'High');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      {
        title: 'Write the docs',
        description: 'Start with the API',
        statusId: ref('todo').id,
        priority: 'high',
      },
      expect.any(String),
    );
    expect(fixture.componentInstance.created).toEqual([ISSUE]);
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it("starts in the project's default status", async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    expect(
      dialog().querySelector<HTMLInputElement>(
        'input[formcontrolname="status"]',
      )?.value,
    ).toBe('Backlog');
    fill('input[formcontrolname="title"]', 'Default');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({ statusId: ref('backlog').id }),
      expect.any(String),
    );
  });

  it('refuses an empty title without asking the server', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    submit();
    await fixture.whenStable();
    expect(api.create).not.toHaveBeenCalled();
    const title = dialog().querySelector('input[formcontrolname="title"]');
    expect(document.activeElement).toBe(title);
  });

  it('keeps the draft and the key after a failure, so a retry creates one issue', async () => {
    const { api, fixture } = setup();
    api.create.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    await fixture.whenStable();
    fill('input[formcontrolname="title"]', 'Once');
    submit();
    await fixture.whenStable();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      'Cannot reach the server',
    );
    expect(fixture.componentInstance.open()).toBe(true);
    submit();
    await fixture.whenStable();
    const [first, second] = api.create.mock.calls as unknown as [
      unknown,
      unknown,
      string,
    ][];
    expect(second[2]).toBe(first[2]);
    expect(fixture.componentInstance.created).toEqual([ISSUE]);
  });
});
