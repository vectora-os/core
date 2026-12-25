// SPDX-License-Identifier: AGPL-3.0-only
import { PRIORITY_LABEL } from './issue-display';
import { en } from '@vectora-os/i18n';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, model, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By, Title } from '@angular/platform-browser';
import {
  Router,
  provideRouter,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { FormGroup } from '@angular/forms';
import { provideTaiga } from '@taiga-ui/core';
import {
  type CurrentUser,
  type Issue,
  type IssueHistoryEntry,
  type ProjectPerson,
  type Project,
  type UpdateIssueRequest,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { DocumentsApi } from '../documents/documents.api';
import { PageCommands } from '../command-palette/page-commands';
import { ProjectsApi } from '../projects/projects.api';
import { IssueConflictDialog } from './conflict-dialog';
import {
  IssuePage,
  MARK_WINDOW_MS,
  PICK_DELAY_MS,
  UNASSIGNED,
} from './issue.page';
import { LinkPopover } from './link-popover';
import { IssuesApi } from './issues.api';
import { VecPicker } from '../picker/picker';
import { S, STATUSES, codeOf, hist, ref } from './statuses.testing';

/** The dialog's inputs and outputs without Taiga's portal, which needs `tui-root`. */
@Component({ selector: 'vec-issue-conflict-dialog', template: '' })
class StubConflict {
  readonly open = model(false);
  readonly issueKey = input.required<string>();
  readonly reapply = output();
  readonly discard = output();
}

const ME: CurrentUser = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'dev@example.test',
  instanceAdmin: false,
};
const ANA = {
  id: '1a2b3c4d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'ana@example.test',
};

const PROJECT: Project = {
  id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'VX',
  name: 'Vectora',
  description: '',
  version: 1,
  updatedAt: '2026-12-04T09:00:00.000Z',
  department: null,
  role: 'owner',
};

const ISSUE: Issue = {
  id: '5e1c7a2b-3d4f-4a6b-8c9d-0e1f2a3b4c5d',
  key: 'VX-12',
  projectId: PROJECT.id,
  projectKey: 'VX',
  number: 12,
  title: 'Fix the login timing',
  description: 'Steps:\n\n1. **Open** sign-in',
  status: ref('todo'),
  priority: 'high',
  assigneeId: null,
  createdBy: ANA.id,
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
};

const HISTORY: IssueHistoryEntry[] = [
  {
    fromStatus: null,
    toStatus: hist('backlog'),
    changedBy: ANA.id,
    changedAt: '2026-12-04T09:00:00.000Z',
  },
  {
    fromStatus: hist('backlog'),
    toStatus: hist('todo'),
    changedBy: ME.id,
    changedAt: '2026-12-04T10:00:00.000Z',
  },
];

const conflict = () =>
  new HttpErrorResponse({
    status: 409,
    error: { statusCode: 409, code: 'VERSION_CONFLICT', currentVersion: 2 },
  });

const text = (root: Element | null) =>
  root?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function setup(role: ProjectPerson['role'] = 'member') {
  const issues = {
    get: vi.fn<(ref: string) => Promise<Issue>>(async () => ISSUE),
    history: vi.fn(async (): Promise<IssueHistoryEntry[]> => HISTORY),
    relations: vi.fn(async () => []),
    listAll: vi.fn(async () => ({ issues: [], nextBefore: null, people: [] })),
    statuses: vi.fn(async () => STATUSES),
    update: vi.fn<
      (ref: string, request: UpdateIssueRequest, key: string) => Promise<Issue>
    >(async (_, { statusId, ...request }) => {
      const code = codeOf(statusId);
      return {
        ...ISSUE,
        ...request,
        ...(code && { status: ref(code) }),
        version: request.expectedVersion + 1,
      };
    }),
  };
  const projects = {
    get: vi.fn(async (): Promise<Project> => PROJECT),
    people: vi.fn(async (): Promise<ProjectPerson[]> => [
      { userId: ME.id, email: ME.email, role, inherited: false },
      { userId: ANA.id, email: ANA.email, role: 'owner', inherited: false },
    ]),
  };
  const nothing = { nextBefore: null, people: [] };
  const documents = {
    documentsOf: async () => [],
    listAll: async () => ({ documents: [], ...nothing }),
  };
  TestBed.overrideComponent(IssuePage, {
    remove: { imports: [IssueConflictDialog] },
    add: { imports: [StubConflict] },
  });
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter(
        [{ path: 'issues/:issueRef', component: IssuePage }],
        withComponentInputBinding({ queryParams: false }),
      ),
      { provide: IssuesApi, useValue: issues },
      { provide: ProjectsApi, useValue: projects },
      { provide: DocumentsApi, useValue: documents },
      { provide: AuthService, useValue: { user: signal(ME) } },
    ],
  });
  return { issues, projects };
}

