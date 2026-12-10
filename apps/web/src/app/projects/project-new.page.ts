// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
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
  type CreateProjectRequest,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { errorMessage } from '../auth/error-message';
import { Workspace } from '../departments/workspace';
import { revealErrors } from '../auth/form-a11y';
import type { CreatedElsewhere } from './project-list.page';
import { IdempotentAttempt, ProjectsApi } from './projects.api';
import { projectValidationErrors } from './validation-errors';

/** `/projects/new`: an instance admin creates a project and names its owner (VX-93). */
@Component({
  selector: 'vec-project-new-page',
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
        <p class="eyebrow">
          {{ departmentRef()?.toUpperCase() ?? t('nav.projects') }}
        </p>
        <h1 class="title">
          {{
            departmentRef()
              ? t('department.newProjectIn', {
                  key: departmentRef()?.toUpperCase() ?? '',
                })
              : t('projects.new')
          }}
        </h1>
        <p class="lead">
          {{ t('projects.newLead') }}
        </p>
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
            aria-describedby="project-key-hint project-key-error"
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
      <p class="hint" id="project-key-hint">
        {{ t('projects.keyHint') }}
      </p>
      @if (keyPreview(); as key) {
        <p class="key-preview">
          {{ t('projects.keyPreview') }}
          <span class="key key_chip">{{ key }}-1</span>,
          <span class="key key_chip">{{ key }}-2</span>, …
        </p>
      }
      <tui-error formControlName="key" id="project-key-error" />
      <label class="field" tuiLabel>
        {{ t('projects.name') }}
        <tui-textfield>
          <input
            aria-describedby="project-name-error"
            autocomplete="off"
            formControlName="name"
            tuiInput
          />
        </tui-textfield>
      </label>
      <tui-error formControlName="name" id="project-name-error" />
      <label class="field" tuiLabel>
        {{ t('projects.descriptionOptional') }}
        <tui-textfield>
          <textarea
            aria-describedby="project-description-error"
            formControlName="description"
            tuiTextarea
          ></textarea>
        </tui-textfield>
      </label>
      <tui-error formControlName="description" id="project-description-error" />
      <label class="field" tuiLabel>
        {{ t('projects.ownerEmail') }}
        <tui-textfield>
          <input
            aria-describedby="project-owner-hint project-owner-error"
            autocomplete="off"
            formControlName="ownerEmail"
            tuiInput
            type="email"
          />
        </tui-textfield>
      </label>
      <p class="hint" id="project-owner-hint">
        {{ t('projects.ownerHint') }}
      </p>
      <tui-error formControlName="ownerEmail" id="project-owner-error" />
      <div class="actions">
        <button size="m" tuiButton type="submit" [loading]="submitting()">
          {{ t('projects.create') }}
        </button>
        <a appearance="secondary" [routerLink]="back()" size="m" tuiButton>{{
          t('common.cancel')
        }}</a>
      </div>
    </form>
  `,
  styleUrl: './projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectNewPage {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(ProjectsApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly workspace = inject(Workspace);
  private readonly attempt = new IdempotentAttempt();

  /** On `/departments/:departmentRef/projects/new`: the department the project goes into. */
  readonly departmentRef = input<string>();
  protected readonly back = computed(() => {
    const ref = this.departmentRef();
    return ref ? ['/departments', ref] : ['/projects'];
  });

  protected readonly submitting = signal(false);
  /** The key as typed, once it matches the contract rule: shows what issue keys will look like. */
  protected readonly keyPreview = signal('');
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

  /** Keys are capitals; typing `vx` gives `VX` instead of an error. */
  protected upperCaseKey(): void {
    const key = this.form.controls.key;
    const upper = key.value.toUpperCase();
    if (upper !== key.value) key.setValue(upper);
    this.keyPreview.set(key.valid ? upper : '');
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
    const department = this.departmentRef();
    const request: CreateProjectRequest = {
      key,
      name,
      description,
      ...(ownerEmail && { ownerEmail }),
      ...(department && { departmentKey: department.toUpperCase() }),
    };
    this.submitting.set(true);
    this.error.set(null);
    try {
      const project = await this.api.create(
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      const me = this.auth.user()?.email.toLowerCase();
      await this.workspace.refresh();
      // A department's owner sees every project in it, whoever owns the project.
      if (department || !ownerEmail || ownerEmail.toLowerCase() === me) {
        await this.router.navigate(['/projects', project.key]);
      } else {
        const state: CreatedElsewhere = { createdKey: project.key, ownerEmail };
        await this.router.navigate(['/projects'], { state });
      }
    } catch (error) {
      this.error.set(
        errorMessage(this.t, error, this.t('projects.createFailed')),
      );
    } finally {
      this.submitting.set(false);
    }
  }
}
