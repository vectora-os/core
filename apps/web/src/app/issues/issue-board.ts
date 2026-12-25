// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import {
  CdkDrag,
  type CdkDragDrop,
  CdkDropList,
  CdkDropListGroup,
} from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  PendingTasks,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiDropdown, TuiIcon, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit';
import {
  type Issue,
  type IssueStatus,
  type IssueStatusRef,
} from '@vectora-os/contracts';
import { errorCode, errorMessage } from '../auth/error-message';
import { newIdempotencyKey } from '../projects/projects.api';
import { PRIORITY_LABEL, STATUS_ICON } from './issue-display';
import { IssueInlineCreate } from './issue-inline-create';
import { PriorityIcon } from './priority-icon';
import { IssuesApi } from './issues.api';
import { StatusLabel } from './status-label';

/** Focus moves on the board: within a column, or to the column beside. */
type Direction = 'up' | 'down' | 'left' | 'right';

/**
 * The board of a project's issues (VX-126): a column per status of the project, in its order (VX-130). A member moves an issue by
 * dragging its card, with `Shift` + `←` / `→` on a focused card, or with the status picker on the
 * card (a single-pointer alternative to dragging, WCAG 2.5.7). Every move is a change at the
 * version on screen; if someone changed the issue meanwhile, the card shows its latest state and
 * nothing is overwritten. The "+" of a column opens a line for new issues in its status.
 */