async function open(url = '/issues/VX-12') {
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  page = harness.routeDebugElement?.componentInstance as typeof page;
  const dialog = () =>
    harness.fixture.debugElement.query(By.directive(StubConflict))
      .componentInstance as StubConflict;
  return { harness, root, dialog };
}

async function settle(harness: RouterTestingHarness) {
  await new Promise((r) => setTimeout(r, PICK_DELAY_MS + 50));
  await harness.fixture.whenStable();
  harness.detectChanges();
}

/** The page on screen, for choosing in its pickers (their lists open in Taiga's portal). */
let page: { properties: FormGroup } | undefined;

/** Chooses a value in a picker by its label, as a click on the option does. */
function pick(_root: HTMLElement, field: string, label: string) {
  const values: Record<string, string> = {
    ...Object.fromEntries(STATUSES.map((s) => [s.name, s.id])),
    ...Object.fromEntries(
      Object.entries(PRIORITY_LABEL).map(([v, key]) => [en[key], v]),
    ),
    [ANA.email]: ANA.id,
    [ME.email]: ME.id,
    Unassigned: UNASSIGNED,
  };
  page?.properties.get(field)?.setValue(values[label]);
}

const FIELD_LABEL: Record<string, string> = {
  status: 'Status',
  priority: 'Priority',
  assignee: 'Assignee',
};

/** What a picker shows: its button is named "<property>: <value>". */
const shown = (root: HTMLElement, field: string) =>
  root
    .querySelector(`vec-picker button[aria-label^="${FIELD_LABEL[field]}: "]`)
    ?.getAttribute('aria-label')
    ?.slice(FIELD_LABEL[field].length + 2);

