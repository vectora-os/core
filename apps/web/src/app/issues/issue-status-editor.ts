// SPDX-License-Identifier: AGPL-3.0-only
import { STATUS_COLOR_LABEL, STATUS_TYPE_LABEL } from './issue-display';
import { I18n } from '../i18n/i18n';
import {
  CdkDrag,
  type CdkDragDrop,
  CdkDragHandle,
  CdkDropList,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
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
  TuiDataList,
  TuiDialog,
  TuiDropdown,
  TuiError,
  TuiIcon,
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
  type CreateIssueStatusRequest,
  type IssueStatus,
  type IssueStatusColor,
  type IssueStatusType,
  type UpdateIssueStatusRequest,
} from '@vectora-os/contracts';
import { isTypingTarget } from '@vectora-os/ui';
import { errorCode, errorMessage } from '../auth/error-message';
import { type PickerOption, VecPicker } from '../picker/picker';
import { IdempotentAttempt } from '../projects/projects.api';
import { projectValidationErrors } from '../projects/validation-errors';
import { IssuesApi } from './issues.api';
import { StatusLabel } from './status-label';

type State = 'loading' | 'error' | 'ready';
type StatusChange = Omit<UpdateIssueStatusRequest, 'expectedVersion'>;
/** The controls of a row that keep focus through a change (`data-action`). */
type RowAction = 'name' | 'type' | 'color' | 'menu';

const canBeDefault = (type: IssueStatusType) =>
  (ISSUE_DEFAULT_STATUS_TYPES as readonly string[]).includes(type);

/**
 * A project's issue statuses on its page (VX-131, VX-ADR-37): everyone with a role sees the set in
 * its order; maintainers and owners change it in place (the create-and-edit plan, step 7): a click
 * or Enter on a name makes it a field, the type and the colour are quiet buttons with a menu, and
 * "Add status" opens a line that stays for the next one. A row is dragged by its handle, or moved
 * with `Alt` + `↑` / `↓`, or from its menu: one pointer press, without dragging (WCAG 2.5.7).
 * Deleting a status moves its issues to another one first. Every change carries the version on
 * screen; when someone changed the set meanwhile, the latest set is shown and nothing is
 * overwritten.
 */
