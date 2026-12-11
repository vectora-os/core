// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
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
import { FormsModule } from '@angular/forms';
import {
  TuiButton,
  TuiDialog,
  TuiDropdown,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core';
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit';
import type { Department, Project } from '@vectora-os/contracts';
import { errorMessage } from '../auth/error-message';
import { DepartmentsApi } from '../departments/departments.api';
import { I18n } from '../i18n/i18n';
import { IdempotentAttempt, ProjectsApi } from './projects.api';
import { OptionList } from '../issues/option-list';

/** "No department" in the picker: a select needs a value for it. */
const NONE = '';

/**
 * Moves a project to a department its owner also owns, or out of its department (VX-133,
 * VX-ADR-37). It says who gains or loses access before anything changes; no keys change.
 */
@Component({
  selector: 'vec-move-project-dialog',
  imports: [
    OptionList,
    FormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiDialog,
    TuiDropdown,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <ng-template
      [tuiDialogOptions]="{
        label: t('move.title', { key: project().key }),
        size: 's',
      }"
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
      <form (ngSubmit)="save()">
        <label tuiLabel>
          {{ t('project.department') }}
          <tui-textfield
            tuiChevron
            [stringify]="name"
            [tuiTextfieldCleaner]="false"
          >
            <input
              aria-describedby="move-hint"
              name="department"
              tuiSelect
              [ngModel]="target()"
              (ngModelChange)="target.set($event)"
            />
            <vec-option-list *tuiDropdown [items]="choices()" [label]="name" />
          </tui-textfield>
        </label>
        <p class="hint" id="move-hint">{{ t('move.only') }}</p>
        <div class="effects" aria-live="polite">
          @if (target() !== current()) {
            @if (target()) {
              <p class="effect">
                {{ t('move.in', { department: name(target()) }) }}
              </p>
            }
            @if (current()) {
              <p class="effect">{{ t('move.out') }}</p>
            }
          }
        </div>
        <div class="actions">
          <button
            size="m"
            tuiButton
            type="submit"
            [disabled]="target() === current()"
            [loading]="saving()"
          >
            {{ t('move.save') }}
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
        </div>
      </form>
    </ng-template>
  `,
  styles: `
    .alert {
      margin-block-end: var(--space-4);
    }

    .hint,
    .effect {
      margin: var(--space-2) 0 0;
      font-size: var(--font-size-sm);
      line-height: var(--line-height-normal);
      color: var(--color-text-muted);
    }

    .effect {
      font-size: var(--font-size-md);
      color: var(--color-text);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-3);
      margin-block-start: var(--space-5);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MoveProjectDialog {
  protected readonly t = inject(I18n).t;
  private readonly projects = inject(ProjectsApi);
  private readonly departments = inject(DepartmentsApi);
  private readonly pending = inject(PendingTasks);
  private readonly attempt = new IdempotentAttempt();

  readonly open = model(false);
  readonly project = input.required<Project>();
  readonly moved = output<Project>();

  private readonly owned = signal<readonly Department[]>([]);
  /** The key of the chosen department, or `NONE`. */
  protected readonly target = signal(NONE);
  protected readonly current = computed(
    () => this.project().department?.key ?? NONE,
  );
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** No department, the department it is in, and those the user owns. */
  protected readonly choices = computed(() => [
    ...new Set([NONE, this.current(), ...this.owned().map((d) => d.key)]),
  ]);

  protected readonly name = (key: string): string => {
    if (key === NONE) return this.t('tree.none');
    const department =
      this.owned().find((d) => d.key === key) ?? this.project().department;
    return department ? `${department.key} ${department.name}` : key;
  };

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.target.set(this.current());
        this.error.set(null);
        this.pending.run(() => this.load());
      });
    });
  }

  private async load(): Promise<void> {
    try {
      const all = await this.departments.list();
      this.owned.set(all.filter((d) => d.role === 'owner'));
    } catch (error) {
      this.error.set(
        errorMessage(this.t, error, this.t('departments.loadFailed')),
      );
    }
  }

  protected save(): void {
    this.pending.run(() => this.runSave());
  }

  private async runSave(): Promise<void> {
    if (this.saving() || this.target() === this.current()) return;
    const project = this.project();
    const request = {
      departmentKey: this.target() || null,
      expectedVersion: project.version,
    };
    this.saving.set(true);
    this.error.set(null);
    try {
      const moved = await this.projects.update(
        project.id,
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      this.open.set(false);
      this.moved.emit(moved);
    } catch (error) {
      this.error.set(errorMessage(this.t, error, this.t('move.failed')));
    } finally {
      this.saving.set(false);
    }
  }
}
