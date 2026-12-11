// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import {
  type DocumentSummary,
  PROJECT_KEY_PATTERN,
} from '@vectora-os/contracts';
import {
  VecList,
  VecListPrimary,
  VecListRow,
  isTypingTarget,
} from '@vectora-os/ui';
import { errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';
import { Workspace } from '../departments/workspace';
import { I18n } from '../i18n/i18n';
import { FilterMenu } from '../issues/filter-menu';
import { IdempotentAttempt } from '../projects/projects.api';
import { type DocumentFilters, DocumentsApi } from './documents.api';

/** A document just deleted on its page, offered back here. */
export interface JustDeleted {
  readonly id: string;
  readonly key: string;
  readonly version: number;
}

/** The navigation state `/documents/:ref` leaves after a deletion, or `null` for anything else. */
function deletedDocument(state: unknown): JustDeleted | null {
  const s = (state as { deleted?: Partial<JustDeleted> } | null | undefined)
    ?.deleted;
  return typeof s?.id === 'string' &&
    typeof s.key === 'string' &&
    typeof s.version === 'number'
    ? { id: s.id, key: s.key, version: s.version }
    : null;
}

/**
 * `/documents` (VX-16): the documents of every project the user has a role in, newest first, with a
 * filter by project in the address; `?deleted=true` shows the deleted ones, to bring back.
 */
@Component({
  selector: 'vec-documents-page',
  imports: [
    FilterMenu,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiIcon,
    TuiNotification,
    VecList,
    VecListPrimary,
    VecListRow,
  ],
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  templateUrl: './documents.page.html',
  styleUrls: [
    '../projects/projects.less',
    '../issues/issues.less',
    './documents.page.less',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentsPage {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly ago = this.i18n.ago;
  private readonly api = inject(DocumentsApi);
  private readonly workspace = inject(Workspace);
  private readonly pending = inject(PendingTasks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  private readonly attempt = new IdempotentAttempt();

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly filters = computed<DocumentFilters>(() => ({
    project: [
      ...new Set(
        (this.params().get('project') ?? '')
          .split(',')
          .filter((key) => PROJECT_KEY_PATTERN.test(key)),
      ),
    ],
    deleted: this.params().get('deleted') === 'true',
  }));
  protected readonly projectOptions = computed(() =>
    this.workspace
      .projects()
      .map((p) => ({ id: p.key, label: `${p.key} · ${p.name}` })),
  );
  /** Where the user may write; the server checks it again. */
  protected readonly writable = computed(() =>
    this.workspace
      .projects()
      .filter((p) => p.role !== null && p.role !== 'viewer'),
  );
  /** A new document starts in the only project on screen. */
  protected readonly newParams = computed(() => {
    const [project, more] = this.filters().project;
    return project && !more ? { project } : {};
  });

  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly loadError = signal('');
  protected readonly documents = signal<DocumentSummary[]>([]);
  protected readonly nextBefore = signal<string | null>(null);
  private readonly emails = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly loadingMore = signal(false);
  protected readonly moreError = signal<string | null>(null);
  protected readonly justDeleted = signal(
    deletedDocument(inject(Router).currentNavigation()?.extras.state),
  );
  /** The id of the document being brought back. */
  protected readonly returning = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly announcement = signal('');
  protected readonly skeletonRows = [1, 2, 3, 4, 5];
  private sequence = 0;

  constructor() {
    effect(() => {
      this.filters();
      untracked(() => {
        this.actionError.set(null);
        this.state.set('loading');
        this.load();
      });
    });
    inject(PageCommands).register(
      computed(() =>
        this.writable().length === 0
          ? []
          : [
              {
                id: 'document:new',
                label: this.t('documents.new'),
                icon: '@tui.plus',
                shortcut: 'C',
                run: () => this.create(),
              },
            ],
      ),
    );
  }

  protected person(userId: string | null): string {
    if (userId === null) return this.t('issue.someone');
    return this.emails().get(userId) ?? this.t('issue.formerMember');
  }

  protected navigate(queryParams: Record<string, string | null>): void {
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams,
        queryParamsHandling: 'merge',
      })
      .catch(() => undefined);
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const seq = ++this.sequence;
    this.moreError.set(null);
    try {
      const page = await this.api.listAll(this.filters());
      if (seq !== this.sequence) return;
      this.documents.set(page.documents);
      this.nextBefore.set(page.nextBefore);
      this.emails.set(new Map(page.people.map((p) => [p.userId, p.email])));
      this.state.set('ready');
    } catch (error) {
      if (seq !== this.sequence) return;
      this.loadError.set(
        errorMessage(this.t, error, this.t('documents.loadFailed')),
      );
      this.state.set('error');
    }
  }

  protected loadMore(): void {
    this.pending.run(() => this.runLoadMore());
  }

  private async runLoadMore(): Promise<void> {
    const before = this.nextBefore();
    if (before === null || this.loadingMore()) return;
    const seq = this.sequence;
    this.loadingMore.set(true);
    this.moreError.set(null);
    try {
      const page = await this.api.listAll(this.filters(), before);
      if (seq !== this.sequence) return;
      this.documents.update((all) => [...all, ...page.documents]);
      this.nextBefore.set(page.nextBefore);
    } catch (error) {
      if (seq !== this.sequence) return;
      this.moreError.set(
        errorMessage(this.t, error, this.t('documents.loadFailed')),
      );
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected bringBack(d: JustDeleted): void {
    this.pending.run(() => this.runBringBack(d));
  }

  private async runBringBack(d: JustDeleted): Promise<void> {
    if (this.returning()) return;
    this.returning.set(d.id);
    this.actionError.set(null);
    const request = { expectedVersion: d.version };
    try {
      await this.api.undelete(
        d.id,
        request,
        this.attempt.keyFor({ id: d.id, ...request }),
      );
      this.attempt.done();
      if (this.justDeleted()?.id === d.id) this.justDeleted.set(null);
      this.announcement.set(this.t('documents.broughtBack', { key: d.key }));
      await this.runLoad();
    } catch (error) {
      this.actionError.set(
        errorMessage(this.t, error, this.t('documents.bringBackFailed')),
      );
    } finally {
      this.returning.set(null);
    }
  }

  private create(): void {
    void this.router
      .navigate(['/documents/new'], { queryParams: this.newParams() })
      .catch(() => undefined);
  }

  /** `C` writes a new document (docs/ux.md §1). */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (
      event.code !== 'KeyC' ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      this.writable().length === 0 ||
      this.document.querySelector('tui-dialog, tui-dropdown')
    ) {
      return;
    }
    event.preventDefault();
    this.create();
  }
}
