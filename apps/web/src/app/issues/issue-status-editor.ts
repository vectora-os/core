// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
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
} from '@angular/core';
import {
  type AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { TuiAutoFocus, TuiValidationError } from '@taiga-ui/cdk';
import {
  TuiButton,
  TuiCheckbox,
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
} from '@taiga-ui/kit';
import {
  ISSUE_DEFAULT_STATUS_TYPES,
  ISSUE_STATUSES_MAX,
  ISSUE_STATUS_COLORS,
  ISSUE_STATUS_NAME_MAX_LENGTH,
  ISSUE_STATUS_TYPES,
  ISSUE_STATUS_TYPE_LABEL,
  type CreateIssueStatusRequest,
  type IssueStatus,
  type IssueStatusColor,
  type IssueStatusType,
  type UpdateIssueStatusRequest,
} from '@vectora-os/contracts';
import { errorCode, errorMessage } from '../auth/error-message';
import { revealErrors } from '../auth/form-a11y';
import { IdempotentAttempt, newIdempotencyKey } from '../projects/projects.api';
import { IssuesApi } from './issues.api';
import { StatusLabel } from './status-label';

type State = 'loading' | 'error' | 'ready';

/** Colour names as people read them; the colours are theme tokens (VX-130). */
export const STATUS_COLOR_LABEL: Record<IssueStatusColor, string> = {
  neutral: 'Grey',
  info: 'Blue',
  warning: 'Amber',
  success: 'Green',
  danger: 'Red',
  accent: 'Accent',
};

const canBeDefault = (type: IssueStatusType) =>
  (ISSUE_DEFAULT_STATUS_TYPES as readonly string[]).includes(type);

const CONFLICT_MESSAGE =
  'Someone changed the statuses meanwhile. This is the latest list; make your change again.';

/**
 * A project's issue statuses on its page (VX-131, VX-ADR-37): everyone with a role sees the set in
 * its order; maintainers and owners add, rename, retype, recolour, reorder and delete statuses and
 * choose the default. Moving is two buttons per status, so the order changes from the keyboard and
 * with one pointer press. Deleting a status moves its issues to another one first. Every change
 * carries the version on screen; when someone changed the set meanwhile, the latest set is shown
 * and nothing is overwritten.
 */
@Component({
  selector: 'vec-issue-status-editor',
  imports: [
    ReactiveFormsModule,
    StatusLabel,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiChevron,
    TuiDataListWrapper,
    TuiDialog,
    TuiDropdown,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <section class="panel" aria-labelledby="statuses-title">
      <div class="panel-header">
        <h2 class="section-title" id="statuses-title">Issue statuses</h2>
        @if (state() === 'ready') {
          <span class="count" aria-hidden="true">{{ statuses().length }}</span>
        }
        @if (canManage() && state() === 'ready') {
          <button
            appearance="secondary"
            class="add-status"
            iconStart="@tui.plus"
            size="s"
            tuiButton
            type="button"
            [disabled]="statuses().length >= max"
            (click)="openCreate()"
          >
            Add status
          </button>
        }
      </div>
      @switch (state()) {
        @case ('loading') {
          <div class="statuses-body" role="status">
            <span class="visually-hidden">Loading the statuses</span>
            <span class="skeleton skeleton_text" aria-hidden="true"></span>
          </div>
        }
        @case ('error') {
          <div class="statuses-body">
            <div
              appearance="negative"
              class="alert"
              role="alert"
              size="m"
              tuiNotification
            >
              {{ loadError() }}
            </div>
            <button
              appearance="secondary"
              size="s"
              tuiButton
              type="button"
              (click)="load()"
            >
              Try again
            </button>
          </div>
        }
        @default {
          @if (listError(); as message) {
            <div class="statuses-body">
              <div
                appearance="negative"
                class="alert"
                role="alert"
                size="m"
                tuiNotification
              >
                {{ message }}
              </div>
            </div>
          }
          <ol class="statuses" [attr.aria-busy]="busy()">
            @for (
              s of statuses();
              track s.id;
              let first = $first, last = $last
            ) {
              <li class="status-row" [attr.data-status]="s.name">
                <vec-status-label class="status-name" [status]="s" />
                <span class="status-type">{{ typeLabel[s.type] }}</span>
                @if (s.isDefault) {
                  <span class="badge">Default</span>
                }
                @if (canManage()) {
                  <span class="row-actions">
                    <button
                      appearance="flat-grayscale"
                      data-action="up"
                      iconStart="@tui.arrow-up"
                      size="xs"
                      tuiIconButton
                      type="button"
                      [attr.aria-label]="'Move ' + s.name + ' up'"
                      [disabled]="first || busy()"
                      (click)="move(s, -1)"
                    ></button>
                    <button
                      appearance="flat-grayscale"
                      data-action="down"
                      iconStart="@tui.arrow-down"
                      size="xs"
                      tuiIconButton
                      type="button"
                      [attr.aria-label]="'Move ' + s.name + ' down'"
                      [disabled]="last || busy()"
                      (click)="move(s, 1)"
                    ></button>
                    <button
                      appearance="flat-grayscale"
                      data-action="edit"
                      iconStart="@tui.pencil"
                      size="xs"
                      tuiIconButton
                      type="button"
                      [attr.aria-label]="'Edit ' + s.name"
                      [disabled]="busy()"
                      (click)="openEdit(s)"
                    ></button>
                    <button
                      appearance="flat-grayscale"
                      data-action="delete"
                      iconStart="@tui.trash-2"
                      size="xs"
                      tuiIconButton
                      type="button"
                      [attr.aria-label]="'Delete ' + s.name"
                      [disabled]="busy()"
                      (click)="openDelete(s)"
                    ></button>
                  </span>
                }
              </li>
            }
          </ol>
          <p class="statuses-hint">
            New issues start in the default status. Views across projects and
            progress count statuses by their type.
            @if (canManage() && statuses().length >= max) {
              A project has at most {{ max }} statuses.
            }
          </p>
        }
      }
      <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
    </section>

    <ng-template
      [tuiDialogOptions]="{
        label: editing() ? 'Edit status' : 'New status',
        size: 's',
      }"
      [(tuiDialog)]="formOpen"
    >
      @if (formError(); as message) {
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
      <form class="form" novalidate [formGroup]="form" (ngSubmit)="save()">
        <label class="field" tuiLabel>
          Name
          <tui-textfield>
            <input
              aria-describedby="status-name-error"
              autocomplete="off"
              formControlName="name"
              tuiAutoFocus
              tuiInput
            />
          </tui-textfield>
        </label>
        <tui-error formControlName="name" id="status-name-error" />
        <label class="field" tuiLabel>
          Type
          <tui-textfield
            tuiChevron
            [content]="typeOption"
            [stringify]="typeName"
            [tuiTextfieldCleaner]="false"
          >
            <input
              aria-describedby="status-type-hint"
              formControlName="type"
              tuiSelect
            />
            <tui-data-list-wrapper
              *tuiDropdown
              [itemContent]="typeOption"
              [items]="types"
            />
          </tui-textfield>
        </label>
        <p class="hint" id="status-type-hint">
          The type sets the icon and how views across projects count the status.
        </p>
        <label class="field" tuiLabel>
          Colour
          <tui-textfield
            tuiChevron
            [content]="colorOption"
            [stringify]="colorName"
            [tuiTextfieldCleaner]="false"
          >
            <input formControlName="color" tuiSelect />
            <tui-data-list-wrapper
              *tuiDropdown
              [itemContent]="colorOption"
              [items]="colors"
            />
          </tui-textfield>
        </label>
        @if (editing(); as status) {
          <label class="check">
            <input
              aria-describedby="status-default-hint"
              formControlName="isDefault"
              tuiCheckbox
              type="checkbox"
            />
            Default status
          </label>
          <p class="hint" id="status-default-hint">
            @if (status.isDefault) {
              New issues start here. To change it, make another status the
              default.
            } @else if (canBeDefault(form.controls.type.value)) {
              New issues will start here instead of in the current default.
            } @else {
              Only a Backlog or Not started status can be the default.
            }
          </p>
        }
        <div class="actions">
          <button size="m" tuiButton type="submit" [loading]="saving()">
            {{ editing() ? 'Save' : 'Add status' }}
          </button>
          <button
            appearance="secondary"
            size="m"
            tuiButton
            type="button"
            (click)="formOpen.set(false)"
          >
            Cancel
          </button>
        </div>
      </form>
    </ng-template>

    <ng-template
      [tuiDialogOptions]="{
        label: 'Delete ' + (deleting()?.name ?? 'status'),
        size: 's',
      }"
      [(tuiDialog)]="deleteOpen"
    >
      @if (deleting(); as status) {
        @if (deleteError(); as message) {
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
        @if (status.isDefault) {
          <p class="text">
            New issues start in {{ status.name }}. Make another status the
            default first, then delete this one.
          </p>
          <div class="actions">
            <button
              appearance="secondary"
              size="m"
              tuiButton
              type="button"
              (click)="deleteOpen.set(false)"
            >
              Close
            </button>
          </div>
        } @else if (isLastDone(status)) {
          <p class="text">
            {{ status.name }} is the project's only status of type Done. Add
            another Done status first, then delete this one.
          </p>
          <div class="actions">
            <button
              appearance="secondary"
              size="m"
              tuiButton
              type="button"
              (click)="deleteOpen.set(false)"
            >
              Close
            </button>
          </div>
        } @else {
          <form
            class="form"
            novalidate
            [formGroup]="deleteForm"
            (ngSubmit)="remove()"
          >
            <p class="text">
              Issues in {{ status.name }}, if any, move to the status you
              choose. Their history keeps the old name.
            </p>
            <label class="field" tuiLabel>
              Move its issues to
              <tui-textfield
                tuiChevron
                [content]="statusOption"
                [stringify]="statusName"
                [tuiTextfieldCleaner]="false"
              >
                <input tuiSelect tuiAutoFocus formControlName="moveTo" />
                <tui-data-list-wrapper
                  *tuiDropdown
                  [itemContent]="statusOption"
                  [items]="moveTargets()"
                />
              </tui-textfield>
            </label>
            <div class="actions">
              <button size="m" tuiButton type="submit" [loading]="saving()">
                Delete status
              </button>
              <button
                appearance="secondary"
                size="m"
                tuiButton
                type="button"
                (click)="deleteOpen.set(false)"
              >
                Cancel
              </button>
            </div>
          </form>
        }
      }
    </ng-template>

    <ng-template #statusOption let-status>
      @if (status) {
        <vec-status-label [status]="status" />
      }
    </ng-template>
    <ng-template #typeOption let-type>
      @if (type) {
        <vec-status-label [status]="typeSample(type)" />
      }
    </ng-template>
    <ng-template #colorOption let-color>
      @if (color) {
        <vec-status-label [status]="colorSample(color)" />
      }
    </ng-template>
  `,
  styleUrls: ['../projects/projects.less', './issue-status-editor.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueStatusEditor {
  private readonly api = inject(IssuesApi);
  private readonly pending = inject(PendingTasks);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly attempt = new IdempotentAttempt();

  /** The project's key or UUID. */
  readonly projectId = input.required<string>();
  /** Maintainers and owners change the set (`issue_status.manage`); the server checks it again. */
  readonly canManage = input(false);

  protected readonly max = ISSUE_STATUSES_MAX;
  protected readonly types = ISSUE_STATUS_TYPES;
  protected readonly colors = ISSUE_STATUS_COLORS;
  protected readonly typeLabel = ISSUE_STATUS_TYPE_LABEL;
  protected readonly colorLabel = STATUS_COLOR_LABEL;
  protected readonly canBeDefault = canBeDefault;
  protected readonly typeName = (t: IssueStatusType) =>
    ISSUE_STATUS_TYPE_LABEL[t];
  protected readonly colorName = (c: IssueStatusColor) => STATUS_COLOR_LABEL[c];
  protected readonly statusName = (s: IssueStatus) => s.name;
  /** How a type and a colour look in their pickers: the icon and the word, as on a status. */
  protected readonly typeSample = (type: IssueStatusType) => ({
    name: ISSUE_STATUS_TYPE_LABEL[type],
    type,
    color: 'neutral' as const,
  });
  protected readonly colorSample = (color: IssueStatusColor) => ({
    name: STATUS_COLOR_LABEL[color],
    type: this.form.controls.type.value,
    color,
  });

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal('');
  protected readonly statuses = signal<IssueStatus[]>([]);
  /** A change on its way; the list waits for it. */
  protected readonly busy = signal(false);
  protected readonly saving = signal(false);
  protected readonly listError = signal<string | null>(null);
  protected readonly announcement = signal('');

  protected readonly formOpen = signal(false);
  /** The status being edited; `null` when adding one. */
  protected readonly editing = signal<IssueStatus | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected readonly deleteOpen = signal(false);
  protected readonly deleting = signal<IssueStatus | null>(null);
  protected readonly deleteError = signal<string | null>(null);
  protected readonly deleteForm = new FormGroup({
    moveTo: new FormControl<IssueStatus | null>(null),
  });
  private readonly moveTo = this.deleteForm.controls.moveTo;
  protected readonly moveTargets = computed(() =>
    this.statuses().filter((s) => s.id !== this.deleting()?.id),
  );

  protected readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(ISSUE_STATUS_NAME_MAX_LENGTH),
        (control: AbstractControl) => this.nameTaken(control),
      ],
    }),
    type: new FormControl<IssueStatusType>('unstarted', { nonNullable: true }),
    color: new FormControl<IssueStatusColor>('neutral', { nonNullable: true }),
    isDefault: new FormControl(false, { nonNullable: true }),
  });

  constructor() {
    effect(() => {
      this.projectId();
      untracked(() => this.load());
    });
    // The default can only be a Backlog or Not started status, and is never unset directly.
    this.form.controls.type.valueChanges.subscribe(() => this.syncDefault());
  }

  protected load(): void {
    this.pending.run(() => this.refresh(true));
  }

  /** The latest set; the first load shows its own loading and error states. */
  private async refresh(first = false): Promise<void> {
    const id = this.projectId();
    if (first) this.state.set('loading');
    try {
      const statuses = await this.api.statuses(id);
      if (id !== this.projectId()) return;
      this.statuses.set(statuses);
      this.state.set('ready');
    } catch (error) {
      if (id !== this.projectId()) return;
      const message = errorMessage(error, 'Could not load the statuses.');
      if (first || this.state() !== 'ready') {
        this.loadError.set(message);
        this.state.set('error');
      } else {
        this.listError.set(message);
      }
    }
  }

  protected isLastDone(status: IssueStatus): boolean {
    return (
      status.type === 'done' &&
      !this.statuses().some((s) => s.type === 'done' && s.id !== status.id)
    );
  }

  // ── Order ──────────────────────────────────────────────────────────────────

  protected move(status: IssueStatus, delta: -1 | 1): void {
    this.pending.run(() => this.runMove(status, delta));
  }

  private async runMove(status: IssueStatus, delta: -1 | 1): Promise<void> {
    const position = status.position + delta;
    if (this.busy() || position < 0 || position >= this.statuses().length) {
      return;
    }
    this.busy.set(true);
    this.listError.set(null);
    try {
      await this.api.updateStatus(
        this.projectId(),
        status.id,
        { position, expectedVersion: status.version },
        newIdempotencyKey(),
      );
      await this.refresh();
      const moved = this.statuses().find((s) => s.id === status.id);
      if (moved) {
        this.announcement.set(
          `${moved.name} moved to ${moved.position + 1} of ${this.statuses().length}`,
        );
        this.focusRow(moved, delta < 0 ? 'up' : 'down');
      }
    } catch (error) {
      await this.refused(error, (message) => this.listError.set(message));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Keeps focus where the person is pressing: the same button of the moved status, or the other
   * arrow once the status reaches the top or the bottom.
   */
  private focusRow(status: IssueStatus, action: string): void {
    afterNextRender(
      () => {
        const row = [
          ...this.host.nativeElement.querySelectorAll<HTMLElement>(
            '.status-row',
          ),
        ].find((r) => r.dataset['status'] === status.name);
        const target =
          row?.querySelector<HTMLButtonElement>(
            `[data-action="${action}"]:not(:disabled)`,
          ) ??
          row?.querySelector<HTMLButtonElement>(
            '[data-action="up"]:not(:disabled), [data-action="down"]:not(:disabled)',
          );
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  // ── Add and edit ───────────────────────────────────────────────────────────

  protected openCreate(): void {
    this.editing.set(null);
    this.form.reset({
      name: '',
      type: 'unstarted',
      color: 'neutral',
      isDefault: false,
    });
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected openEdit(status: IssueStatus): void {
    this.editing.set(status);
    this.fill(status);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  private fill(status: IssueStatus): void {
    this.form.reset({
      name: status.name,
      type: status.type,
      color: status.color,
      isDefault: status.isDefault,
    });
    this.syncDefault();
  }

  private syncDefault(): void {
    const control = this.form.controls.isDefault;
    const status = this.editing();
    const allowed = canBeDefault(this.form.controls.type.value);
    if (!allowed && control.value) control.setValue(false);
    if (!status || status.isDefault || !allowed) {
      control.disable({ emitEvent: false });
    } else {
      control.enable({ emitEvent: false });
    }
  }

  /** Names are unique in the project, ignoring case (as the server checks). */
  private nameTaken(control: AbstractControl): ValidationErrors | null {
    const name = String(control.value ?? '')
      .trim()
      .toLowerCase();
    const own = this.editing()?.id;
    const taken = this.statuses().some(
      (s) => s.id !== own && s.name.toLowerCase() === name,
    );
    return taken
      ? {
          taken: new TuiValidationError(
            'The project already has a status with this name',
          ),
        }
      : null;
  }

  protected save(): void {
    this.pending.run(() => this.runSave());
  }

  private async runSave(): Promise<void> {
    if (this.saving()) return;
    const name = this.form.controls.name.value.trim();
    this.form.controls.name.setValue(name);
    if (this.form.invalid) {
      const dialog = this.host.nativeElement.ownerDocument.querySelector(
        'tui-dialog',
      ) as HTMLElement | null;
      revealErrors(this.form, dialog ?? this.host.nativeElement);
      return;
    }
    const { type, color } = this.form.getRawValue();
    const current = this.editing();
    this.saving.set(true);
    this.formError.set(null);
    try {
      let saved: IssueStatus;
      if (current) {
        const makeDefault =
          !current.isDefault && this.form.controls.isDefault.value;
        const request: UpdateIssueStatusRequest = {
          ...(name !== current.name && { name }),
          ...(type !== current.type && { type }),
          ...(color !== current.color && { color }),
          ...(makeDefault && { isDefault: true as const }),
          expectedVersion: current.version,
        };
        if (Object.keys(request).length === 1) {
          this.formOpen.set(false);
          return;
        }
        saved = await this.api.updateStatus(
          this.projectId(),
          current.id,
          request,
          this.attempt.keyFor({ id: current.id, ...request }),
        );
      } else {
        const request: CreateIssueStatusRequest = { name, type, color };
        saved = await this.api.createStatus(
          this.projectId(),
          request,
          this.attempt.keyFor(request),
        );
      }
      this.attempt.done();
      await this.refresh();
      this.formOpen.set(false);
      this.announcement.set(
        current ? `${saved.name} saved` : `${saved.name} added`,
      );
    } catch (error) {
      await this.refused(error, (message) => {
        this.formError.set(message);
        if (errorCode(error) !== 'VERSION_CONFLICT' || !current) return;
        // Show the latest version of the status, so the next save starts from it.
        const latest = this.statuses().find((s) => s.id === current.id);
        if (latest) {
          this.editing.set(latest);
          this.fill(latest);
        } else {
          this.formOpen.set(false);
          this.listError.set('Someone deleted this status meanwhile.');
        }
      });
    } finally {
      this.saving.set(false);
    }
  }

  // ── Delete ─────────────────────────────────────────────────────────────────

  protected openDelete(status: IssueStatus): void {
    this.deleting.set(status);
    const others = this.statuses().filter((s) => s.id !== status.id);
    this.moveTo.setValue(others.find((s) => s.isDefault) ?? others[0] ?? null);
    this.deleteError.set(null);
    this.deleteOpen.set(true);
  }

  protected remove(): void {
    this.pending.run(() => this.runRemove());
  }

  private async runRemove(): Promise<void> {
    const status = this.deleting();
    const target = this.moveTo.value;
    if (!status || !target || this.saving()) return;
    this.saving.set(true);
    this.deleteError.set(null);
    const request = {
      id: status.id,
      expectedVersion: status.version,
      moveTo: target.id,
    };
    try {
      await this.api.deleteStatus(
        this.projectId(),
        status.id,
        status.version,
        target.id,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      await this.refresh();
      this.deleteOpen.set(false);
      this.announcement.set(`${status.name} deleted`);
    } catch (error) {
      await this.refused(error, (message) => {
        this.deleteError.set(message);
        if (errorCode(error) !== 'VERSION_CONFLICT') return;
        const latest = this.statuses().find((s) => s.id === status.id);
        if (latest) this.deleting.set(latest);
        else this.deleteOpen.set(false);
      });
    } finally {
      this.saving.set(false);
    }
  }

  /** A refused change: on a version conflict the latest set comes first, then the message. */
  private async refused(
    error: unknown,
    show: (message: string) => void,
  ): Promise<void> {
    if (errorCode(error) === 'VERSION_CONFLICT') {
      await this.refresh();
      show(CONFLICT_MESSAGE);
      return;
    }
    if (error instanceof HttpErrorResponse && error.status === 403) {
      show('Only maintainers and owners change the statuses.');
      return;
    }
    show(errorMessage(error, 'Could not save the change.'));
  }
}
