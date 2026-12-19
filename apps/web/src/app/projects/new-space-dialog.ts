// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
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
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';
import { TuiAutoFocus } from '@taiga-ui/cdk';
import {
  TuiButton,
  TuiDialog,
  TuiError,
  TuiNotification,
} from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_KEY_PATTERN,
  PROJECT_NAME_MAX_LENGTH,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { errorCode, errorMessage } from '../auth/error-message';
import { revealErrors } from '../auth/form-a11y';
import { DepartmentsApi } from '../departments/departments.api';
import { Workspace } from '../departments/workspace';
import { I18n } from '../i18n/i18n';
import { keyFromName, nextKeys } from './key-from-name';
import type { CreatedElsewhere } from './project-list.page';
import { IdempotentAttempt, ProjectsApi } from './projects.api';
import { ProjectValidationErrors } from './validation-errors';

/** How long typing a key must pause before it is checked. */
export const KEY_CHECK_DELAY_MS = 300;

/** What the key field says about the key typed or suggested. */
type KeyState = 'idle' | 'checking' | 'free' | 'taken' | 'unknown';

/**
 * "New project" and "New department" in the quick create window (docs/ux.md), as in Linear: the
 * name large and without a frame, the key suggested from it ("Messenger beta" → `MB`) and checked
 * while it is typed, the next free one offered when a suggestion is taken; then the description and
 * the owner. Ctrl/Cmd+Enter creates; Escape closes. A project goes into `departmentKey` when given.
 */
