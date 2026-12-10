// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { LanguageSelect } from '../language-menu/language-select';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';
import {
  TUI_DARK_MODE,
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@vectora-os/contracts';
import { AuthService } from './auth.service';
import { errorMessage } from './error-message';
import { revealErrors } from './form-a11y';
import { SETUP_TAKEN } from './sign-in.page';
import { validationErrors } from './validation-errors';

/**
 * First-admin setup (VX-ADR-32): only while the instance has no users. The one-time code is in
 * the server log, so whoever sets the instance up must be able to read that log.
 */
@Component({
  selector: 'vec-setup-page',
  imports: [
    LanguageSelect,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiNotification,
    TuiPassword,
    TuiTextfield,
  ],
  providers: [validationErrors],
  template: `
    <main class="card" aria-labelledby="setup-title">
      <div class="card-top">
        <img class="logo" alt="" width="59" height="32" [src]="logo()" />
        <vec-language-select />
      </div>
      <h1 id="setup-title" class="title">{{ t('auth.setupTitle') }}</h1>
      <p class="lead" id="setup-help">
        {{ t('auth.setupLead') }}
        <code>docker compose logs vectora | grep "setup code"</code>
      </p>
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
        aria-describedby="setup-help"
        class="form"
        novalidate
        [formGroup]="form"
        (ngSubmit)="submit()"
      >
        <label class="field" tuiLabel>
          {{ t('auth.setupCode') }}
          <tui-textfield>
            <input
              aria-describedby="setup-code-error"
              autocapitalize="characters"
              autocomplete="one-time-code"
              formControlName="setupCode"
              spellcheck="false"
              tuiInput
            />
          </tui-textfield>
        </label>
        <tui-error formControlName="setupCode" id="setup-code-error" />
        <label class="field" tuiLabel>
          {{ t('auth.adminEmail') }}
          <tui-textfield>
            <input
              aria-describedby="setup-email-error"
              autocomplete="username"
              formControlName="email"
              tuiInput
              type="email"
            />
          </tui-textfield>
        </label>
        <tui-error formControlName="email" id="setup-email-error" />
        <label class="field" tuiLabel>
          {{ t('auth.newPassword', { count: minLength }) }}
          <tui-textfield>
            <input
              aria-describedby="setup-password-error"
              autocomplete="new-password"
              formControlName="password"
              tuiInput
              type="password"
            />
            <tui-icon tuiPassword />
          </tui-textfield>
        </label>
        <tui-error formControlName="password" id="setup-password-error" />
        <button
          class="submit"
          size="l"
          tuiButton
          type="submit"
          [loading]="submitting()"
        >
          {{ t('auth.createAdmin') }}
        </button>
      </form>
    </main>
  `,
  styleUrl: './auth-page.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetupPage {
  protected readonly t = inject(I18n).t;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly darkMode = inject(TUI_DARK_MODE);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly minLength = PASSWORD_MIN_LENGTH;
  protected readonly logo = computed(() =>
    this.darkMode()
      ? 'assets/brand/vectora-mark.svg'
      : 'assets/brand/vectora-mark-light.svg',
  );
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = new FormGroup({
    setupCode: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(64)],
    }),
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.minLength(PASSWORD_MIN_LENGTH),
        Validators.maxLength(PASSWORD_MAX_LENGTH),
      ],
    }),
  });

  protected async submit(): Promise<void> {
    if (this.submitting()) return;
    if (this.form.invalid) {
      revealErrors(this.form, this.host.nativeElement);
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    try {
      await this.auth.setUp(this.form.getRawValue());
      await this.router.navigateByUrl('/');
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 409) {
        // Someone else finished setup meanwhile: this account was not created. Say so on sign-in.
        await this.router.navigateByUrl(`/sign-in?${SETUP_TAKEN}=taken`);
        return;
      }
      this.error.set(errorMessage(this.t, error, this.t('auth.setupFailed')));
    } finally {
      this.submitting.set(false);
    }
  }
}