@Component({
  selector: 'vec-issue-board',
  imports: [
    PriorityIcon,
    CdkDrag,
    CdkDropList,
    CdkDropListGroup,
    CdkScrollable,
    FormsModule,
    IssueInlineCreate,
    RouterLink,
    StatusLabel,
    TuiButton,
    TuiChevron,
    TuiDataListWrapper,
    TuiDropdown,
    TuiIcon,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <!-- cdkScrollable: dragging near the edge scrolls the board to the columns beyond it. -->
    <div class="board" cdkDropListGroup cdkScrollable>
      @for (column of columns(); track column.status.id) {
        <section
          class="column"
          [attr.aria-labelledby]="'column-' + column.status.id"
        >
          <div class="column-head">
            <h2 class="column-title" [id]="'column-' + column.status.id">
              <tui-icon
                class="status-icon"
                [class]="'status_' + column.status.color"
                [icon]="statusIcon[column.status.type]"
              />
              {{ column.status.name }}
              <span class="column-count">{{ column.issues.length }}</span>
            </h2>
            @if (canEdit() && projectKey()) {
              <button
                appearance="flat-grayscale"
                class="column-add"
                iconStart="@tui.plus"
                size="xs"
                tuiIconButton
                type="button"
                [attr.aria-expanded]="creatingIn() === column.status.id"
                [attr.aria-label]="
                  t('issues.newWithStatus', { status: column.status.name })
                "
                [attr.data-add]="column.status.id"
                [attr.title]="
                  t('issues.newWithStatus', { status: column.status.name })
                "
                (click)="toggleCreate(column.status.id)"
              ></button>
            }
          </div>
          <!-- Over the cards: the newest is first, so the new one appears right below. -->
          @if (creatingIn() === column.status.id && projectKey(); as key) {
            <vec-issue-inline-create
              class="column-create"
              [projectKey]="key"
              [status]="column.status"
              (closed)="closeCreate()"
              (created)="created.emit($event)"
            />
          }
          <ul
            class="cards"
            cdkDropList
            [attr.aria-label]="column.status.name"
            [cdkDropListData]="column.status"
            [cdkDropListSortingDisabled]="true"
            (cdkDropListDropped)="dropped($event)"
          >
            @for (issue of column.issues; track issue.id) {
              <li
                class="card"
                cdkDrag
                [attr.aria-busy]="saving().has(issue.id)"
                [attr.data-issue]="issue.key"
                [cdkDragData]="issue"
                [cdkDragDisabled]="!canEdit() || saving().has(issue.id)"
              >
                <div class="card-top">
                  <span class="key">{{ issue.key }}</span>
                  <span class="priority">
                    <vec-priority-icon
                      class="priority-icon"
                      [priority]="issue.priority"
                    />
                    {{ t(priorityLabel[issue.priority]) }}
                  </span>
                </div>
                <a
                  class="card-title"
                  [attr.aria-keyshortcuts]="
                    canEdit() ? 'Shift+ArrowLeft Shift+ArrowRight' : null
                  "
                  [routerLink]="['/issues', issue.key]"
                  (keydown)="onCardKeydown($event, issue)"
                  >{{ issue.title }}</a
                >
                <div class="card-bottom">
                  <span class="assignee">{{ assignee(issue) }}</span>
                  @if (canEdit()) {
                    <!-- Pressing here picks a status; it must not start a drag. -->
                    <tui-textfield
                      class="card-status"
                      tuiChevron
                      tuiTextfieldSize="s"
                      [content]="statusOption"
                      [stringify]="statusName"
                      [tuiTextfieldCleaner]="false"
                      (mousedown)="$event.stopPropagation()"
                      (touchstart)="$event.stopPropagation()"
                    >
                      <input
                        tuiSelect
                        [attr.aria-label]="
                          t('board.statusOf', { key: issue.key })
                        "
                        [disabled]="saving().has(issue.id)"
                        [ngModel]="shownStatus(issue)"
                        (ngModelChange)="move(issue, $event, false)"
                      />
                      <tui-data-list-wrapper
                        *tuiDropdown
                        [itemContent]="statusOption"
                        [items]="choices()"
                      />
                    </tui-textfield>
                  }
                </div>
              </li>
            } @empty {
              <li class="column-empty">{{ t('board.emptyColumn') }}</li>
            }
          </ul>
        </section>
      }
    </div>
    <p class="list-hint">
      <span
        ><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd
        >{{ t('hint.moveFocus') }}</span
      >
      @if (canEdit()) {
        <span
          ><kbd>Shift</kbd><kbd>←</kbd><kbd>→</kbd
          >{{ t('hint.moveIssue') }}</span
        >
      }
      <span><kbd>Enter</kbd>{{ t('hint.open') }}</span>
    </p>
    @if (message(); as text) {
      <p class="board-message" role="status">{{ text }}</p>
    }
    <ng-template #statusOption let-status>
      @if (status) {
        <vec-status-label [status]="status" />
      }
    </ng-template>
  `,
  styleUrls: [
    '../projects/projects.less',
    './issues.less',
    './issue-board.less',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueBoard {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(IssuesApi);
  private readonly pending = inject(PendingTasks);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly issues = input.required<readonly Issue[]>();
  /** The columns to show, in order: the status filter, or every status of the project. */
  readonly statuses = input.required<readonly IssueStatus[]>();
  /** What the status picker offers: every status of the project; the columns when not given. */
  readonly allStatuses = input<readonly IssueStatus[] | null>(null);
  /** People by id, for the assignee. */
  readonly emails = input<ReadonlyMap<string, string>>(new Map());
  readonly canEdit = input(false);
  /** An issue after a move, or its latest state after a conflict. */
  readonly changed = output<Issue>();
  /** The project new issues go into; without it the columns have no "+". */
  readonly projectKey = input<string | null>(null);
  readonly created = output<Issue>();

  /** The column whose line for new issues is open. */
  protected readonly creatingIn = signal<string | null>(null);

  protected readonly choices = computed(
    () => this.allStatuses() ?? this.statuses(),
  );
  protected readonly statusIcon = STATUS_ICON;
  protected readonly priorityLabel = PRIORITY_LABEL;

  /** Moves on their way to the server, shown at once (docs/ux.md §2). */
  private readonly moving = signal<ReadonlyMap<string, IssueStatusRef>>(
    new Map(),
  );
  protected readonly saving = computed(() => new Set(this.moving().keys()));
  protected readonly message = signal('');

  protected readonly columns = computed(() => {
    const moving = this.moving();
    return this.statuses().map((status) => ({
      status,
      issues: this.issues().filter(
        (i) => (moving.get(i.id) ?? i.status).id === status.id,
      ),
    }));
  });

  protected toggleCreate(statusId: string): void {
    if (this.creatingIn() === statusId) this.closeCreate();
    else this.creatingIn.set(statusId);
  }

  /** Focus goes back to the "+" the line was opened with. */
  protected closeCreate(): void {
    const id = this.creatingIn();
    this.creatingIn.set(null);
    this.host.nativeElement
      .querySelector<HTMLElement>(`[data-add="${id}"]`)
      ?.focus();
  }

  protected assignee(issue: Issue): string {
    if (issue.assigneeId === null) return this.t('issue.unassigned');
    return this.emails().get(issue.assigneeId) ?? this.t('issue.formerMember');
  }

  protected dropped(event: CdkDragDrop<IssueStatus, IssueStatus, Issue>): void {
    if (event.previousContainer === event.container) return;
    this.move(event.item.data, event.container.data);
  }

  protected readonly statusName = (s: IssueStatusRef) => s.name;

  /** The status a card shows, as one of the picker's items: where it is moving to, or where it is. */
  protected shownStatus(issue: Issue): IssueStatusRef {
    const id = (this.moving().get(issue.id) ?? issue.status).id;
    return this.choices().find((s) => s.id === id) ?? issue.status;
  }

  protected onCardKeydown(event: KeyboardEvent, issue: Issue): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const direction = (
      {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      } as const
    )[event.key];
    if (!direction) return;
    event.preventDefault();
    if (event.shiftKey) {
      if (direction === 'left' || direction === 'right') {
        this.moveBeside(issue, direction === 'left' ? -1 : 1);
      }
      return;
    }
    this.moveFocus(issue, direction);
  }

  /** Shift + ← / →: to the column beside, if there is one and the user may move issues. */
  private moveBeside(issue: Issue, step: -1 | 1): void {
    if (!this.canEdit() || this.saving().has(issue.id)) return;
    const shown = this.columns().map((c) => c.status);
    const current = (this.moving().get(issue.id) ?? issue.status).id;
    const at = shown.findIndex((s) => s.id === current);
    const to = at < 0 ? undefined : shown[at + step];
    if (to) this.move(issue, to);
  }

  private moveFocus(issue: Issue, direction: Direction): void {
    const columns = this.columns();
    const col = columns.findIndex((c) =>
      c.issues.some((i) => i.id === issue.id),
    );
    const row = columns[col]?.issues.findIndex((i) => i.id === issue.id) ?? -1;
    let target: Issue | undefined;
    if (direction === 'up') target = columns[col]?.issues[row - 1];
    if (direction === 'down') target = columns[col]?.issues[row + 1];
    if (direction === 'left' || direction === 'right') {
      const step = direction === 'left' ? -1 : 1;
      // The nearest column beside that has cards, at the same row or its last card.
      for (let c = col + step; c >= 0 && c < columns.length; c += step) {
        const cards = columns[c]?.issues ?? [];
        if (cards.length) {
          target = cards[Math.min(row, cards.length - 1)];
          break;
        }
      }
    }
    if (target) this.focusCard(target.key);
  }

  private focusCard(key: string): void {
    this.host.nativeElement
      .querySelector<HTMLElement>(
        `[data-issue="${CSS.escape(key)}"] .card-title`,
      )
      ?.focus();
  }

  /**
   * Moves an issue to another status: the card moves at once, the server gets the change at the
   * version on screen. Focus stays with the card when the keyboard moved it.
   */
  protected move(issue: Issue, status: IssueStatusRef, keepFocus = true): void {
    if (status.id === issue.status.id || this.saving().has(issue.id)) return;
    this.message.set('');
    this.moving.update((m) => new Map(m).set(issue.id, status));
    if (keepFocus) {
      afterNextRender(() => this.focusCard(issue.key), {
        injector: this.injector,
      });
    }
    this.pending.run(async () => {
      try {
        const updated = await this.api.update(
          issue.id,
          { statusId: status.id, expectedVersion: issue.version },
          newIdempotencyKey(),
        );
        this.changed.emit(updated);
        this.message.set(
          this.t('board.moved', {
            key: updated.key,
            status: updated.status.name,
          }),
        );
      } catch (error) {
        if (errorCode(error) === 'VERSION_CONFLICT') {
          await this.showLatest(issue);
        } else {
          this.message.set(
            error instanceof HttpErrorResponse && error.status === 404
              ? this.t('board.gone', { key: issue.key })
              : errorMessage(
                  this.t,
                  error,
                  this.t('board.moveFailed', { key: issue.key }),
                ),
          );
        }
      } finally {
        this.moving.update((m) => {
          const next = new Map(m);
          next.delete(issue.id);
          return next;
        });
      }
    });
  }

  /** Someone changed the issue meanwhile: show what is saved now, overwrite nothing. */
  private async showLatest(issue: Issue): Promise<void> {
    try {
      const latest = await this.api.get(issue.id);
      this.changed.emit(latest);
      this.message.set(this.t('board.conflict', { key: issue.key }));
    } catch (error) {
      this.message.set(
        errorMessage(
          this.t,
          error,
          this.t('board.reloadFailed', { key: issue.key }),
        ),
      );
    }
  }
}
