// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PendingTasks,
  afterNextRender,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  ISSUE_TITLE_MAX_LENGTH,
  type CreateIssueRequest,
  type Issue,
  type IssueStatusRef,
} from '@vectora-os/contracts';
import { errorMessage } from '../auth/error-message';
import { I18n } from '../i18n/i18n';
import { IdempotentAttempt } from '../projects/projects.api';
import { IssuesApi } from './issues.api';

/**
 * A new issue where it will stand (the create-and-edit plan, step 8): only the title, in the status
 * of the column. Enter creates it and leaves the line for the next one; Escape closes it.
 */
@Component({
  selector: 'vec-issue-inline-create',
  imports: [ReactiveFormsModule],
  template: `
    <form
      class="line"
      novalidate
      [attr.aria-busy]="saving()"
      (keydown.escape)="$event.stopPropagation(); closed.emit()"
      (submit)="$event.preventDefault(); submit()"
    >
      <input
        #field
        aria-describedby="inline-create-hint"
        autocomplete="off"
        class="field"
        [attr.aria-label]="t('issues.newWithStatus', { status: status().name })"
        [attr.maxlength]="max"
        [formControl]="title"
        [placeholder]="t('issue.titlePlaceholder')"
      />
      @if (error(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
      <p class="hint" id="inline-create-hint">
        <kbd>Enter</kbd>{{ t('hint.create') }} <kbd>Esc</kbd
        >{{ t('hint.close') }}
      </p>
    </form>
  `,
  styleUrl: './issue-inline-create.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueInlineCreate {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(IssuesApi);
  private readonly pending = inject(PendingTasks);
  private readonly attempt = new IdempotentAttempt();
  private readonly field =
    viewChild.required<ElementRef<HTMLInputElement>>('field');

  /** The project's key. */
  readonly projectKey = input.required<string>();
  readonly status = input.required<IssueStatusRef>();
  readonly created = output<Issue>();
  readonly closed = output();

  protected readonly max = ISSUE_TITLE_MAX_LENGTH;
  protected readonly title = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required],
  });
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    afterNextRender(() => this.field().nativeElement.focus());
  }

  protected submit(): void {
    const title = this.title.value.trim();
    if (!title || this.saving()) return;
    this.pending.run(() => this.create(title));
  }

  private async create(title: string): Promise<void> {
    const project = this.projectKey();
    const request: CreateIssueRequest = {
      title,
      description: '',
      statusId: this.status().id,
      priority: 'none',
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
      // What was typed for the next one meanwhile stays.
      if (this.title.value.trim() === title) this.title.reset();
      this.created.emit(issue);
    } catch (error) {
      this.error.set(errorMessage(this.t, error, this.t('issue.createFailed')));
    } finally {
      this.saving.set(false);
    }
  }
}