@Component({
  selector: 'vec-new-space-dialog',
  imports: [
    ProjectValidationErrors,
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiDialog,
    TuiError,
    TuiNotification,
  ],
  template: `
    <ng-template
      let-id="id"
      [tuiDialogOptions]="{ appearance: 'taiga quick-create', size: 'm' }"
      [(tuiDialog)]="open"
    >
      <div class="crumbs">
        <span [class.key]="!!departmentKey()">{{ crumb() }}</span>
        <span aria-hidden="true" class="separator">›</span>
        <h2 class="heading" [id]="id">{{ heading() }}</h2>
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
      <form
        class="form"
        novalidate
        vecProjectValidationErrors
        [formGroup]="form"
        (keydown.control.enter)="submit()"
        (keydown.meta.enter)="submit()"
        (ngSubmit)="submit()"
      >
        <input
          aria-describedby="space-name-error"
          autocomplete="off"
          class="name"
          formControlName="name"
          [attr.aria-invalid]="invalid('name')"
          tuiAutoFocus
          [attr.aria-label]="t('projects.name')"
          [placeholder]="
            t(
              isProject()
                ? 'projects.namePlaceholder'
                : 'departments.namePlaceholder'
            )
          "
        />
        <tui-error formControlName="name" id="space-name-error" />
        <textarea
          class="description"
          formControlName="description"
          rows="2"
          [attr.aria-label]="t('projects.description')"
          [placeholder]="t('projects.descriptionPlaceholder')"
        ></textarea>
        <tui-error formControlName="description" />
        <div class="fields">
          <label class="field field_key">
            <span class="field-label">{{ t('projects.key') }}</span>
            <input
              aria-describedby="space-key-state space-key-hint space-key-error"
              autocapitalize="characters"
              autocomplete="off"
              class="field-input field-input_key"
              formControlName="key"
              [attr.aria-invalid]="invalid('key') || keyState() === 'taken'"
              maxlength="10"
              spellcheck="false"
              (input)="keyTyped()"
            />
          </label>
          <label class="field field_owner">
            <span class="field-label">{{ t('projects.owner') }}</span>
            <input
              aria-describedby="space-owner-hint space-owner-error"
              autocomplete="off"
              class="field-input"
              formControlName="ownerEmail"
              type="email"
              [attr.aria-invalid]="invalid('ownerEmail')"
              [placeholder]="t('projects.ownerYou')"
            />
          </label>
        </div>
        <p
          aria-live="polite"
          class="key-state"
          id="space-key-state"
          [class]="'key-state key-state_' + keyState()"
        >
          {{ keyText() }}
        </p>
        <p class="hint" id="space-key-hint">
          {{ t(isProject() ? 'projects.keyHint' : 'departments.keyHint') }}
        </p>
        <tui-error formControlName="key" id="space-key-error" />
        <p class="hint" id="space-owner-hint">
          {{ t(isProject() ? 'projects.ownerHint' : 'departments.ownerHint') }}
        </p>
        <tui-error formControlName="ownerEmail" id="space-owner-error" />
        <div class="actions">
          <span class="hint hint_keys" aria-hidden="true"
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
          <button size="s" tuiButton type="submit" [loading]="submitting()">
            {{ t(isProject() ? 'projects.create' : 'departments.create') }}
          </button>
        </div>
      </form>
    </ng-template>
  `,
  styleUrl: './new-space-dialog.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewSpaceDialog {
  protected readonly t = inject(I18n).t;
  private readonly projects = inject(ProjectsApi);
  private readonly departments = inject(DepartmentsApi);
  private readonly workspace = inject(Workspace);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly pending = inject(PendingTasks);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly attempt = new IdempotentAttempt();

  readonly open = model(false);
  readonly kind = input.required<'project' | 'department'>();
  /** A project goes into this department (its owners create projects there). */
  readonly departmentKey = input<string | null>(null);
  /** Closed without creating: Escape, Cancel or the close button. */
  readonly cancelled = output<void>();
  /** Created: the window closes on its way to the new page, which is not a cancel. */
  private created = false;

  protected readonly isProject = computed(() => this.kind() === 'project');
  protected readonly crumb = computed(
    () =>
      this.departmentKey()?.toUpperCase() ??
      this.t(this.isProject() ? 'nav.projects' : 'nav.departments'),
  );
  protected readonly heading = computed(() => {
    const department = this.departmentKey();
    if (!this.isProject()) return this.t('departments.new');
    return department
      ? this.t('department.newProjectIn', { key: department.toUpperCase() })
      : this.t('projects.new');
  });

  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly keyState = signal<KeyState>('idle');
  /** The key the state is about. */
  private readonly checkedKey = signal('');
  protected readonly keyText = computed(() => {
    const key = this.checkedKey();
    switch (this.keyState()) {
      case 'checking':
        return this.t('projects.keyChecking');
      case 'free':
        return this.isProject()
          ? this.t('projects.keyFree', { key })
          : this.t('departments.keyFree', { key });
      case 'taken':
        return this.t('projects.keyTaken', { key });
      default:
        return '';
    }
  });

  /** The key was typed, not suggested: the name no longer changes it. */
  private keyEdited = false;
  private checks = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly form = new FormGroup({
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
    key: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(PROJECT_KEY_PATTERN),
      ],
    }),
    ownerEmail: new FormControl('', {
      nonNullable: true,
      validators: [Validators.email],
    }),
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    // Each opening starts empty; a closing that did not create is a cancel.
    let wasOpen = false;
    effect(() => {
      const open = this.open();
      if (!open) {
        if (wasOpen && !this.created) untracked(() => this.cancelled.emit());
        wasOpen = false;
        return;
      }
      wasOpen = true;
      this.created = false;
      untracked(() => {
        this.form.reset();
        this.keyEdited = false;
        this.keyState.set('idle');
        this.error.set(null);
      });
    });
    this.form.controls.name.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((name) => {
        if (this.keyEdited) return;
        this.form.controls.key.setValue(keyFromName(name));
        this.scheduleCheck(true);
      });
  }

  /** Shown as invalid once the field was left or a create was tried. */
  protected invalid(name: 'name' | 'key' | 'ownerEmail'): boolean {
    const control = this.form.controls[name];
    return control.invalid && control.touched;
  }

  /** Keys are capitals; typing `vx` gives `VX`. A typed key is the user's: the name leaves it. */
  protected keyTyped(): void {
    const key = this.form.controls.key;
    const upper = key.value.toUpperCase();
    if (upper !== key.value) key.setValue(upper);
    this.keyEdited = upper !== '';
    this.scheduleCheck(false);
  }

  private scheduleCheck(suggested: boolean): void {
    clearTimeout(this.timer);
    const key = this.form.controls.key.value;
    ++this.checks;
    if (!PROJECT_KEY_PATTERN.test(key)) {
      this.keyState.set('idle');
      return;
    }
    this.keyState.set('checking');
    this.checkedKey.set(key);
    this.timer = setTimeout(
      () => this.pending.run(() => this.check(key, suggested)),
      KEY_CHECK_DELAY_MS,
    );
  }

  /** A suggested key that is taken gives way to the next free one (`MB2`, `MB3`, …). */
  private async check(key: string, suggested: boolean): Promise<void> {
    const sequence = this.checks;
    try {
      if (await this.projects.keyAvailable(key)) {
        if (sequence === this.checks) this.keyState.set('free');
        return;
      }
      if (sequence !== this.checks) return;
      if (suggested) {
        for (const next of nextKeys(key)) {
          if (!(await this.projects.keyAvailable(next))) continue;
          if (sequence !== this.checks) return;
          this.form.controls.key.setValue(next);
          this.checkedKey.set(next);
          this.keyState.set('free');
          return;
        }
      }
      if (sequence === this.checks) {
        this.checkedKey.set(key);
        this.keyState.set('taken');
      }
    } catch {
      // Not allowed to ask, too often, or offline: the server says on creating.
      if (sequence === this.checks) this.keyState.set('unknown');
    }
  }

  protected submit(): void {
    this.pending.run(() => this.runSubmit());
  }

  private async runSubmit(): Promise<void> {
    if (this.submitting()) return;
    for (const control of Object.values(this.form.controls)) {
      control.setValue(control.value.trim(), { emitEvent: false });
    }
    if (this.form.invalid) {
      revealErrors(this.form, this.dialog());
      return;
    }
    const { key, name, description, ownerEmail } = this.form.getRawValue();
    const department = this.departmentKey();
    const base = {
      key,
      name,
      description,
      ...(ownerEmail && { ownerEmail }),
    };
    this.submitting.set(true);
    this.error.set(null);
    try {
      let created: { key: string };
      if (this.isProject()) {
        const request = {
          ...base,
          ...(department && { departmentKey: department.toUpperCase() }),
        };
        created = await this.projects.create(
          request,
          this.attempt.keyFor(request),
        );
      } else {
        created = await this.departments.create(
          base,
          this.attempt.keyFor(base),
        );
      }
      this.attempt.done();
      await this.workspace.refresh();
      // Closes as the next page opens; marked first, so closing is not taken for a cancel.
      this.created = true;
      this.open.set(false);
      await this.goTo(created.key, ownerEmail, department);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'PROJECT_KEY_TAKEN' || code === 'DEPARTMENT_KEY_TAKEN') {
        // Taken meanwhile: said at the key, which takes focus.
        this.checkedKey.set(key);
        this.keyState.set('taken');
        this.dialog()
          .querySelector<HTMLInputElement>('input[formcontrolname="key"]')
          ?.focus();
        return;
      }
      this.error.set(
        errorMessage(
          this.t,
          error,
          this.t(
            this.isProject()
              ? 'projects.createFailed'
              : 'departments.createFailed',
          ),
        ),
      );
    } finally {
      this.submitting.set(false);
    }
  }

  /** To the new page; or, made for someone else who alone sees it, to the list that says so. */
  private async goTo(
    key: string,
    ownerEmail: string,
    department: string | null,
  ): Promise<void> {
    const section = this.isProject() ? '/projects' : '/departments';
    const me = this.auth.user()?.email.toLowerCase();
    // A department's owner sees every project in it, whoever owns the project.
    if (department || !ownerEmail || ownerEmail.toLowerCase() === me) {
      await this.router.navigate([section, key]);
    } else {
      const state: CreatedElsewhere = { createdKey: key, ownerEmail };
      await this.router.navigate([section], { state });
    }
  }

  /** The window, in Taiga's portal outside this host. */
  private dialog(): HTMLElement {
    return (
      this.host.nativeElement.ownerDocument.querySelector<HTMLElement>(
        'tui-dialog',
      ) ?? this.host.nativeElement
    );
  }
}
