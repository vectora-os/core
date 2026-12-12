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
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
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
import { type LinkKind, LinkPopover } from './link-popover';

/** "Mark as": Blocked by (M B), Blocking (M X), Related (M R), Duplicate of (M M), Duplicated by. */
export const RELATION_KINDS: readonly {
  type: IssueRelationType;
  letter?: string;
}[] = [
  { type: 'blocked_by', letter: 'B' },
  { type: 'blocks', letter: 'X' },
  { type: 'relates', letter: 'R' },
  { type: 'duplicates', letter: 'M' },
  { type: 'duplicated_by' },
];

/**
 * The "Relations" block of an issue (VX-125): blocks / blocked by, relates, duplicates /
 * duplicated by, grouped by type. Members add one from the link popover, by words of the other
 * issue's title or its key (`R` on the page, or `M` and a letter for its kind), and remove one at its
 * version.
 */
@Component({
  selector: 'vec-issue-relations',
  imports: [LinkPopover, RouterLink, TuiButton, TuiIcon],
  template: `
    <section class="block" aria-labelledby="relations-title">
      <div class="block-head">
        <h2 class="block-title" id="relations-title">
          {{ t('relations.title') }}
        </h2>
        @if (canEdit()) {
          <vec-link-popover
            shortcut="R"
            [busy]="adding()"
            [kinds]="kinds()"
            [label]="t('relations.add')"
            [placeholder]="t('links.findIssue', { key: projectKey() + '-12' })"
            [search]="search"
            [submitLabel]="t('hint.add')"
            [(kind)]="kind"
            (chosen)="add($event)"
          />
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
  private readonly popover = viewChild(LinkPopover);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly addAttempt = new IdempotentAttempt();
  private readonly removeAttempt = new IdempotentAttempt();

  /** The issue's id (stable across key changes) and key (for messages). */
  readonly issueId = input.required<string>();
  readonly issueKey = input.required<string>();
  readonly canEdit = input(false);

  protected readonly label = RELATION_LABEL;
  /** The kinds in "Mark as", in Linear's order, with the letter that follows M on the page. */
  protected readonly kinds = computed<LinkKind[]>(() =>
    RELATION_KINDS.map(({ type, letter }) => ({
      id: type,
      label: this.t(RELATION_LABEL[type]),
      letter,
    })),
  );
  protected readonly kind = signal<string>('relates');
  protected readonly statusIcon = STATUS_ICON;

  /** Read by the issue page too, which says "Blocked by" above the description. */
  readonly relations = signal<IssueRelation[]>([]);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly removing = signal<string | null>(null);
  protected readonly announcement = signal('');

  protected readonly groups = computed(() =>
    ISSUE_RELATION_TYPES.map((type) => ({
      type,
      relations: this.relations().filter((r) => r.type === type),
    })).filter((g) => g.relations.length > 0),
  );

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

  /** `R` on the page, or `M` and a letter with its kind: opens the popover at its field. */
  focusAdd(kind?: IssueRelationType): void {
    this.popover()?.openMenu(kind);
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
      this.popover()?.refuse(this.t('relations.enterKey'));
      return;
    }
    const type =
      ISSUE_RELATION_TYPES.find((t) => t === this.kind()) ?? 'relates';
    const request = { type, target };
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
      this.popover()?.done();
    } catch (error) {
      this.popover()?.refuse(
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
      this.host.nativeElement
        .querySelector<HTMLButtonElement>('.add-toggle')
        ?.focus();
    }
  }
}
