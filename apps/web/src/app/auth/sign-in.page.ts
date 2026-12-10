// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { LanguageSelect } from '../language-menu/language-select';
import type { PlainKey } from '@vectora-os/i18n';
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
import { ActivatedRoute, Router } from '@angular/router';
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
import { UNAVAILABLE, safeReturnUrl } from './auth.guards';
import { AuthService } from './auth.service';
import { errorMessage } from './error-message';
import { revealErrors } from './form-a11y';
import { validationErrors } from './validation-errors';

/** Set by the setup screen when someone else finished setup first. */
export const SETUP_TAKEN = 'setup';

@Component({
  selector: 'vec-sign-in-page',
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
    <main class="card" aria-labelledby="sign-in-title">
      <div class="card-top">
        <img class="logo" alt="" width="59" height="32" [src]="logo()" />
        <vec-language-select />
      </div>
      <h1 id="sign-in-title" class="title">{{ t('auth.signInTitle') }}</h1>
      <p class="lead">{{ t('auth.signInLead') }}</p>
      @if (notice(); as key) {
        <div
          appearance="info"
          class="alert"
          role="status"
          size="m"
          tuiNotification
        >
          {{ t(key) }}
        </div>
      }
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
      <form class="form" novalidate [formGroup]="form" (ngSubmit)="submit()">
        <label class="field" tuiLabel>
          {{ t('auth.email') }}
          <tui-textfield>
            <input
              aria-describedby="sign-in-email-error"
              autocomplete="username"
              formControlName="email"
              tuiInput
              type="email"
            />
          </tui-textfield>
        </label>
        <tui-error formControlName="email" id="sign-in-email-error" />
        <label class="field" tuiLabel>
          {{ t('auth.password') }}
          <tui-textfield>
            <input
              aria-describedby="sign-in-password-error"
              autocomplete="current-password"
              formControlName="password"
              tuiInput
              type="password"
            />
            <tui-icon tuiPassword />
          </tui-textfield>
        </label>
        <tui-error formControlName="password" id="sign-in-password-error" />
        <button
          class="submit"
          size="l"
          tuiButton
          type="submit"
          [loading]="submitting()"
        >
          {{ t('auth.signIn') }}
        </button>
      </form>
    </main>
  `,
  styleUrl: './auth-page.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignInPage {
  protected readonly t = inject(I18n).t;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly darkMode = inject(TUI_DARK_MODE);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly logo = computed(() =>
    this.darkMode()
      ? 'assets/brand/vectora-mark.svg'
      : 'assets/brand/vectora-mark-light.svg',
  );
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Why the visitor is here, from the query string: fixed texts only, never the value itself. */
  protected readonly notice = signal<PlainKey | null>(
    this.route.snapshot.queryParamMap.has(UNAVAILABLE)
      ? 'auth.unreachable'
      : this.route.snapshot.queryParamMap.get(SETUP_TAKEN) === 'taken'
        ? 'auth.alreadySetUp'
        : null,
  );

  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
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
    this.notice.set(null);
    try {
      await this.auth.signIn(this.form.getRawValue());
      await this.router.navigateByUrl(
        safeReturnUrl(this.route.snapshot.queryParamMap.get('next')),
      );
    } catch (error) {
      this.form.controls.password.reset();
      this.error.set(errorMessage(this.t, error, this.t('auth.signInFailed')));
    } finally {
      this.submitting.set(false);
    }
  }
}
