// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import { I18n } from '../i18n/i18n';
import { readDraft, writeDraft } from '../drafts';
import { PRIORITY_LABEL, STATUS_TYPE_LABEL, UNASSIGNED } from './issue-display';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PendingTasks,
  computed,
  effect,
  inject,
  input,
  model,
  output,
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
import { TuiAutoFocus } from '@taiga-ui/cdk';
import {
  TuiButton,
  TuiDialog,
  TuiError,
  TuiNotification,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiSwitch } from '@taiga-ui/kit';
import { isTypingTarget } from '@vectora-os/ui';
import {
  ISSUE_DESCRIPTION_MAX_LENGTH,
  ISSUE_PRIORITIES,
  ISSUE_TITLE_MAX_LENGTH,
  type CreateIssueRequest,
  type Issue,
  type IssuePriority,
  type IssueStatus,
  type ProjectPerson,
  type ProjectSummary,
} from '@vectora-os/contracts';
import { distinctUntilChanged } from 'rxjs';
import { errorMessage } from '../auth/error-message';
import { revealErrors } from '../auth/form-a11y';
import { IdempotentAttempt, ProjectsApi } from '../projects/projects.api';
import { IssuesApi } from './issues.api';
import { StatusLabel } from './status-label';
import { PriorityIcon } from './priority-icon';
import { MarkdownEditor } from '../documents/markdown-editor';
import { type PickerOption, VecPicker } from '../picker/picker';

/** What "New issue" keeps of an unfinished issue between pages and reloads. */
interface IssueDraft {
  readonly project: string | null;
  readonly title: string;
  readonly description: string;
  readonly statusId: string | null;
  readonly priority: IssuePriority;
  /** Missing in drafts kept before the assignee was asked. */
  readonly assigneeId?: string | null;
}

/** A stored draft as written by this dialog, or `null` for anything else. */
function asDraft(value: unknown): IssueDraft | null {
  if (typeof value !== 'object' || value === null) return null;
  const d = value as Record<string, unknown>;
  const text = (v: unknown) => typeof v === 'string';
  const textOrNull = (v: unknown) => v === null || text(v);
  if (
    !textOrNull(d['project']) ||
    !text(d['title']) ||
    !text(d['description']) ||
    !textOrNull(d['statusId']) ||
    !(ISSUE_PRIORITIES as readonly unknown[]).includes(d['priority']) ||
    !(d['assigneeId'] === undefined || textOrNull(d['assigneeId']))
  ) {
    return null;
  }
  return d as unknown as IssueDraft;
}

/**
 * "New issue" (VX-123), the quick create window (docs/ux.md): near the top, the project and "New
 * issue" as a breadcrumb, the title and description without frames, then the properties as a row of
 * chips; S, P and A open status, priority and assignee while focus is not in text. Enter in the title or
 * Ctrl/Cmd+Enter anywhere creates it; Escape closes the dialog and keeps the draft. The draft also outlives the
 * page: it is kept in this tab until the issue is created or the draft discarded, and the dialog says
 * so when it brings one back. "Create more" keeps the dialog open for the next issue. A retry after a
 * lost answer reuses the idempotency key, so the issue is created once.
 */
