// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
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
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  TuiButton,
  TuiDropdown,
  TuiIcon,
  TuiLabel,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit';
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
import { LinkPicker } from './link-picker';

/**
 * The "Relations" block of an issue (VX-125): blocks / blocked by, relates, duplicates /
 * duplicated by, grouped by type. Members add one by words of the other issue's title or its key (`R`
 * on the page) and remove one at its version.
 */
@Component({
  selector: 'vec-issue-relations',
  imports: [
    LinkPicker,
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiChevron,
    TuiDataListWrapper,
    TuiDropdown,
    TuiIcon,
    TuiLabel,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <section class="block" aria-labelledby="relations-title">
      <div class="block-head">
        <h2 class="block-title" id="relations-title">
          {{ t('relations.title') }}
        </h2>
        @if (canEdit()) {
          <button
            appearance="flat-grayscale"
            aria-keyshortcuts="r"
            class="add-toggle"
            iconStart="@tui.plus"
            size="xs"
            tuiIconButton
            type="button"
            [attr.aria-expanded]="open()"
            [attr.aria-label]="t('relations.add')"
            [attr.title]="
              t('links.shortcut', { name: t('relations.add'), key: 'R' })
            "
            (click)="toggle()"
          ></button>
        }
      </div>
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
      @if (canEdit() && open()) {
        <vec-link-picker
          errorId="relation-error"
          [busy]="adding()"
          [label]="t('relations.issue')"
          [placeholder]="t('links.findIssue', { key: projectKey() + '-12' })"
          [search]="search"
          [submitLabel]="t('common.add')"
          (chosen)="add($event)"
          (closed)="close()"
        >
          <label class="field add-field" tuiLabel [formGroup]="form">
            <span class="picker-label">{{ t('relations.type') }}</span>
            <tui-textfield
              tuiChevron
              tuiTextfieldSize="s"
              [stringify]="typeName"
              [tuiTextfieldCleaner]="false"
            >
              <input formControlName="type" tuiSelect />
              <tui-data-list-wrapper *tuiDropdown [items]="types" />
            </tui-textfield>
          </label>
        </vec-link-picker>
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
  private readonly injector = inject(Injector);
  private readonly picker = viewChild(LinkPicker);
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

  /** Read by the issue page too, which says "Blocked by" above the description. */
  readonly relations = signal<IssueRelation[]>([]);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly removing = signal<string | null>(null);
  protected readonly open = signal(false);
  protected readonly announcement = signal('');

  protected readonly groups = computed(() =>
    ISSUE_RELATION_TYPES.map((type) => ({
      type,
      relations: this.relations().filter((r) => r.type === type),
    })).filter((g) => g.relations.length > 0),
  );

  protected readonly form = new FormGroup({
    type: new FormControl<IssueRelationType>('relates', { nonNullable: true }),
  });

  constructor() {
    effect(() => {
      const id = this.issueId();
      untracked(() => this.pending.run(() => this.load(id)));
    });
  }

  protected readonly projectKey = computed(() => this.issueKey().split('-')[0]);

  /** Issues to relate: not this one, nor one it already has a relation with. */
  protected readonly search = async (text: string) => {
    const { issues } = await this.api.listAll(
      { project: [this.projectKey()] },
      { text },
    );
    const taken = new Set(this.relations().map((r) => r.issue.id));
    return issues.filter((i) => i.id !== this.issueId() && !taken.has(i.id));
  };

  /** `R` on the page: opens the form, at the field for the issue. */
  focusAdd(): void {
    this.open.set(true);
    afterNextRender(() => this.picker()?.focus(), { injector: this.injector });
  }

  protected toggle(): void {
    if (this.open()) this.close();
    else this.focusAdd();
  }

  protected close(): void {
    this.open.set(false);
    this.focusToggle();
  }

  private focusToggle(): void {
    this.host.nativeElement
      .querySelector<HTMLButtonElement>('.add-toggle')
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

  protected add(target: string): void {
    this.pending.run(() => this.runAdd(target));
  }

  private async runAdd(target: string): Promise<void> {
    if (this.adding()) return;
    if (!target) {
      this.picker()?.refuse(this.t('relations.enterKey'));
      return;
    }
    const request = { type: this.form.controls.type.value, target };
    this.adding.set(true);
    try {
      const added = await this.api.addRelation(
        this.issueId(),
        request,
        this.addAttempt.keyFor(request),
      );
      this.addAttempt.done();
      this.announcement.set(
        this.t('relations.added', {
          relation: this.t(this.label[added.type]),
          key: added.issue.key,
        }),
      );
      await this.load();
      this.picker()?.clear();
    } catch (error) {
      this.picker()?.refuse(
        error instanceof HttpErrorResponse && error.status === 404
          ? this.t('relations.noIssue', { key: target.toUpperCase() })
          : errorMessage(this.t, error, this.t('relations.addFailed')),
      );
    } finally {
      this.adding.set(false);
    }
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
      this.focusToggle();
    }
  }
}
