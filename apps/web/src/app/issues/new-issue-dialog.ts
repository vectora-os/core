// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { PRIORITY_LABEL } from './issue-display';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PendingTasks,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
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
  TuiDropdown,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core';
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
  TuiTextarea,
} from '@taiga-ui/kit';
import {
  ISSUE_DESCRIPTION_MAX_LENGTH,
  ISSUE_PRIORITIES,
  ISSUE_TITLE_MAX_LENGTH,
  type CreateIssueRequest,
  type Issue,
  type IssuePriority,
  type IssueStatus,
} from '@vectora-os/contracts';
import { errorMessage } from '../auth/error-message';
import { revealErrors } from '../auth/form-a11y';
import { IdempotentAttempt } from '../projects/projects.api';
import { IssuesApi } from './issues.api';
import { StatusLabel } from './status-label';

/**
 * "New issue" (VX-123): title, description, status and priority. Enter in the title or Ctrl/Cmd+Enter
 * anywhere creates it; Escape closes the dialog and keeps the draft. A retry after a lost answer
 * reuses the idempotency key, so the issue is created once.
 */
@Component({
  selector: 'vec-new-issue-dialog',
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiDialog,
    TuiDropdown,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiNotification,
    StatusLabel,
    TuiSelect,
    TuiTextarea,
    TuiTextfield,
  ],
  template: `
    <ng-template
      [tuiDialogOptions]="{ label: t('issues.new'), size: 'm' }"
      [(tuiDialog)]="open"
    >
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
      <form
        class="form"
        novalidate
        [formGroup]="form"
        (keydown.control.enter)="submit()"
        (keydown.meta.enter)="submit()"
        (ngSubmit)="submit()"
      >
        <p class="project">
          {{ t('issue.inProject') }} <span class="key">{{ projectKey() }}</span>
        </p>
        <label class="field" tuiLabel>
          {{ t('issue.titleField') }}
          <tui-textfield>
            <input
              aria-describedby="issue-title-error"
              autocomplete="off"
              formControlName="title"
              tuiAutoFocus
              tuiInput
            />
          </tui-textfield>
        </label>
        <tui-error formControlName="title" id="issue-title-error" />
        <label class="field" tuiLabel>
          {{ t('issue.description') }}
          <tui-textfield>
            <textarea
              aria-describedby="issue-description-error"
              formControlName="description"
              tuiTextarea
            ></textarea>
          </tui-textfield>
        </label>
        <tui-error formControlName="description" id="issue-description-error" />
        <div class="pickers">
          <label class="field" tuiLabel>
            {{ t('issue.status') }}
            <tui-textfield
              tuiChevron
              [content]="statusOption"
              [stringify]="statusLabel"
              [tuiTextfieldCleaner]="false"
            >
              <input formControlName="status" tuiSelect />
              <tui-data-list-wrapper
                *tuiDropdown
                [itemContent]="statusOption"
                [items]="statuses()"
              />
            </tui-textfield>
          </label>
          <ng-template #statusOption let-status>
            @if (status) {
              <vec-status-label [status]="status" />
            }
          </ng-template>
          <label class="field" tuiLabel>
            {{ t('issue.priority') }}
            <tui-textfield
              tuiChevron
              [stringify]="priorityLabel"
              [tuiTextfieldCleaner]="false"
            >
              <input formControlName="priority" tuiSelect />
              <tui-data-list-wrapper *tuiDropdown [items]="priorities" />
            </tui-textfield>
          </label>
        </div>
        <div class="actions">
          <button size="m" tuiButton type="submit" [loading]="saving()">
            {{ t('issue.create') }}
          </button>
          <button
            appearance="secondary"
            size="m"
            tuiButton
            type="button"
            (click)="open.set(false)"
          >
            {{ t('common.cancel') }}
          </button>
          <span class="hint" aria-hidden="true"
            ><kbd>Ctrl</kbd><kbd>Enter</kbd>{{ t('hint.create') }}</span
          >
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
  private readonly attempt = new IdempotentAttempt();

  readonly open = model(false);
  /** The project's key or UUID, as the page has it. */
  readonly projectKey = input.required<string>();
  /** The project's statuses, in its order; a new issue starts in the default one. */
  readonly statuses = input<readonly IssueStatus[]>([]);
  readonly created = output<Issue>();

  protected readonly priorities = ISSUE_PRIORITIES;
  protected readonly statusLabel = (s: IssueStatus) => s.name;
  protected readonly priorityLabel = (p: IssuePriority) =>
    this.t(PRIORITY_LABEL[p]);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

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
    status: new FormControl<IssueStatus | null>(null),
    priority: new FormControl<IssuePriority>('none', { nonNullable: true }),
  });

  constructor() {
    // Each time the dialog opens, the status starts at the project's default.
    effect(() => {
      const statuses = this.statuses();
      if (!this.open()) return;
      untracked(() => {
        const current = this.form.controls.status.value;
        if (!current || !statuses.some((s) => s.id === current.id)) {
          this.form.controls.status.setValue(
            statuses.find((s) => s.isDefault) ?? null,
          );
        }
      });
    });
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
      return;
    }
    const request: CreateIssueRequest = {
      title,
      description,
      statusId: this.form.controls.status.value?.id,
      priority: this.form.controls.priority.value,
    };
    this.saving.set(true);
    this.error.set(null);
    try {
      const issue = await this.api.create(
        this.projectKey(),
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      this.form.reset();
      this.created.emit(issue);
      this.open.set(false);
    } catch (error) {
      this.error.set(errorMessage(this.t, error, this.t('issue.createFailed')));
    } finally {
      this.saving.set(false);
    }
  }
}