@Component({
  selector: 'vec-new-issue-dialog',
  imports: [
    MarkdownEditor,
    PriorityIcon,
    ReactiveFormsModule,
    StatusLabel,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiDialog,
    TuiError,
    TuiNotification,
    TuiSwitch,
    VecPicker,
  ],
  template: `
    <ng-template
      let-id="id"
      [tuiDialogOptions]="{ appearance: 'taiga quick-create', size: 'm' }"
      [(tuiDialog)]="open"
    >
      <!-- Not a <header>: Taiga styles a dialog's header as a large heading. -->
      <div class="crumbs">
        @if (projects()) {
          <vec-picker
            #projectPicker
            chip
            describedBy="issue-project-error"
            [emptyText]="t('common.nothingFound')"
            [label]="t('issue.project')"
            [options]="projectOptions()"
            [placeholder]="t('picker.project')"
            [value]="values().project ?? ''"
            (picked)="form.controls.project.setValue($event)"
          />
        } @else {
          <span class="key">{{ projectKey() }}</span>
        }
        <span aria-hidden="true" class="separator">›</span>
        <h2 class="heading" [id]="id">{{ t('issues.new') }}</h2>
      </div>
      @if (error(); as message) {
        <div
          appearance="negative"
          class="alert"
          role="alert"
          size="m"
          tuiNotification
        >
          {{ message }}
        </div>
      }
      <span class="visually-hidden" aria-live="polite">{{
        announcement()
      }}</span>
      @if (draftShown()) {
        <p class="draft">
          {{ t('issue.draftKept') }}
          <button
            appearance="flat"
            size="xs"
            tuiButton
            type="button"
            (click)="discard()"
          >
            {{ t('issue.draftDiscard') }}
          </button>
        </p>
      }
      <form
        class="form"
        novalidate
        [formGroup]="form"
        (keydown)="onKeydown($event)"
        (keydown.control.enter)="submit()"
        (keydown.meta.enter)="submit()"
        (ngSubmit)="submit()"
      >
        @if (projects()) {
          <tui-error formControlName="project" id="issue-project-error" />
        }
        <input
          aria-describedby="issue-title-error"
          autocomplete="off"
          class="title"
          data-title
          formControlName="title"
          tuiAutoFocus
          [attr.aria-invalid]="titleInvalid()"
          [attr.aria-label]="t('issue.titleField')"
          [placeholder]="t('issue.titlePlaceholder')"
        />
        <tui-error formControlName="title" id="issue-title-error" />
        <!-- The editor is heavy and the dialog opens fast: it comes right after. -->
        @defer (on immediate) {
          <vec-markdown-editor
            bare
            aria-describedby="issue-description-error"
            [label]="t('issue.description')"
            [placeholder]="t('editor.placeholder')"
            [value]="form.controls.description.value"
            (valueChange)="form.controls.description.setValue($event)"
          />
        } @placeholder {
          <span class="skeleton skeleton_text" aria-hidden="true"></span>
        }
        <tui-error formControlName="description" id="issue-description-error" />
        <div
          class="chips"
          role="group"
          [attr.aria-label]="t('issue.properties')"
        >
          <vec-picker
            #statusPicker
            chip
            shortcut="S"
            [disabled]="choices().length === 0"
            [emptyText]="t('common.nothingFound')"
            [label]="t('issue.status')"
            [optionTemplate]="statusOption"
            [options]="statusOptions()"
            [placeholder]="t('picker.status')"
            [value]="values().status?.id ?? ''"
            (picked)="setStatus($event)"
          />
          <ng-template #statusOption let-option>
            @if (statusOf(option.id); as status) {
              <vec-status-label [status]="status" />
            }
          </ng-template>
          <vec-picker
            #priorityPicker
            chip
            shortcut="P"
            zeroId="none"
            [emptyText]="t('common.nothingFound')"
            [label]="t('issue.priority')"
            [optionTemplate]="priorityOption"
            [options]="priorityOptions()"
            [placeholder]="t('picker.priority')"
            [value]="values().priority"
            (picked)="setPriority($event)"
          />
          <ng-template #priorityOption let-option>
            <vec-priority-icon class="priority-icon" [priority]="option.id" />
            <span class="option-label">{{ option.label }}</span>
          </ng-template>
          <vec-picker
            #assigneePicker
            chip
            shortcut="A"
            [emptyText]="t('common.nothingFound')"
            [label]="t('issue.assignee')"
            [options]="assigneeOptions()"
            [placeholder]="t('picker.assignee')"
            [value]="values().assignee ?? unassigned"
            [zeroId]="unassigned"
            (picked)="setAssignee($event)"
          />
        </div>
        <div class="actions">
          <label class="more">
            <input
              size="s"
              tuiSwitch
              type="checkbox"
              [formControl]="createMore"
            />
            {{ t('issue.createMore') }}
          </label>
          <span class="hint" aria-hidden="true"
            ><kbd>Ctrl</kbd><kbd>Enter</kbd>{{ t('hint.create') }}</span
          >
          <button
            appearance="secondary"
            size="s"
            tuiButton
            type="button"
            (click)="open.set(false)"
          >
            {{ t('common.cancel') }}
          </button>
          <button size="s" tuiButton type="submit" [loading]="saving()">
            {{ t('issue.create') }}
          </button>
        </div>
      </form>
    </ng-template>
  `,
  styleUrl: './new-issue-dialog.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewIssueDialog {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(IssuesApi);
  private readonly pending = inject(PendingTasks);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly attempt = new IdempotentAttempt();
  private readonly projectsApi = inject(ProjectsApi);

  readonly open = model(false);
  /** The project's key or UUID, as the page has it; with `projects`, the one to start with. */
  readonly projectKey = input<string | null>(null);
  /** On a page of many projects: those to choose from, which the dialog then asks. */
  readonly projects = input<readonly ProjectSummary[] | null>(null);
  /** The project's statuses, in its order; a new issue starts in the default one. Unused with `projects`. */
  readonly statuses = input<readonly IssueStatus[]>([]);
  readonly created = output<Issue>();

  private readonly statusPicker = viewChild<VecPicker>('statusPicker');
  private readonly priorityPicker = viewChild<VecPicker>('priorityPicker');
  private readonly assigneePicker = viewChild<VecPicker>('assigneePicker');
  private readonly projectPicker = viewChild<VecPicker>('projectPicker');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The dialog opened with a draft in it: it says so and offers to discard it. */
  protected readonly draftShown = signal(false);
  /** After creating, the dialog stays open, empty, for the next issue. */
  protected readonly createMore = new FormControl(false, { nonNullable: true });
  protected readonly announcement = signal('');
  /** A restored draft's status, chosen once the project's statuses are here. */
  private wantedStatusId: string | null = null;
  /** One draft per page kind: a project's issues, or all issues with the project in the draft. */
  private readonly draftName = computed(
    () => `issue:${this.projects() ? '*' : (this.projectKey() ?? '')}`,
  );

  /** The statuses of the project chosen in the dialog, once they are loaded. */
  private readonly loaded = signal<readonly IssueStatus[]>([]);
  private loadSequence = 0;
  protected readonly choices = computed(() =>
    this.projects() ? this.loaded() : this.statuses(),
  );
  // Keys, not objects: the list of projects may be loaded again while the dialog is open.
  protected readonly projectKeys = computed(() =>
    (this.projects() ?? []).map((p) => p.key),
  );
  protected readonly projectOptions = computed<PickerOption[]>(() =>
    (this.projects() ?? []).map((p) => ({
      id: p.key,
      label: `${p.key} · ${p.name}`,
    })),
  );
  /** The project's statuses, found by their type's name too, as on the issue page. */
  protected readonly statusOptions = computed<PickerOption[]>(() =>
    this.choices().map((s) => ({
      id: s.id,
      label: s.name,
      keywords: this.t(STATUS_TYPE_LABEL[s.type]),
    })),
  );
  /** The people of the project the dialog creates in: who it can be assigned to. */
  private readonly people = signal<readonly ProjectPerson[]>([]);
  private peopleSequence = 0;
  protected readonly unassigned = UNASSIGNED;
  /** "Unassigned" first, as 0; then the project's people by email. */
  protected readonly assigneeOptions = computed<PickerOption[]>(() => [
    { id: UNASSIGNED, label: this.t('issue.unassigned') },
    ...this.people().map((p) => ({ id: p.userId, label: p.email })),
  ]);
  /** "No priority" first, as 0; then urgent to low as 1–4. */
  protected readonly priorityOptions = computed<PickerOption[]>(() =>
    (['none', ...ISSUE_PRIORITIES.filter((p) => p !== 'none')] as const).map(
      (p) => ({ id: p, label: this.t(PRIORITY_LABEL[p]) }),
    ),
  );
  protected readonly statusOf = (id: string) =>
    this.choices().find((s) => s.id === id);

  protected readonly form = new FormGroup({
    project: new FormControl<string | null>(null),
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
    status: new FormControl<IssueStatus | null>(null),
    priority: new FormControl<IssuePriority>('none', { nonNullable: true }),
    /** A person of the project, or null for nobody. */
    assignee: new FormControl<string | null>(null),
  });
  /** The form's values and the title's state as signals: the chips and the title read them. */
  protected readonly values = signal(this.form.getRawValue());
  protected readonly titleInvalid = signal(false);

  constructor() {
    // The people of the project in the dialog, each time it opens or the project changes.
    effect(() => {
      if (!this.open()) return;
      const key = this.projects() ? this.values().project : this.projectKey();
      untracked(() => this.pending.run(() => this.loadPeople(key)));
    });
    this.form.events.pipe(takeUntilDestroyed()).subscribe(() => this.sync());
    // First of all, on each opening: bring back a draft kept from another page or before a reload.
    effect(() => {
      if (!this.open()) return;
      untracked(() => this.restore());
    });
    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.keep());
    effect(() => {
      const control = this.form.controls.project;
      control.setValidators(this.projects() ? Validators.required : null);
      control.updateValueAndValidity({ emitEvent: false });
    });
    // It opens with the page's project, or the only one there is; a draft keeps the one it has.
    effect(() => {
      const keys = this.projectKeys();
      if (!this.open() || keys.length === 0) return;
      const start = this.projectKey();
      untracked(() => {
        const control = this.form.controls.project;
        if (control.value && keys.includes(control.value)) return;
        const first = keys.length === 1 ? keys[0] : null;
        control.setValue(start && keys.includes(start) ? start : first);
      });
    });
    this.form.controls.project.valueChanges
      .pipe(distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((key) => this.pending.run(() => this.loadStatuses(key)));
    // Each time the dialog opens, the status starts at the project's default.
    effect(() => {
      const statuses = this.choices();
      if (!this.open()) return;
      untracked(() => {
        const current = this.form.controls.status.value;
        if (!current || !statuses.some((s) => s.id === current.id)) {
          const wanted = statuses.find((s) => s.id === this.wantedStatusId);
          if (wanted) this.wantedStatusId = null;
          this.form.controls.status.setValue(
            wanted ?? statuses.find((s) => s.isDefault) ?? null,
          );
        }
      });
    });
  }

  /** Brings back the stored draft into an empty form, and says when the form opens with a draft. */
  private restore(): void {
    const form = this.form.getRawValue();
    if (!form.title.trim() && !form.description.trim()) {
      const draft = asDraft(readDraft(this.view, this.draftName()));
      if (draft) {
        this.wantedStatusId = draft.statusId;
        this.form.patchValue(
          {
            title: draft.title,
            description: draft.description,
            priority: draft.priority,
            assignee: draft.assigneeId ?? null,
            status: null,
            ...(this.projects() && draft.project
              ? { project: draft.project }
              : {}),
          },
          { emitEvent: false },
        );
        // The project's own valueChanges load its statuses.
        if (this.projects() && draft.project) {
          this.form.controls.project.updateValueAndValidity();
        }
      }
    }
    this.sync();
    const now = this.form.getRawValue();
    this.draftShown.set(!!(now.title.trim() || now.description.trim()));
  }

  private sync(): void {
    this.values.set(this.form.getRawValue());
    const title = this.form.controls.title;
    this.titleInvalid.set(title.invalid && title.touched);
  }

  protected setStatus(id: string): void {
    const status = this.choices().find((s) => s.id === id);
    if (status) this.form.controls.status.setValue(status);
  }

  protected setPriority(id: string): void {
    const priority = ISSUE_PRIORITIES.find((p) => p === id);
    if (priority) this.form.controls.priority.setValue(priority);
  }

  protected setAssignee(id: string): void {
    this.form.controls.assignee.setValue(id === UNASSIGNED ? null : id);
  }

  /** Who the issue can go to; one chosen in another project is let go. */
  private async loadPeople(key: string | null): Promise<void> {
    const sequence = ++this.peopleSequence;
    if (key === null) {
      this.people.set([]);
      return;
    }
    try {
      const people = await this.projectsApi.people(key);
      if (sequence !== this.peopleSequence) return;
      this.people.set(people);
      const chosen = this.form.controls.assignee.value;
      if (chosen && !people.some((p) => p.userId === chosen)) {
        this.form.controls.assignee.setValue(null);
      }
    } catch {
      // Without the people the chip offers only "Unassigned"; the issue can still be created.
      if (sequence === this.peopleSequence) this.people.set([]);
    }
  }

  /** S, P and A open status, priority and assignee, as on the issue page, while focus is not in text. */
  protected onKeydown(event: KeyboardEvent): void {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target)
    ) {
      return;
    }
    const picker = {
      KeyS: this.statusPicker,
      KeyP: this.priorityPicker,
      KeyA: this.assigneePicker,
    }[event.code as 'KeyS' | 'KeyP' | 'KeyA']?.();
    if (!picker) return;
    event.preventDefault();
    picker.openMenu();
  }

  /** Keeps what is written; an empty form keeps nothing. */
  private keep(): void {
    if (!this.open()) return;
    const form = this.form.getRawValue();
    const empty = !form.title.trim() && !form.description.trim();
    const draft: IssueDraft | null = empty
      ? null
      : {
          project: form.project,
          title: form.title,
          description: form.description,
          statusId: form.status?.id ?? this.wantedStatusId,
          priority: form.priority,
          assigneeId: form.assignee,
        };
    writeDraft(this.view, this.draftName(), draft);
  }

  /** Empties the form back to the project's defaults and forgets the draft. */
  protected discard(): void {
    this.clearText({ keepProperties: false });
    this.focusTitle();
  }

  private clearText({ keepProperties }: { keepProperties: boolean }): void {
    const statuses = this.choices();
    this.wantedStatusId = null;
    this.form.patchValue({
      title: '',
      description: '',
      ...(keepProperties
        ? {}
        : {
            status: statuses.find((s) => s.isDefault) ?? null,
            priority: 'none' as IssuePriority,
            assignee: null,
          }),
    });
    this.form.markAsPristine();
    this.form.markAsUntouched();
    writeDraft(this.view, this.draftName(), null);
    this.draftShown.set(false);
  }

  private focusTitle(): void {
    // The dialog content is rendered in Taiga's portal, outside this host.
    this.host.nativeElement.ownerDocument
      .querySelector<HTMLInputElement>('tui-dialog input[data-title]')
      ?.focus();
  }

  /** Each project has its own statuses: until the chosen one's are here, the status is empty. */
  private async loadStatuses(key: string | null): Promise<void> {
    const sequence = ++this.loadSequence;
    this.loaded.set([]);
    this.form.controls.status.setValue(null);
    this.error.set(null);
    if (key === null) return;
    try {
      const statuses = await this.api.statuses(key);
      if (sequence === this.loadSequence) this.loaded.set(statuses);
    } catch (error) {
      if (sequence !== this.loadSequence) return;
      this.error.set(
        errorMessage(this.t, error, this.t('statuses.loadFailed')),
      );
    }
  }

  protected submit(): void {
    this.pending.run(() => this.runSubmit());
  }

  private async runSubmit(): Promise<void> {
    if (this.saving()) return;
    const title = this.form.controls.title.value.trim();
    const description = this.form.controls.description.value.trim();
    this.form.patchValue({ title, description });
    if (this.form.invalid) {
      // The dialog content is rendered in Taiga's portal, outside this host.
      const dialog = this.host.nativeElement.ownerDocument.querySelector(
        'tui-dialog',
      ) as HTMLElement | null;
      revealErrors(this.form, dialog ?? this.host.nativeElement);
      this.sync();
      if (this.form.controls.project.invalid) this.projectPicker()?.openMenu();
      return;
    }
    const project = this.projects()
      ? this.form.controls.project.value
      : this.projectKey();
    if (!project) return;
    const request: CreateIssueRequest = {
      title,
      description,
      statusId: this.form.controls.status.value?.id,
      priority: this.form.controls.priority.value,
      // Unassigned is left out: the request stays as it was before assignees could be chosen.
      ...(this.form.controls.assignee.value && {
        assigneeId: this.form.controls.assignee.value,
      }),
    };
    this.saving.set(true);
    this.error.set(null);
    try {
      const issue = await this.api.create(
        project,
        request,
        this.attempt.keyFor({ project, ...request }),
      );
      this.attempt.done();
      this.created.emit(issue);
      this.announcement.set(this.t('issue.createdKey', { key: issue.key }));
      if (this.createMore.value) {
        // Status, priority and project stay, as the next issue is most often like this one.
        this.clearText({ keepProperties: true });
        this.focusTitle();
      } else {
        this.form.reset();
        writeDraft(this.view, this.draftName(), null);
        this.draftShown.set(false);
        this.open.set(false);
      }
    } catch (error) {
      this.error.set(errorMessage(this.t, error, this.t('issue.createFailed')));
    } finally {
      this.saving.set(false);
    }
  }
}
