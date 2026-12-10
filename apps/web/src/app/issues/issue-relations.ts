// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PendingTasks,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TuiValidationError } from '@taiga-ui/cdk';
import {
  TuiButton,
  TuiDropdown,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiTextfield,
} from '@taiga-ui/core';
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit';
import {
  ISSUE_RELATION_TYPES,
  type IssueRelation,
  type IssueRelationType,
} from '@vectora-os/contracts';
import { HttpErrorResponse } from '@angular/common/http';
import { errorCode, errorMessage } from '../auth/error-message';
import { IdempotentAttempt } from '../projects/projects.api';
import { RELATION_LABEL, STATUS_ICON } from './issue-display';
import { IssuesApi } from './issues.api';

/**
 * The "Relations" block of an issue (VX-125): blocks / blocked by, relates, duplicates /
 * duplicated by, grouped by type. Members add one by the other issue's key (`R` on the page puts
 * focus there) and remove one at its version.
 */
@Component({
  selector: 'vec-issue-relations',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiDropdown,
    TuiError,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <section class="panel panel_padded" aria-labelledby="relations-title">
      <h2 class="section-title" id="relations-title">
        {{ t('relations.title') }}
      </h2>
      @if (loadError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      } @else if (groups().length === 0) {
        <p class="text">{{ t('relations.none') }}</p>
      } @else {
        @for (group of groups(); track group.type) {
          <h3 class="group-title">{{ t(label[group.type]) }}</h3>
          <ul class="relations">
            @for (r of group.relations; track r.id) {
              <li class="relation">
                <tui-icon
                  class="status-icon"
                  [class]="'status_' + r.issue.status.color"
                  [icon]="statusIcon[r.issue.status.type]"
                />
                <span class="visually-hidden">{{ r.issue.status.name }}</span>
                <a class="relation-link" [routerLink]="['/issues', r.issue.key]"
                  ><span class="key">{{ r.issue.key }}</span
                  >&ngsp;<span class="relation-title">{{
                    r.issue.title
                  }}</span></a
                >
                @if (canEdit()) {
                  <button
                    appearance="flat-grayscale"
                    class="remove"
                    iconStart="@tui.x"
                    size="xs"
                    tuiIconButton
                    type="button"
                    [attr.aria-label]="
                      t('relations.remove', {
                        relation: t(label[r.type]),
                        key: r.issue.key,
                      })
                    "
                    [disabled]="removing() === r.id"
                    (click)="remove(r)"
                  ></button>
                }
              </li>
            }
          </ul>
        }
      }
      @if (canEdit()) {
        <form class="add" novalidate [formGroup]="form" (ngSubmit)="add()">
          <label class="field add-field" tuiLabel>
            {{ t('relations.type') }}
            <tui-textfield
              tuiChevron
              [stringify]="typeName"
              [tuiTextfieldCleaner]="false"
            >
              <input formControlName="type" tuiSelect />
              <tui-data-list-wrapper *tuiDropdown [items]="types" />
            </tui-textfield>
          </label>
          <label class="field add-field add-field_key" tuiLabel>
            <span class="picker-label"
              >{{ t('relations.issue') }} <kbd aria-hidden="true">R</kbd></span
            >
            <tui-textfield>
              <input
                aria-describedby="relation-error"
                aria-keyshortcuts="r"
                autocomplete="off"
                formControlName="target"
                tuiInput
                [placeholder]="issueKey().split('-')[0] + '-12'"
              />
            </tui-textfield>
            <tui-error formControlName="target" id="relation-error" />
          </label>
          <button
            appearance="secondary"
            class="add-button"
            size="m"
            tuiButton
            type="submit"
            [loading]="adding()"
          >
            {{ t('common.add') }}
          </button>
        </form>
      }
      <span class="visually-hidden" aria-live="polite">{{
        announcement()
      }}</span>
    </section>
  `,
  styleUrls: [
    '../projects/projects.less',
    './issues.less',
    './issue-relations.less',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueRelations {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(IssuesApi);
  private readonly pending = inject(PendingTasks);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly addAttempt = new IdempotentAttempt();
  private readonly removeAttempt = new IdempotentAttempt();

  /** The issue's id (stable across key changes) and key (for messages). */
  readonly issueId = input.required<string>();
  readonly issueKey = input.required<string>();
  readonly canEdit = input(false);

  protected readonly types = ISSUE_RELATION_TYPES;
  protected readonly label = RELATION_LABEL;
  protected readonly typeName = (type: IssueRelationType) =>
    this.t(RELATION_LABEL[type]);
  protected readonly statusIcon = STATUS_ICON;

  protected readonly relations = signal<IssueRelation[]>([]);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly removing = signal<string | null>(null);
  protected readonly addError = signal('');
  protected readonly announcement = signal('');

  protected readonly groups = computed(() =>
    ISSUE_RELATION_TYPES.map((type) => ({
      type,
      relations: this.relations().filter((r) => r.type === type),
    })).filter((g) => g.relations.length > 0),
  );

  protected readonly form = new FormGroup({
    type: new FormControl<IssueRelationType>('relates', { nonNullable: true }),
    target: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  constructor() {
    effect(() => {
      const id = this.issueId();
      untracked(() => this.pending.run(() => this.load(id)));
    });
  }

  /** `R` on the page: straight to the key field. */
  focusAdd(): void {
    this.host.nativeElement
      .querySelector<HTMLInputElement>('input[formcontrolname="target"]')
      ?.focus();
  }

  private async load(id = this.issueId()): Promise<void> {
    try {
      const relations = await this.api.relations(id);
      if (id !== this.issueId()) return;
      this.relations.set(relations);
      this.loadError.set(null);
    } catch (error) {
      this.loadError.set(
        errorMessage(this.t, error, this.t('relations.loadFailed')),
      );
    }
  }

  protected add(): void {
    this.pending.run(() => this.runAdd());
  }

  private async runAdd(): Promise<void> {
    if (this.adding()) return;
    const target = this.form.controls.target.value.trim();
    if (!target) {
      this.refuse(this.t('relations.enterKey'));
      return;
    }
    const request = { type: this.form.controls.type.value, target };
    this.adding.set(true);
    this.addError.set('');
    try {
      const added = await this.api.addRelation(
        this.issueId(),
        request,
        this.addAttempt.keyFor(request),
      );
      this.addAttempt.done();
      this.form.controls.target.setValue('');
      this.announcement.set(
        this.t('relations.added', {
          relation: this.t(this.label[added.type]),
          key: added.issue.key,
        }),
      );
      await this.load();
      this.focusAdd();
    } catch (error) {
      this.refuse(
        error instanceof HttpErrorResponse && error.status === 404
          ? this.t('relations.noIssue', { key: target.toUpperCase() })
          : errorMessage(this.t, error, this.t('relations.addFailed')),
      );
    } finally {
      this.adding.set(false);
    }
  }

  /**
   * The field is marked invalid (Taiga sets `aria-invalid` from the control) until the next edit,
   * and its message is read with it (`aria-describedby`).
   */
  private refuse(message: string): void {
    const target = this.form.controls.target;
    // tui-error shows the message of a TuiValidationError as it is.
    target.setErrors({ refused: new TuiValidationError(message) });
    target.markAsTouched();
    this.addError.set(message);
    this.focusAdd();
  }

  protected remove(relation: IssueRelation): void {
    this.pending.run(() => this.runRemove(relation));
  }

  private async runRemove(relation: IssueRelation): Promise<void> {
    const request = { id: relation.id, version: relation.version };
    this.removing.set(relation.id);
    try {
      await this.api.removeRelation(
        this.issueId(),
        relation.id,
        relation.version,
        this.removeAttempt.keyFor(request),
      );
      this.removeAttempt.done();
      this.announcement.set(
        this.t('relations.removed', {
          relation: this.t(this.label[relation.type]),
          key: relation.issue.key,
        }),
      );
    } catch (error) {
      // Someone removed or changed it meanwhile: the reload shows what is true now.
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      this.announcement.set(
        status === 404 || errorCode(error) === 'VERSION_CONFLICT'
          ? this.t('relations.changed')
          : errorMessage(this.t, error, this.t('relations.removeFailed')),
      );
    } finally {
      this.removing.set(null);
      await this.load();
      this.focusAdd();
    }
  }
}