@Component({
  selector: 'vec-issue-status-editor',
  imports: [
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    ReactiveFormsModule,
    StatusLabel,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataList,
    TuiDataListWrapper,
    TuiDialog,
    TuiDropdown,
    TuiError,
    TuiIcon,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    VecPicker,
  ],
  providers: [projectValidationErrors],
  host: { '(keydown)': 'onKeydown($event)' },
  template: `
    <section class="panel" aria-labelledby="statuses-title">
      <div class="panel-header">
        <h2 class="section-title" id="statuses-title">
          {{ t('statuses.title') }}
        </h2>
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
            data-add
            [disabled]="adding() || statuses().length >= max"
            (click)="openAdd()"
          >
            {{ t('statuses.add') }}
          </button>
        }
      </div>
      @switch (state()) {
        @case ('loading') {
          <div class="statuses-body" role="status">
            <span class="visually-hidden">{{ t('statuses.loading') }}</span>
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
              {{ t('common.tryAgain') }}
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
          <ol
            cdkDropList
            cdkDropListLockAxis="y"
            class="statuses"
            [attr.aria-busy]="busy()"
            [cdkDropListDisabled]="!canManage()"
            (cdkDropListDropped)="dropped($event)"
          >
            @for (
              s of statuses();
              track s.id;
              let first = $first, last = $last
            ) {
              <li
                cdkDrag
                class="status-row"
                [class.status-row_editable]="canManage()"
                [attr.data-id]="s.id"
                [attr.data-status]="s.name"
                [cdkDragData]="s"
              >
                @if (canManage()) {
                  <!-- For the pointer; the keyboard has Alt + arrows and the menu. -->
                  <span aria-hidden="true" cdkDragHandle class="handle"
                    ><tui-icon icon="@tui.grip-vertical"
                  /></span>
                  <div class="status-name">
                    @if (renaming() === s.id) {
                      <input
                        aria-describedby="status-name-error"
                        autocomplete="off"
                        class="name-field"
                        data-rename
                        [attr.aria-invalid]="
                          nameControl.invalid && nameControl.touched
                        "
                        [attr.aria-label]="t('statuses.name')"
                        [formControl]="nameControl"
                        (blur)="saveName('blur')"
                        (keydown.enter)="
                          $event.preventDefault(); saveName('enter')
                        "
                        (keydown.escape)="
                          $event.stopPropagation(); closeName(true)
                        "
                      />
                      @if (nameControl.invalid && nameControl.touched) {
                        <tui-error
                          id="status-name-error"
                          [formControl]="nameControl"
                        />
                      }
                    } @else {
                      <button
                        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                        class="name-button"
                        data-action="name"
                        type="button"
                        [attr.aria-description]="t('statuses.nameHint')"
                        [attr.title]="t('statuses.nameHint')"
                        (click)="rename(s)"
                      >
                        <vec-status-label [status]="s" />
                      </button>
                    }
                  </div>
                  <vec-picker
                    class="status-type"
                    data-action="type"
                    [emptyText]="t('common.nothingFound')"
                    [label]="t('statuses.typeOf', { status: s.name })"
                    [optionTemplate]="typeOption"
                    [options]="typeOptions()"
                    [placeholder]="t('statuses.changeType')"
                    [value]="s.type"
                    (picked)="setType(s, $event)"
                  />
                  <vec-picker
                    class="status-color"
                    data-action="color"
                    [emptyText]="t('common.nothingFound')"
                    [label]="t('statuses.colourOf', { status: s.name })"
                    [optionTemplate]="colorOption"
                    [options]="colorOptions()"
                    [placeholder]="t('statuses.changeColour')"
                    [value]="s.color"
                    (picked)="setColor(s, $event)"
                  />
                  <span class="status-default">
                    @if (s.isDefault) {
                      <span class="badge">{{ t('statuses.default') }}</span>
                    }
                  </span>
                  <button
                    appearance="flat-grayscale"
                    data-action="menu"
                    iconStart="@tui.ellipsis"
                    size="xs"
                    tuiDropdownRole="menu"
                    tuiIconButton
                    type="button"
                    [attr.aria-label]="
                      t('statuses.actions', { status: s.name })
                    "
                    [tuiDropdown]="menu"
                    [tuiDropdownOpen]="menuOf() === s.id"
                    (tuiDropdownOpenChange)="menuOf.set($event ? s.id : null)"
                  ></button>
                  <ng-template #menu>
                    <tui-data-list
                      [attr.aria-label]="
                        t('statuses.actions', { status: s.name })
                      "
                    >
                      @if (!s.isDefault && canBeDefault(s.type)) {
                        <button
                          role="menuitem"
                          tuiOption
                          type="button"
                          (click)="makeDefault(s)"
                        >
                          {{ t('statuses.makeDefault') }}
                        </button>
                      }
                      @if (!first) {
                        <button
                          role="menuitem"
                          tuiOption
                          type="button"
                          (click)="move(s, -1)"
                        >
                          {{ t('statuses.moveUp') }}
                        </button>
                      }
                      @if (!last) {
                        <button
                          role="menuitem"
                          tuiOption
                          type="button"
                          (click)="move(s, 1)"
                        >
                          {{ t('statuses.moveDown') }}
                        </button>
                      }
                      <button
                        role="menuitem"
                        tuiOption
                        type="button"
                        (click)="openDelete(s)"
                      >
                        {{ t('statuses.delete') }}
                      </button>
                    </tui-data-list>
                  </ng-template>
                } @else {
                  <vec-status-label class="status-name" [status]="s" />
                  <span class="status-type">{{ t(typeLabel[s.type]) }}</span>
                  @if (s.isDefault) {
                    <span class="badge">{{ t('statuses.default') }}</span>
                  }
                }
              </li>
            }
          </ol>
          @if (adding()) {
            <form
              class="add-row"
              novalidate
              [attr.aria-label]="t('statuses.add')"
              (keydown.escape)="closeAdd()"
              (submit)="$event.preventDefault(); add()"
            >
              <div class="status-name">
                <input
                  aria-describedby="new-status-error"
                  autocomplete="off"
                  class="name-field"
                  data-new-name
                  [attr.aria-invalid]="newName.invalid && newName.touched"
                  [attr.aria-label]="t('statuses.name')"
                  [formControl]="newName"
                  [placeholder]="t('statuses.namePlaceholder')"
                />
                @if (newName.invalid && newName.touched) {
                  <tui-error id="new-status-error" [formControl]="newName" />
                }
              </div>
              <vec-picker
                class="status-type"
                [emptyText]="t('common.nothingFound')"
                [label]="t('statuses.type')"
                [optionTemplate]="typeOption"
                [options]="typeOptions()"
                [placeholder]="t('statuses.changeType')"
                [value]="newType()"
                (picked)="newType.set(asType($event))"
              />
              <vec-picker
                class="status-color"
                [emptyText]="t('common.nothingFound')"
                [label]="t('statuses.colour')"
                [optionTemplate]="colorOption"
                [options]="colorOptions()"
                [placeholder]="t('statuses.changeColour')"
                [value]="newColor()"
                (picked)="newColor.set(asColor($event))"
              />
              <span class="row-actions">
                <button size="xs" tuiButton type="submit" [loading]="saving()">
                  {{ t('statuses.addOne') }}
                </button>
                <button
                  appearance="flat-grayscale"
                  iconStart="@tui.x"
                  size="xs"
                  tuiIconButton
                  type="button"
                  [attr.aria-label]="t('common.close')"
                  (click)="closeAdd()"
                ></button>
              </span>
            </form>
          }
          <p class="statuses-hint">
            {{ t('statuses.hint') }}
            @if (canManage() && statuses().length >= max) {
              {{ t('statuses.limit', { count: max }) }}
            }
          </p>
        }
      }
      <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
    </section>

    <ng-template
      [tuiDialogOptions]="{
        label: t('statuses.deleteOne', { status: deleting()?.name ?? '' }),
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
            {{ t('statuses.deleteDefault', { status: status.name }) }}
          </p>
          <div class="actions">
            <button
              appearance="secondary"
              size="m"
              tuiButton
              type="button"
              (click)="deleteOpen.set(false)"
            >
              {{ t('common.close') }}
            </button>
          </div>
        } @else if (isLastDone(status)) {
          <p class="text">
            {{ t('statuses.deleteLastDone', { status: status.name }) }}
          </p>
          <div class="actions">
            <button
              appearance="secondary"
              size="m"
              tuiButton
              type="button"
              (click)="deleteOpen.set(false)"
            >
              {{ t('common.close') }}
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
              {{ t('statuses.deleteMoves', { status: status.name }) }}
            </p>
            <label class="field" tuiLabel>
              {{ t('statuses.moveTo') }}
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
                {{ t('statuses.delete') }}
              </button>
              <button
                appearance="secondary"
                size="m"
                tuiButton
                type="button"
                (click)="deleteOpen.set(false)"
              >
                {{ t('common.cancel') }}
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
    <ng-template #typeOption let-option>
      <vec-status-label [status]="typeSample(option)" />
    </ng-template>
    <ng-template #colorOption let-option>
      <vec-status-label [status]="colorSample(option)" />
    </ng-template>
  `,
  styleUrls: ['../projects/projects.less', './issue-status-editor.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueStatusEditor {
  protected readonly t = inject(I18n).t;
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
  protected readonly typeLabel = STATUS_TYPE_LABEL;
  protected readonly canBeDefault = canBeDefault;
  protected readonly statusName = (s: IssueStatus) => s.name;
  protected readonly typeOptions = computed<PickerOption[]>(() =>
    ISSUE_STATUS_TYPES.map((id) => ({
      id,
      label: this.t(STATUS_TYPE_LABEL[id]),
    })),
  );
  protected readonly colorOptions = computed<PickerOption[]>(() =>
    ISSUE_STATUS_COLORS.map((id) => ({
      id,
      label: this.t(STATUS_COLOR_LABEL[id]),
    })),
  );
  protected readonly asType = (id: string) => id as IssueStatusType;
  protected readonly asColor = (id: string) => id as IssueStatusColor;
  /** How a type and a colour look in their menus: the icon and the word, as on a status. */
  protected readonly typeSample = (option: PickerOption) => ({
    name: option.label,
    type: this.asType(option.id),
    color: 'neutral' as const,
  });
  protected readonly colorSample = (option: PickerOption) => ({
    name: option.label,
    type: 'started' as const,
    color: this.asColor(option.id),
  });

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal('');
  protected readonly statuses = signal<IssueStatus[]>([]);
  /** A change on its way; the next ones wait for it in turn. */
  protected readonly busy = signal(false);
  private queue: Promise<unknown> = Promise.resolve();
  protected readonly saving = signal(false);
  protected readonly listError = signal<string | null>(null);
  protected readonly announcement = signal('');

  /** The status whose name is a field now. */
  protected readonly renaming = signal<string | null>(null);
  private savingName = false;
  protected readonly nameControl = this.nameField(() => this.renaming());
  /** The status whose menu is open. */
  protected readonly menuOf = signal<string | null>(null);

  /** The line for a new status is open; it stays for the next one. */
  protected readonly adding = signal(false);
  protected readonly newName = this.nameField(() => null);
  protected readonly newType = signal<IssueStatusType>('unstarted');
  protected readonly newColor = signal<IssueStatusColor>('neutral');

  protected readonly deleteOpen = signal(false);
  protected readonly deleting = signal<IssueStatus | null>(null);
  protected readonly deleteError = signal<string | null>(null);
  protected readonly deleteForm = new FormGroup({
    moveTo: new FormControl<IssueStatus | null>(null),
  });
  private readonly target = this.deleteForm.controls.moveTo;
  protected readonly moveTargets = computed(() =>
    this.statuses().filter((s) => s.id !== this.deleting()?.id),
  );

  constructor() {
    effect(() => {
      this.projectId();
      untracked(() => this.load());
    });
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
      const message = errorMessage(
        this.t,
        error,
        this.t('statuses.loadFailed'),
      );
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

  // ── In place ───────────────────────────────────────────────────────────────

  private nameField(own: () => string | null): FormControl<string> {
    return new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(ISSUE_STATUS_NAME_MAX_LENGTH),
        (control: AbstractControl) => this.nameTaken(control, own()),
      ],
    });
  }

  /** Names are unique in the project, ignoring case (as the server checks). */
  private nameTaken(
    control: AbstractControl,
    own: string | null,
  ): ValidationErrors | null {
    const name = String(control.value ?? '')
      .trim()
      .toLowerCase();
    const taken = this.statuses().some(
      (s) => s.id !== own && s.name.toLowerCase() === name,
    );
    return taken
      ? {
          taken: new TuiValidationError(this.t('error.STATUS_NAME_TAKEN')),
        }
      : null;
  }

  protected rename(status: IssueStatus): void {
    this.renaming.set(status.id);
    this.nameControl.reset(status.name);
    this.afterRender(() => {
      const field =
        this.host.nativeElement.querySelector<HTMLInputElement>(
          'input[data-rename]',
        );
      field?.focus();
      field?.select();
    });
  }

  protected closeName(refocus: boolean): void {
    const id = this.renaming();
    this.renaming.set(null);
    if (id && refocus) this.focusRow(id, 'name');
  }

  /**
   * Enter saves the name and says what is wrong with it; leaving the field saves it too, or puts the
   * old one back when it cannot be saved.
   */
  protected saveName(from: 'enter' | 'blur'): void {
    const id = this.renaming();
    if (!id || this.savingName) return;
    const name = this.nameControl.value.trim();
    this.nameControl.setValue(name);
    if (this.nameControl.invalid) {
      if (from === 'blur') this.closeName(false);
      else this.nameControl.markAsTouched();
      return;
    }
    this.savingName = true;
    this.pending.run(async () => {
      const saved = await this.change(id, { name });
      this.savingName = false;
      // Not saved: the field keeps what was typed, unless the status is gone.
      if (saved || !this.statuses().some((s) => s.id === id)) {
        this.closeName(from === 'enter');
      }
    });
  }

  protected setType(status: IssueStatus, id: string): void {
    void this.change(status.id, { type: this.asType(id) }, 'type');
  }

  protected setColor(status: IssueStatus, id: string): void {
    void this.change(status.id, { color: this.asColor(id) }, 'color');
  }

  protected makeDefault(status: IssueStatus): void {
    this.menuOf.set(null);
    void this.change(status.id, { isDefault: true }, 'menu');
  }

  /** One change after another, each at the version the one before left. `true` once it is saved. */
  private change(
    id: string,
    change: StatusChange,
    focus: RowAction | null = null,
  ): Promise<boolean> {
    const done = this.pending.add();
    const run = this.queue.then(() => this.runChange(id, change, focus));
    this.queue = run;
    return run.finally(done);
  }

  private async runChange(
    id: string,
    change: StatusChange,
    focus: RowAction | null,
  ): Promise<boolean> {
    const status = this.statuses().find((s) => s.id === id);
    if (!status) {
      this.listError.set(this.t('statuses.deletedMeanwhile'));
      return false;
    }
    if (change.name === status.name) return true;
    const request = { ...change, expectedVersion: status.version };
    this.busy.set(true);
    this.listError.set(null);
    try {
      await this.api.updateStatus(
        this.projectId(),
        id,
        request,
        this.attempt.keyFor({ id, ...request }),
      );
      this.attempt.done();
      await this.refresh();
      this.announce(id, change.position !== undefined);
      return true;
    } catch (error) {
      await this.refused(error, (message) =>
        this.listError.set(
          this.statuses().some((s) => s.id === id)
            ? message
            : this.t('statuses.deletedMeanwhile'),
        ),
      );
      return false;
    } finally {
      this.busy.set(false);
      if (focus) this.focusRow(id, focus);
    }
  }

  private announce(id: string, moved: boolean): void {
    const index = this.statuses().findIndex((s) => s.id === id);
    const status = this.statuses()[index];
    if (!status) return;
    this.announcement.set(
      moved
        ? this.t('statuses.moved', {
            status: status.name,
            position: index + 1,
            total: this.statuses().length,
          })
        : this.t('statuses.saved', { status: status.name }),
    );
  }

  // ── Order ──────────────────────────────────────────────────────────────────

  /** `Alt` + `↑` / `↓` anywhere on a row but in a text field. */
  protected onKeydown(event: KeyboardEvent): void {
    const delta = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (
      !delta ||
      !event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.repeat ||
      isTypingTarget(event.target) ||
      !this.canManage()
    ) {
      return;
    }
    const target = event.target as Element;
    const id = target.closest<HTMLElement>('[data-id]')?.dataset['id'];
    const status = this.statuses().find((s) => s.id === id);
    if (!status) return;
    event.preventDefault();
    const action = target.closest<HTMLElement>('[data-action]')?.dataset[
      'action'
    ] as RowAction | undefined;
    this.move(status, delta, action ?? 'name');
  }

  protected move(
    status: IssueStatus,
    delta: number,
    focus: RowAction = 'menu',
  ): void {
    this.menuOf.set(null);
    const index = this.statuses().findIndex((s) => s.id === status.id);
    this.moveTo(status.id, index, index + delta, focus);
  }

  protected dropped(event: CdkDragDrop<unknown, unknown, IssueStatus>): void {
    const { item, previousIndex, currentIndex } = event;
    this.moveTo(item.data.id, previousIndex, currentIndex, null);
  }

  /** The row moves at once; refused, it goes back. */
  private moveTo(
    id: string,
    from: number,
    to: number,
    focus: RowAction | null,
  ): void {
    const before = this.statuses();
    if (from === to || to < 0 || to >= before.length) return;
    const after = [...before];
    moveItemInArray(after, from, to);
    this.statuses.set(after);
    void this.change(id, { position: to }, focus).then((saved) => {
      if (!saved && this.statuses() === after) this.statuses.set(before);
    });
  }

  /** Moving a row in the page drops its focus: it goes back to the control that had it. */
  private focusRow(id: string, action: RowAction): void {
    this.afterRender(() => {
      const control = this.host.nativeElement.querySelector<HTMLElement>(
        `[data-id="${id}"] [data-action="${action}"]`,
      );
      (control?.querySelector('button') ?? control)?.focus();
    });
  }

  private afterRender(action: () => void): void {
    afterNextRender(action, { injector: this.injector });
  }

  // ── Add ────────────────────────────────────────────────────────────────────

  protected openAdd(): void {
    this.newName.reset();
    this.newType.set('unstarted');
    this.newColor.set('neutral');
    this.adding.set(true);
    this.focusNewName();
  }

  protected closeAdd(): void {
    this.adding.set(false);
    this.focusAdd();
  }

  private focusNewName(): void {
    this.afterRender(() =>
      this.host.nativeElement
        .querySelector<HTMLInputElement>('input[data-new-name]')
        ?.focus(),
    );
  }

  private focusAdd(): void {
    this.afterRender(() =>
      this.host.nativeElement
        .querySelector<HTMLButtonElement>('button[data-add]')
        ?.focus(),
    );
  }

  /** After the last status of its type, or of the types before it. */
  private placeFor(type: IssueStatusType): number {
    const types = this.statuses().map((s) => s.type);
    const same = types.lastIndexOf(type);
    if (same >= 0) return same + 1;
    const rank = (t: IssueStatusType) => ISSUE_STATUS_TYPES.indexOf(t);
    return types.reduce(
      (place, t, i) => (rank(t) < rank(type) ? i + 1 : place),
      0,
    );
  }

  protected add(): void {
    if (this.saving()) return;
    const name = this.newName.value.trim();
    this.newName.setValue(name);
    if (this.newName.invalid) {
      this.newName.markAsTouched();
      this.focusNewName();
      return;
    }
    this.pending.run(() => this.runAdd(name));
  }

  private async runAdd(name: string): Promise<void> {
    const type = this.newType();
    const request: CreateIssueStatusRequest = {
      name,
      type,
      color: this.newColor(),
      position: this.placeFor(type),
    };
    this.saving.set(true);
    this.listError.set(null);
    try {
      const { name: added } = await this.api.createStatus(
        this.projectId(),
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      await this.refresh();
      this.announcement.set(this.t('statuses.added', { status: added }));
      this.newName.reset();
      if (this.statuses().length >= this.max) this.adding.set(false);
    } catch (error) {
      await this.refused(error, (message) => this.listError.set(message));
    } finally {
      this.saving.set(false);
      this.focusNewName();
    }
  }

  // ── Delete ─────────────────────────────────────────────────────────────────

  protected openDelete(status: IssueStatus): void {
    this.menuOf.set(null);
    this.deleting.set(status);
    const others = this.statuses().filter((s) => s.id !== status.id);
    this.target.setValue(others.find((s) => s.isDefault) ?? others[0] ?? null);
    this.deleteError.set(null);
    this.deleteOpen.set(true);
  }

  protected remove(): void {
    this.pending.run(() => this.runRemove());
  }

  private async runRemove(): Promise<void> {
    const status = this.deleting();
    const target = this.target.value;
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
      this.announcement.set(
        this.t('statuses.deleted', { status: status.name }),
      );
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
      show(this.t('statuses.conflict'));
      return;
    }
    if (error instanceof HttpErrorResponse && error.status === 403) {
      show(this.t('statuses.notAllowed'));
      return;
    }
    show(errorMessage(this.t, error, this.t('issue.saveFailed')));
  }
}