describe('IssuePage', () => {
  it('shows the issue: key and title, Markdown description, properties and status history', async () => {
    setup();
    const { root } = await open();
    expect(text(root.querySelector('h1'))).toBe('VX-12 Fix the login timing');
    expect(TestBed.inject(Title).getTitle()).toBe(
      'VX-12 Fix the login timing · Vectora OS',
    );
    expect(root.querySelector('vec-markdown strong')?.textContent).toBe('Open');
    const history = [...root.querySelectorAll('.history-entry')].map(text);
    expect(history[0]).toContain('Created in Backlog');
    expect(history[0]).toContain(ANA.email);
    expect(history[1]).toContain('Backlog → Todo');
    expect(history[1]).toContain(ME.email);
    expect(shown(root, 'status')).toBe('Todo');
    expect(shown(root, 'assignee')).toBe('Unassigned');
  });

  it('shows a viewer the properties as text, with no way to change them', async () => {
    setup('viewer');
    const { root } = await open();
    expect(root.querySelector('select')).toBeNull();
    expect(text(root)).not.toContain('Edit');
    expect(text(root.querySelector('.properties'))).toContain('Todo');
    expect(text(root.querySelector('.properties'))).toContain('High');
    // Someone who only reads can copy the key, and no more.
    expect(
      TestBed.inject(PageCommands)
        .subjectFor(null)
        ?.commands.map((c) => c.label),
    ).toEqual(['Copy key']);
  });

  it('opens an old key, a UUID or another case under the current key, loading once', async () => {
    const { issues } = setup();
    await open('/issues/old-7');
    await new Promise((r) => setTimeout(r));
    expect(TestBed.inject(Router).url).toBe('/issues/VX-12');
    expect(issues.get).toHaveBeenCalledTimes(1);
  });

  it('reads an issue without a role like one that does not exist', async () => {
    const { issues } = setup();
    issues.get.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
    const { root } = await open('/issues/VX-99');
    expect(text(root.querySelector('h1'))).toBe('Issue not found');
  });

  it('saves a new status at the version seen and refreshes the history', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    pick(root, 'status', 'Done');
    await settle(harness);
    expect(issues.update).toHaveBeenCalledOnce();
    const [ref, request, key] = issues.update.mock.calls[0];
    expect(ref).toBe(ISSUE.id);
    expect(request).toEqual({ statusId: S.done.id, expectedVersion: 1 });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(issues.history).toHaveBeenCalledTimes(2);
    expect(text(root)).toContain('VX-12 saved');
  });

  it('saves once after quick arrow presses, with the last choice', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    pick(root, 'priority', 'Medium');
    pick(root, 'priority', 'Low');
    pick(root, 'priority', 'Urgent');
    await settle(harness);
    expect(issues.update).toHaveBeenCalledOnce();
    expect(issues.update.mock.calls[0][1]).toEqual({
      priority: 'urgent',
      expectedVersion: 1,
    });
  });

  it('assigns a member and unassigns', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    pick(root, 'assignee', ANA.email);
    await settle(harness);
    expect(issues.update.mock.calls[0][1]).toEqual({
      assigneeId: ANA.id,
      expectedVersion: 1,
    });
    pick(root, 'assignee', 'Unassigned');
    await settle(harness);
    expect(issues.update.mock.calls[1][1]).toEqual({
      assigneeId: null,
      expectedVersion: 2,
    });
  });

  const press = (code: string, target: EventTarget = document.body) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        code,
        key: code.startsWith('Key') ? code.slice(3).toLowerCase() : code,
        bubbles: true,
        cancelable: true,
      }),
    );
  const titleField = (root: HTMLElement) =>
    root.querySelector<HTMLInputElement>('input[data-title]');
  const type = (field: HTMLInputElement | null, value: string) => {
    if (!field) throw new Error('no field');
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };

  it('turns the title into a field with E or F2; Enter saves only the title', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    expect(root.querySelector('.edit-button')).toBeNull();
    for (const code of ['KeyE', 'F2']) {
      press(code);
      await harness.fixture.whenStable();
      expect(document.activeElement).toBe(titleField(root));
      expect(titleField(root)?.value).toBe(ISSUE.title);
      press('Escape', titleField(root) as HTMLInputElement);
      await harness.fixture.whenStable();
      expect(titleField(root)).toBeNull();
      expect(document.activeElement).toBe(root.querySelector('h1 [data-edit]'));
    }
    expect(issues.update).not.toHaveBeenCalled();

    press('KeyE');
    await harness.fixture.whenStable();
    type(titleField(root), '  Fix the sign-in timing ');
    press('Enter', titleField(root) as HTMLInputElement);
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(issues.update.mock.calls[0][1]).toEqual({
      title: 'Fix the sign-in timing',
      expectedVersion: 1,
    });
    expect(text(root.querySelector('h1'))).toBe('VX-12 Fix the sign-in timing');
    expect(titleField(root)).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('h1 [data-edit]'));
  });

  it('keeps an emptied title open on Enter, and puts the old one back when left', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    press('KeyE');
    await harness.fixture.whenStable();
    type(titleField(root), '   ');
    press('Enter', titleField(root) as HTMLInputElement);
    await harness.fixture.whenStable();
    expect(titleField(root)?.getAttribute('aria-invalid')).toBe('true');
    titleField(root)?.dispatchEvent(new FocusEvent('blur'));
    await harness.fixture.whenStable();
    expect(titleField(root)).toBeNull();
    expect(text(root.querySelector('h1'))).toBe('VX-12 Fix the login timing');
    expect(issues.update).not.toHaveBeenCalled();
  });

  it('saves the title when focus leaves the field', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    press('KeyE');
    await harness.fixture.whenStable();
    type(titleField(root), 'Left behind');
    titleField(root)?.dispatchEvent(new FocusEvent('blur'));
    await harness.fixture.whenStable();
    expect(issues.update.mock.calls[0][1]).toEqual({
      title: 'Left behind',
      expectedVersion: 1,
    });
  });

  it('edits what is clicked: the title or the description, but not a link in it', async () => {
    const { issues } = setup();
    issues.get.mockResolvedValue({
      ...ISSUE,
      description: 'See [this](https://example.com).',
    });
    const { harness, root } = await open();
    const click = async (selector: string) => {
      const target = root.querySelector<HTMLElement>(selector);
      target?.addEventListener('click', (e) => e.preventDefault());
      target?.click();
      await harness.fixture.whenStable();
    };
    await click('vec-markdown a');
    expect(root.querySelector('vec-markdown-editor')).toBeNull();
    await click('vec-markdown p');
    // The editor loads in place with the first edit, then takes focus; the text stays laid out.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(root.querySelector('.ProseMirror')),
    );
    expect(root.querySelector('vec-markdown-editor.bare')).not.toBeNull();
    press('Escape', document.activeElement as HTMLElement);
    await harness.fixture.whenStable();
    expect(root.querySelector('vec-markdown-editor')).toBeNull();
    await click('h1 [data-edit]');
    expect(document.activeElement).toBe(titleField(root));
    expect(issues.update).not.toHaveBeenCalled();
  });

  it('saves only the description, with Ctrl+Enter or when focus leaves it', async () => {
    const { issues } = setup();
    const { harness, root } = await open();
    root.querySelector<HTMLButtonElement>('.description-edit')?.click();
    await harness.fixture.whenStable();
    const editor = await vi.waitFor(() => {
      const found = root.querySelector('.ProseMirror');
      if (!found) throw new Error('no editor yet');
      return found as HTMLElement & {
        editor: { commands: { setContent: (v: string, o: object) => void } };
      };
    });
    editor.editor.commands.setContent('Only the text', {
      contentType: 'markdown',
    });
    editor.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
      }),
    );
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(issues.update.mock.calls[0][1]).toEqual({
      description: 'Only the text',
      expectedVersion: 1,
    });
    expect(root.querySelector('vec-markdown-editor')).toBeNull();
    expect(text(root.querySelector('vec-markdown'))).toBe('Only the text');

    root.querySelector<HTMLButtonElement>('.description-edit')?.click();
    await harness.fixture.whenStable();
    const again = await vi.waitFor(() => {
      const found = root.querySelector('.ProseMirror');
      if (!found) throw new Error('no editor yet');
      return found as typeof editor;
    });
    again.editor.commands.setContent('Saved on leaving', {
      contentType: 'markdown',
    });
    root
      .querySelector('.description-editor')
      ?.dispatchEvent(
        new FocusEvent('focusout', { bubbles: true, relatedTarget: null }),
      );
    await harness.fixture.whenStable();
    expect(issues.update.mock.calls[1][1]).toEqual({
      description: 'Saved on leaving',
      expectedVersion: 2,
    });
  });

  it('says "Blocked by" above the description, with the blocking issues', async () => {
    const { issues } = setup();
    const blocker = {
      id: '9a8b7c6d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
      type: 'blocked_by' as const,
      issue: {
        id: '8a8b7c6d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
        key: 'VX-3',
        title: 'Rate limits',
        status: ref('todo'),
      },
      version: 1,
      createdBy: ME.id,
      createdAt: ISSUE.createdAt,
    };
    issues.relations.mockResolvedValue([
      blocker,
      {
        ...blocker,
        id: '7a8b7c6d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
        type: 'relates',
      },
    ] as never);
    const { harness, root } = await open();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const blocked = root.querySelector('.blocked');
    expect(text(blocked)).toBe('Blocked by VX-3 Rate limits');
    expect(blocked?.querySelector('tui-icon')).not.toBeNull();
    // Above the description.
    expect(
      blocked?.compareDocumentPosition(
        root.querySelector('.description') as Node,
      ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('a viewer clicks on the text and nothing happens', async () => {
    setup('viewer');
    const { harness, root } = await open();
    root.querySelector<HTMLElement>('h1 .title-text')?.click();
    root.querySelector<HTMLElement>('vec-markdown p')?.click();
    await harness.fixture.whenStable();
    expect(titleField(root)).toBeNull();
    expect(root.querySelector('vec-markdown-editor')).toBeNull();
  });

  it('closes the title on a conflict dropped for the latest version', async () => {
    const { issues } = setup();
    issues.update.mockRejectedValueOnce(conflict());
    const { harness, root, dialog } = await open();
    press('KeyE');
    await harness.fixture.whenStable();
    type(titleField(root), 'Mine');
    press('Enter', titleField(root) as HTMLInputElement);
    await harness.fixture.whenStable();
    expect(dialog().open()).toBe(true);
    issues.get.mockResolvedValue({ ...ISSUE, version: 2, title: 'Theirs' });
    dialog().discard.emit();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(titleField(root)).toBeNull();
    expect(text(root.querySelector('h1'))).toBe('VX-12 Theirs');
  });

  it('on a version conflict saves nothing and offers to apply the change on top of the latest', async () => {
    const { issues } = setup();
    issues.update.mockRejectedValueOnce(conflict());
    const latest = { ...ISSUE, version: 2, title: 'Changed by Ana' };
    const { harness, root, dialog } = await open();
    pick(root, 'status', 'In review');
    await settle(harness);
    expect(dialog().open()).toBe(true);

    issues.get.mockResolvedValue(latest);
    dialog().reapply.emit();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(issues.update).toHaveBeenCalledTimes(2);
    expect(issues.update.mock.calls[1][1]).toEqual({
      statusId: ref('in_review').id,
      expectedVersion: 2,
    });
    // A new body means a new key: the first attempt was refused, not lost.
    expect(issues.update.mock.calls[1][2]).not.toBe(
      issues.update.mock.calls[0][2],
    );
    expect(dialog().open()).toBe(false);
  });

  it('can drop the change and show the latest version instead', async () => {
    const { issues } = setup();
    issues.update.mockRejectedValueOnce(conflict());
    const { harness, root, dialog } = await open();
    pick(root, 'priority', 'Low');
    await settle(harness);
    issues.get.mockResolvedValue({ ...ISSUE, version: 2, priority: 'urgent' });
    dialog().discard.emit();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(issues.update).toHaveBeenCalledOnce();
    harness.detectChanges();
    expect(shown(root, 'priority')).toBe('Urgent');
  });

  it('goes to status, priority, assignee, a new relation and a document with S, P, A, R, L and M + a letter, and offers them in the palette', async () => {
    setup();
    const { harness } = await open();
    // R and L open the link popovers of their blocks, M and a letter with a kind of relation.
    const linked = vi
      .spyOn(LinkPopover.prototype, 'openMenu')
      .mockImplementation(() => undefined);
    for (const codes of [
      ['KeyR'],
      ['KeyL'],
      ['KeyM', 'KeyB'],
      ['KeyM', 'KeyX'],
      ['KeyM', 'KeyM'],
    ]) {
      for (const code of codes) {
        (document.activeElement as HTMLElement | null)?.blur();
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { code, bubbles: true }),
        );
      }
      await harness.fixture.whenStable();
    }
    expect(
      linked.mock.calls.map((args, i) => [
        (linked.mock.contexts[i] as LinkPopover).label(),
        args[0],
      ]),
    ).toEqual([
      ['Add a relation', undefined],
      ['Link a document', undefined],
      ['Add a relation', 'blocked_by'],
      ['Add a relation', 'blocks'],
      ['Add a relation', 'duplicates'],
    ]);
    linked.mockRestore();
    // M and then a letter too late, or not a kind, is not a link.
    const late = vi
      .spyOn(LinkPopover.prototype, 'openMenu')
      .mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyM', bubbles: true }),
    );
    vi.setSystemTime(Date.now() + MARK_WINDOW_MS + 10);
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyB', bubbles: true }),
    );
    vi.useRealTimers();
    expect(late).not.toHaveBeenCalled();
    late.mockRestore();
    // Each key opens its property's menu. The menu itself (Taiga's portal, which needs tui-root
    // that this spec leaves out) is covered by picker.spec.ts and the e2e.
    const opened = vi
      .spyOn(VecPicker.prototype, 'openMenu')
      .mockImplementation(() => undefined);
    for (const [code, label] of [
      ['KeyS', 'Status'],
      ['KeyP', 'Priority'],
      ['KeyA', 'Assignee'],
    ]) {
      (document.activeElement as HTMLElement | null)?.blur();
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { code, bubbles: true }),
      );
      await harness.fixture.whenStable();
      const picker = opened.mock.contexts.at(-1) as VecPicker | undefined;
      expect(picker?.label()).toBe(label);
    }
    expect(opened).toHaveBeenCalledTimes(3);
    opened.mockRestore();
    const subject = TestBed.inject(PageCommands).subjectFor(null);
    expect([subject?.key, subject?.commands.length]).toEqual(['VX-12', 7]);
    expect(subject?.commands.map((c) => [c.label, c.shortcut])).toEqual([
      ['Change status…', 'S'],
      ['Set priority…', 'P'],
      ['Assign to…', 'A'],
      ['Edit VX-12', 'E'],
      ['Add a relation to VX-12', 'R'],
      ['Link a document to VX-12', 'L'],
      ['Copy key', undefined],
    ]);
  });
});
