// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  TuiButton,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_KEY_PATTERN,
  PROJECT_NAME_MAX_LENGTH,
  type CreateDepartmentRequest,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { errorMessage } from '../auth/error-message';
import { revealErrors } from '../auth/form-a11y';
import { I18n } from '../i18n/i18n';
import type { CreatedElsewhere } from '../projects/project-list.page';
import { IdempotentAttempt } from '../projects/projects.api';
import { projectValidationErrors } from '../projects/validation-errors';
import { DepartmentsApi } from './departments.api';
import { Workspace } from './workspace';

/** `/departments/new`: an instance admin creates a department and names its owner (VX-133). */
@Component({
  selector: 'vec-department-new-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiNotification,
    TuiTextarea,
    TuiTextfield,
  ],
  providers: [projectValidationErrors],
  template: `
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">{{ t('nav.departments') }}</p>
        <h1 class="title">{{ t('departments.new') }}</h1>
        <p class="lead">{{ t('departments.lead') }}</p>
      </div>
    </header>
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
      class="panel panel_padded form"
      novalidate
      [formGroup]="form"
      (ngSubmit)="submit()"
    >
      <label class="field" tuiLabel>
        {{ t('projects.key') }}
        <tui-textfield>
          <input
            aria-describedby="department-key-hint department-key-error"
            autocapitalize="characters"
            autocomplete="off"
            formControlName="key"
            maxlength="10"
            spellcheck="false"
            tuiInput
            (input)="upperCaseKey()"
          />
        </tui-textfield>
      </label>
      <p class="hint" id="department-key-hint">
        {{ t('departments.keyHint') }}
      </p>
      <tui-error formControlName="key" id="department-key-error" />
      <label class="field" tuiLabel>
        {{ t('projects.name') }}
        <tui-textfield>
          <input
            aria-describedby="department-name-error"
            autocomplete="off"
            formControlName="name"
            tuiInput
          />
        </tui-textfield>
      </label>
      <tui-error formControlName="name" id="department-name-error" />
      <label class="field" tuiLabel>
        {{ t('projects.descriptionOptional') }}
        <tui-textfield>
          <textarea
            aria-describedby="department-description-error"
            formControlName="description"
            tuiTextarea
          ></textarea>
        </tui-textfield>
      </label>
      <tui-error
        formControlName="description"
        id="department-description-error"
      />
      <label class="field" tuiLabel>
        {{ t('projects.ownerEmail') }}
        <tui-textfield>
          <input
            aria-describedby="department-owner-hint department-owner-error"
            autocomplete="off"
            formControlName="ownerEmail"
            tuiInput
            type="email"
          />
        </tui-textfield>
      </label>
      <p class="hint" id="department-owner-hint">
        {{ t('departments.ownerHint') }}
      </p>
      <tui-error formControlName="ownerEmail" id="department-owner-error" />
      <div class="actions">
        <button size="m" tuiButton type="submit" [loading]="submitting()">
          {{ t('departments.create') }}
        </button>
        <a appearance="secondary" routerLink=".." size="m" tuiButton>{{
          t('common.cancel')
        }}</a>
      </div>
    </form>
  `,
  styleUrl: '../projects/projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DepartmentNewPage {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(DepartmentsApi);
  private readonly workspace = inject(Workspace);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly attempt = new IdempotentAttempt();

  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = new FormGroup({
    key: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(PROJECT_KEY_PATTERN),
      ],
    }),
    name: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(PROJECT_NAME_MAX_LENGTH),
      ],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(PROJECT_DESCRIPTION_MAX_LENGTH)],
    }),
    ownerEmail: new FormControl('', {
      nonNullable: true,
      validators: [Validators.email],
    }),
  });

  /** Keys are capitals; typing `eng` gives `ENG` instead of an error. */
  protected upperCaseKey(): void {
    const key = this.form.controls.key;
    const upper = key.value.toUpperCase();
    if (upper !== key.value) key.setValue(upper);
  }

  protected async submit(): Promise<void> {
    if (this.submitting()) return;
    for (const control of Object.values(this.form.controls)) {
      control.setValue(control.value.trim());
    }
    if (this.form.invalid) {
      revealErrors(this.form, this.host.nativeElement);
      return;
    }
    const { key, name, description, ownerEmail } = this.form.getRawValue();
    const request: CreateDepartmentRequest = {
      key,
      name,
      description,
      ...(ownerEmail && { ownerEmail }),
    };
    this.submitting.set(true);
    this.error.set(null);
    try {
      const created = await this.api.create(
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      await this.workspace.refresh();
      const me = this.auth.user()?.email.toLowerCase();
      if (!ownerEmail || ownerEmail.toLowerCase() === me) {
        await this.router.navigate(['/departments', created.key]);
      } else {
        const state: CreatedElsewhere = { createdKey: created.key, ownerEmail };
        await this.router.navigate(['/departments'], { state });
      }
    } catch (error) {
      this.error.set(
        errorMessage(this.t, error, this.t('departments.createFailed')),
      );
    } finally {
      this.submitting.set(false);
    }
  }
}
