// SPDX-License-Identifier: AGPL-3.0-only
import { DocumentLinks } from '../documents/document-links';
import { MarkdownEditor } from '../documents/markdown-editor';
import { I18n } from '../i18n/i18n';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  PendingTasks,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { type Observable, debounceTime, map, merge } from 'rxjs';
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiLink,
  TuiNotification,
} from '@taiga-ui/core';
import {
  ISSUE_DESCRIPTION_MAX_LENGTH,
  ISSUE_PRIORITIES,
  ISSUE_TITLE_MAX_LENGTH,
  type Issue,
  type IssueHistoryEntry,
  type IssuePriority,
  type IssueStatus,
  type ProjectPerson,
  type ProjectSummary,
  type UpdateIssueRequest,
} from '@vectora-os/contracts';
import { isTypingTarget } from '@vectora-os/ui';
import { AuthService } from '../auth/auth.service';
import { errorCode, errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';

import { VecMarkdown } from '../markdown/markdown';
import { IdempotentAttempt, ProjectsApi } from '../projects/projects.api';
import { IssueConflictDialog } from './conflict-dialog';
import { dialogsClosed } from './dialog-focus';
import { IssueRelations, RELATION_KINDS } from './issue-relations';
import {
  PRIORITY_LABEL,
  STATUS_ICON,
  STATUS_TYPE_LABEL,
} from './issue-display';
import { PriorityIcon } from './priority-icon';
import { IssuesApi } from './issues.api';
import { StatusLabel } from './status-label';
import { type PickerOption, VecPicker } from '../picker/picker';

type State = 'loading' | 'not-found' | 'error' | 'ready';
type Field = 'status' | 'priority' | 'assignee' | 'title' | 'description';
/** The fields of a change, without the version it was made at. */
type Change = Omit<UpdateIssueRequest, 'expectedVersion'>;

/** "Unassigned" in the assignee picker: the native select needs a value for it. */
export const UNASSIGNED = 'none';

/** How long M waits for the letter of a kind of link (M B, M X, M R, M M). */
export const MARK_WINDOW_MS = 1500;

/** How long a picker waits for more arrow presses before it saves. */
export const PICK_DELAY_MS = 300;

/**
 * `/issues/:issueRef` (VX-124): an issue by key, any case, UUID or old key. Reading and editing are
 * one view (VX-163): a click, `F2` or `E` turns the title into a field of the same size (Enter
 * saves, Escape cancels); a click turns the description (Markdown, VX-ADR-36) into the editor in
 * the same place (leaving it or Ctrl+Enter saves, Escape cancels). Status, priority and assignee are changed from
 * the side panel (`S`, `P`, `A`) and saved at once; relations are added with `R` (VX-125), documents with `L` (VX-16). Every change carries the version it was made at;
 * if someone changed the issue meanwhile, a dialog offers the latest version or the change on top.
 */
@Component({
  selector: 'vec-issue-page',
  imports: [
    PriorityIcon,
    MarkdownEditor,
    DocumentLinks,
    IssueConflictDialog,
    IssueRelations,
    ReactiveFormsModule,
    RouterLink,
    StatusLabel,
    TuiButton,
    TuiError,
    TuiIcon,
    TuiLink,
    TuiNotification,
    VecMarkdown,
    VecPicker,
  ],
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
    '(click)': 'onClick($event)',
    '[class.editable]': 'canEdit()',
  },
  templateUrl: './issue.page.html',
  styleUrls: [
    '../projects/projects.less',
    './issues.less',
    './issue-relations.less',
    './issue.page.less',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuePage {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly api = inject(IssuesApi);
  private readonly projects = inject(ProjectsApi);
  private readonly pending = inject(PendingTasks);
  private readonly auth = inject(AuthService);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly attempt = new IdempotentAttempt();
  private readonly relationsBlock = viewChild(IssueRelations);
  private readonly documentLinks = viewChild(DocumentLinks);
  private readonly descriptionEditor = viewChild(MarkdownEditor);
  /** The description is to take focus once its editor has loaded. */
  private readonly focusDescription = signal(false);

  /** Bound from the route parameter (withComponentInputBinding). */
  readonly issueRef = input.required<string>();

  protected readonly priorityLabel = PRIORITY_LABEL;
  protected readonly statusIcon = STATUS_ICON;
  protected readonly ago = this.i18n.ago;

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal('');
  protected readonly issue = signal<Issue | null>(null);
  protected readonly project = signal<ProjectSummary | null>(null);
  protected readonly members = signal<ProjectPerson[]>([]);
  protected readonly history = signal<IssueHistoryEntry[]>([]);
  /** The project's statuses, in its order (VX-130): what the status picker offers. */
  protected readonly projectStatuses = signal<IssueStatus[]>([]);
  private readonly statusById = computed(
    () => new Map(this.projectStatuses().map((s) => [s.id, s])),
  );
  /** The status picker's options: the project's statuses, found by their type's name too. */
  protected readonly statusOptions = computed<PickerOption[]>(() =>
    this.projectStatuses().map((s) => ({
      id: s.id,
      label: s.name,
      keywords: this.t(STATUS_TYPE_LABEL[s.type]),
    })),
  );
  /** "No priority" first, as 0; then urgent to low as 1–4 (Linear's numbers). */
  protected readonly priorityOptions = computed<PickerOption[]>(() =>
    (['none', ...ISSUE_PRIORITIES.filter((p) => p !== 'none')] as const).map(
      (p) => ({ id: p, label: this.t(PRIORITY_LABEL[p]) }),
    ),
  );
  protected readonly assigneeOptions = computed<PickerOption[]>(() =>
    this.assignees().map((id) => ({ id, label: this.assigneeName(id) })),
  );
  protected readonly unassigned = UNASSIGNED;
  protected readonly statusOf = (id: string | null | undefined) =>
    id ? this.statusById().get(id) : undefined;
  /** A status's colour token now; a deleted one (only in the history) is neutral. */
  protected readonly statusColor = (id: string | null) =>
    (id && this.statusById().get(id)?.color) || 'neutral';
  /** The title is a field now (click, F2 or E). */
  protected readonly editingTitle = signal(false);
  /** The description is the editor now (a click on it). */
  protected readonly editingDescription = signal(false);
  /** Issues this one waits for: said above the description, with the relations' own data. */
  protected readonly blockers = computed(
    () =>
      this.relationsBlock()
        ?.relations()
        .filter((r) => r.type === 'blocked_by') ?? [],
  );
  /** The field being saved; only that control shows progress (docs/ux.md §2). */
  protected readonly saving = signal<Field | null>(null);
  protected readonly saveError = signal<string | null>(null);
  private readonly statusPicker = viewChild<VecPicker>('statusPicker');
  private readonly priorityPicker = viewChild<VecPicker>('priorityPicker');
  private readonly assigneePicker = viewChild<VecPicker>('assigneePicker');
  protected readonly conflictOpen = signal(false);
  /** Announced politely: saved changes. */
  protected readonly announcement = signal('');
  /** The change the server refused for a newer version, kept for "Apply my change". */
  private conflicted: { field: Field; change: Change } | null = null;
  /** When M was pressed, waiting for the letter of a kind of link; 0 when not. */
  private markPressedAt = 0;
  /** Property changes are saved one after another. */
  private queue: Promise<void> = Promise.resolve();

  private readonly emails = computed(
    () => new Map(this.members().map((m) => [m.userId, m.email])),
  );
  protected readonly assignees = computed(() => [
    UNASSIGNED,
    ...this.members().map((m) => m.userId),
  ]);
  protected readonly assigneeName = (id: string) =>
    id === UNASSIGNED
      ? this.t('issue.unassigned')
      : (this.emails().get(id) ?? this.t('issue.formerMember'));

  /** Members and above change issues; a viewer reads (VX-ADR-31). The server checks it again. */
  protected readonly canEdit = computed(() => {
    const me = this.auth.user()?.id;
    const role = this.members().find((m) => m.userId === me)?.role;
    return role !== undefined && role !== 'viewer';
  });

  protected readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(ISSUE_TITLE_MAX_LENGTH),
      ],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(ISSUE_DESCRIPTION_MAX_LENGTH)],
    }),
  });

  protected readonly properties = new FormGroup({
    /** A status id of the project. */
    status: new FormControl<string>('', { nonNullable: true }),
    priority: new FormControl<IssuePriority>('none', { nonNullable: true }),
    assignee: new FormControl<string>(UNASSIGNED, { nonNullable: true }),
  });

  constructor() {
    effect(() => {
      const ref = this.issueRef();
      untracked(() => {
        // After the redirect from an old key or a UUID, the issue is the same one.
        const current = this.issue();
        if (current && (ref === current.key || ref === current.id)) return;
        this.load();
      });
    });

    // Arrow keys on a closed select change its value at once: wait for the user to settle, then
    // save, one change after another, each at the version the previous one left.
    const { status, priority, assignee } = this.properties.controls;
    const settle = <T>(source: Observable<T>) =>
      source.pipe(debounceTime(PICK_DELAY_MS));
    merge(
      settle(status.valueChanges).pipe(
        map((value) => ['status', { statusId: value }] as const),
      ),
      settle(priority.valueChanges).pipe(
        map((value) => ['priority', { priority: value }] as const),
      ),
      settle(assignee.valueChanges).pipe(
        map(
          (value) =>
            [
              'assignee',
              { assigneeId: value === UNASSIGNED ? null : value },
            ] as const,
        ),
      ),
    )
      .pipe(takeUntilDestroyed())
      .subscribe(([field, change]) => this.saveProperty(field, change));

    inject(PageCommands).register(
      computed(() => {
        const issue = this.issue();
        if (!issue || !this.canEdit()) return [];
        return [
          {
            id: 'issue:edit',
            label: this.t('issue.command.edit', { key: issue.key }),
            icon: '@tui.pencil',
            shortcut: 'E',
            run: () => this.afterPalette(() => this.editTitle()),
          },
          {
            id: 'issue:status',
            label: this.t('issue.command.status', { key: issue.key }),
            icon: '@tui.circle-dot',
            shortcut: 'S',
            run: () => this.afterPalette(() => this.focusPicker('status')),
          },
          {
            id: 'issue:priority',
            label: this.t('issue.command.priority', { key: issue.key }),
            icon: '@tui.signal-high',
            shortcut: 'P',
            run: () => this.afterPalette(() => this.focusPicker('priority')),
          },
          {
            id: 'issue:relate',
            label: this.t('issue.command.relate', { key: issue.key }),
            icon: '@tui.link',
            shortcut: 'R',
            run: () =>
              this.afterPalette(() => this.relationsBlock()?.focusAdd()),
          },
          {
            id: 'issue:link',
            label: this.t('links.command.document', { key: issue.key }),
            icon: '@tui.file-text',
            shortcut: 'L',
            run: () =>
              this.afterPalette(() => this.documentLinks()?.focusAdd()),
          },
          {
            id: 'issue:assign',
            label: this.t('issue.command.assign', { key: issue.key }),
            icon: '@tui.user-round',
            shortcut: 'A',
            run: () => this.afterPalette(() => this.focusPicker('assignee')),
          },
        ];
      }),
    );
    inject(DestroyRef).onDestroy(() => this.conflictOpen.set(false));
    effect(() => {
      const editor = this.descriptionEditor();
      if (editor && this.focusDescription()) {
        untracked(() => this.focusDescription.set(false));
        editor.focus();
      }
    });
  }

  protected person(userId: string | null): string {
    if (userId === null) return this.t('issue.someone');
    return this.emails().get(userId) ?? this.t('issue.formerMember');
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const ref = this.issueRef();
    this.state.set('loading');
    try {
      const issue = await this.api.get(ref);
      const [project, members, history, statuses] = await Promise.all([
        this.projects.get(issue.projectId),
        this.projects.people(issue.projectId),
        this.api.history(issue.id),
        this.api.statuses(issue.projectId),
      ]);
      if (ref !== this.issueRef()) return;
      this.projectStatuses.set(statuses);
      this.project.set(project);
      this.members.set(members);
      this.history.set(history);
      this.show(issue);
      this.state.set('ready');
      // An old key, a UUID or another case: the address shows the current key (VX-ADR-34).
      if (ref !== issue.key) {
        void this.router
          .navigate(['/issues', issue.key], { replaceUrl: true })
          .catch(() => undefined);
      }
    } catch (error) {
      if (ref !== this.issueRef()) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.title.setTitle(
          this.t('page.title', { page: this.t('issue.notFound') }),
        );
        this.state.set('not-found');
        return;
      }
      this.loadError.set(
        errorMessage(this.t, error, this.t('issue.loadFailed')),
      );
      this.state.set('error');
    }
  }

  /** The title becomes a field of the same size, its text selected. */
  protected editTitle(): void {
    const issue = this.issue();
    if (!issue || !this.canEdit() || this.editingTitle()) return;
    this.form.controls.title.reset(issue.title);
    this.saveError.set(null);
    this.editingTitle.set(true);
    afterNextRender(
      () => {
        const field =
          this.host.nativeElement.querySelector<HTMLInputElement>(
            'input[data-title]',
          );
        field?.focus();
        field?.select();
      },
      { injector: this.injector },
    );
  }

  /** The description becomes the editor in its place, focused at the end. */
  protected editDescription(): void {
    const issue = this.issue();
    if (!issue || !this.canEdit() || this.editingDescription()) return;
    this.form.controls.description.reset(issue.description);
    this.saveError.set(null);
    this.editingDescription.set(true);
    this.focusDescription.set(true);
  }

  /** A click on the title or the description edits it; on a link or to select text, it does not. */
  protected onClick(event: Event): void {
    const target = event.target as Element;
    const field = target.closest<HTMLElement>('[data-edit]')?.dataset['edit'];
    if (
      target.closest('a, input, [contenteditable]') ||
      (target.closest('button') && field !== 'title') ||
      this.document.getSelection()?.toString()
    ) {
      return;
    }
    if (field === 'title') this.editTitle();
    if (field === 'description') this.editDescription();
  }

  /**
   * Enter saves the title; leaving the field saves it too, or puts the old one back when it is
   * empty. Saving an empty title from Enter says why, and the field stays.
   */
  protected saveTitle(from: 'enter' | 'blur'): void {
    const issue = this.issue();
    if (!issue || !this.editingTitle() || this.saving() === 'title') return;
    const control = this.form.controls.title;
    const title = control.value.trim();
    control.setValue(title);
    if (control.invalid) {
      if (from === 'blur') {
        this.editingTitle.set(false);
        return;
      }
      control.markAsTouched();
      return;
    }
    if (title === issue.title) {
      this.closeTitle(from === 'enter');
      return;
    }
    this.pending.run(() =>
      this.save('title', { title }, { refocus: from === 'enter' }),
    );
  }

  protected cancelTitle(): void {
    this.closeTitle(true);
  }

  private closeTitle(refocus: boolean): void {
    this.editingTitle.set(false);
    if (refocus) this.focusAfterRender('[data-edit="title"]');
  }

  /** Leaving the editor (not into its own bar or menu) saves the description. */
  protected onDescriptionFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    const box = event.currentTarget as HTMLElement;
    if (next && box.contains(next)) return;
    this.saveDescription('blur');
  }

  protected saveDescription(from: 'keys' | 'blur'): void {
    const issue = this.issue();
    if (
      !issue ||
      !this.editingDescription() ||
      this.saving() === 'description'
    ) {
      return;
    }
    const control = this.form.controls.description;
    const description = control.value.trim();
    control.setValue(description);
    if (control.invalid) {
      control.markAsTouched();
      return;
    }
    if (description === issue.description) {
      this.closeDescription(from === 'keys');
      return;
    }
    this.pending.run(() =>
      this.save('description', { description }, { refocus: from === 'keys' }),
    );
  }

  /** Escape puts the saved description back. */
  protected cancelDescription(): void {
    this.closeDescription(true);
  }

  private closeDescription(refocus: boolean): void {
    this.editingDescription.set(false);
    if (refocus) this.focusAfterRender('[data-edit="description"]');
  }

  private saveProperty(field: Field, change: Change): void {
    this.queue = this.queue.then(() =>
      this.pending.run(async () => {
        const issue = this.issue();
        if (!issue || this.conflictOpen()) return;
        const unchanged =
          (change.statusId !== undefined &&
            change.statusId === issue.status.id) ||
          (change.priority !== undefined &&
            change.priority === issue.priority) ||
          (change.assigneeId !== undefined &&
            change.assigneeId === issue.assigneeId);
        if (!unchanged) await this.save(field, change);
      }),
    );
  }

  /** Sends one change at the version on screen; a conflict opens the dialog, nothing is lost. */
  private async save(
    field: Field,
    change: Change,
    { refocus = false } = {},
  ): Promise<void> {
    const issue = this.issue();
    if (!issue) return;
    const request: UpdateIssueRequest = {
      ...change,
      expectedVersion: issue.version,
    };
    this.saving.set(field);
    this.saveError.set(null);
    try {
      const updated = await this.api.update(
        issue.id,
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      this.show(updated);
      this.announcement.set(this.t('issue.saved', { key: updated.key }));
      if (field === 'title') this.closeTitle(refocus);
      if (field === 'description') this.closeDescription(refocus);
      if (change.statusId !== undefined) {
        this.history.set(await this.api.history(updated.id));
      }
    } catch (error) {
      if (errorCode(error) === 'VERSION_CONFLICT') {
        this.conflicted = { field, change };
        this.conflictOpen.set(true);
      } else {
        this.saveError.set(
          errorMessage(this.t, error, this.t('issue.saveFailed')),
        );
        this.resetProperties(issue);
      }
    } finally {
      this.saving.set(null);
    }
  }

  /** "Apply my change": the same fields again, at the latest version. */
  protected reapply(): void {
    const conflicted = this.conflicted;
    this.conflicted = null;
    this.conflictOpen.set(false);
    if (!conflicted) return;
    this.pending.run(async () => {
      if (await this.refresh()) {
        await this.save(conflicted.field, conflicted.change);
      }
    });
  }

  /** "Show the latest": the change is dropped and the page shows what is saved now. */
  protected discard(): void {
    const conflicted = this.conflicted;
    // The dialog also reports its own closing after either button: act once.
    if (!conflicted) return;
    this.conflicted = null;
    this.conflictOpen.set(false);
    this.pending.run(async () => {
      if (!(await this.refresh())) return;
      if (conflicted.field === 'title') this.editingTitle.set(false);
      if (conflicted.field === 'description') {
        this.editingDescription.set(false);
      }
    });
  }

  private async refresh(): Promise<boolean> {
    try {
      const latest = await this.api.get(this.issue()?.id ?? this.issueRef());
      this.show(latest);
      this.history.set(await this.api.history(latest.id));
      return true;
    } catch (error) {
      this.saveError.set(
        errorMessage(this.t, error, this.t('issue.reloadFailed')),
      );
      return false;
    }
  }

  private show(issue: Issue): void {
    this.issue.set(issue);
    this.resetProperties(issue);
    this.title.setTitle(
      this.t('page.title', { page: `${issue.key} ${issue.title}` }),
    );
  }

  /** The pickers show the saved values without saving them again. */
  private resetProperties(issue: Issue): void {
    this.properties.setValue(
      {
        status: issue.status.id,
        priority: issue.priority,
        assignee: issue.assigneeId ?? UNASSIGNED,
      },
      { emitEvent: false },
    );
  }

  /**
   * A palette command runs while the palette is closing; Taiga gives focus back to where it was once
   * the dialog leaves, so the command moves focus only after that.
   */
  private afterPalette(action: () => void): void {
    void dialogsClosed(this.document).then(action);
  }

  /** `S`, `P`, `A` and the palette open a property's menu, with its field focused. */
  private focusPicker(field: 'status' | 'priority' | 'assignee'): void {
    const picker = {
      status: this.statusPicker,
      priority: this.priorityPicker,
      assignee: this.assigneePicker,
    }[field]();
    picker?.openMenu();
  }

  protected setPriority(id: string): void {
    const priority = ISSUE_PRIORITIES.find((p) => p === id);
    if (priority) this.properties.controls.priority.setValue(priority);
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(
      () =>
        this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(),
      { injector: this.injector },
    );
  }

  /**
   * E or F2 edits the title, S / P / A go to status, priority and assignee (docs/ux.md §1); M and
   * then B, X, R or M open the link popover marked Blocked by, Blocking, Related or Duplicate of.
   */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      this.state() !== 'ready' ||
      !this.canEdit() ||
      this.editingTitle() ||
      this.editingDescription() ||
      this.document.querySelector('tui-dialog')
    ) {
      return;
    }
    // The second key of M B, M X, M R, M M.
    const marked = Date.now() - this.markPressedAt < MARK_WINDOW_MS;
    this.markPressedAt = 0;
    if (marked) {
      const kind = RELATION_KINDS.find(
        (k) => k.letter && event.code === `Key${k.letter}`,
      );
      if (kind) {
        event.preventDefault();
        this.relationsBlock()?.focusAdd(kind.type);
        return;
      }
    }
    if (event.code === 'KeyM') {
      event.preventDefault();
      this.markPressedAt = Date.now();
      return;
    }
    const action = {
      KeyE: () => this.editTitle(),
      F2: () => this.editTitle(),
      KeyS: () => this.focusPicker('status'),
      KeyP: () => this.focusPicker('priority'),
      KeyA: () => this.focusPicker('assignee'),
      KeyR: () => this.relationsBlock()?.focusAdd(),
      KeyL: () => this.documentLinks()?.focusAdd(),
    }[event.code];
    if (!action) return;
    event.preventDefault();
    action();
  }
}
