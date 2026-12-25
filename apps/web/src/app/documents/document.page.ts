// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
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
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiLink, TuiNotification } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type {
  Document,
  DocumentVersion,
  DocumentVersionSummary,
  ProjectPerson,
} from '@vectora-os/contracts';
import { isTypingTarget } from '@vectora-os/ui';
import { map } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { errorCode, errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';
import { subjectCommands } from '../command-palette/subject-commands';
import { I18n } from '../i18n/i18n';
import { VecMarkdown } from '../markdown/markdown';
import { IdempotentAttempt, ProjectsApi } from '../projects/projects.api';
import {
  DocumentConflictDialog,
  DocumentDeleteDialog,
} from './document-dialogs';
import { readDraft, writeDraft } from '../drafts';
import {
  type DocumentDraft,
  DocumentForm,
  asDocumentDraft,
} from './document-form';
import type { DocumentText } from './documents.api';
import { DocumentLinks } from './document-links';
import { DocumentsApi } from './documents.api';
import type { JustDeleted } from './documents.page';
import type { MayLeave } from './documents.routes';

type State = 'loading' | 'not-found' | 'error' | 'ready';

/**
 * `/documents/:documentRef` (VX-16): a document by key, any case, UUID or old key; `?version=2` shows
 * an earlier version. It is written where it is read (the create-and-edit plan, step 6): a click on
 * the title, `E` or `F2` makes it a field of the same size, a click on the text makes it the editor.
 * A new version is saved with Ctrl/Cmd+Enter, or on leaving the page; until then what is written is a
 * draft in this tab, brought back when the page opens again. A change carries the version it was
 * made at; if someone saved another meanwhile, a dialog offers to save on top of it, and closing the
 * dialog goes back to writing.
 */
@Component({
  selector: 'vec-document-page',
  imports: [
    DocumentConflictDialog,
    DocumentDeleteDialog,
    DocumentForm,
    DocumentLinks,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiLink,
    TuiNotification,
    VecMarkdown,
  ],
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
    '(click)': 'onTextClick($event)',
  },
  templateUrl: './document.page.html',
  styleUrls: [
    '../projects/projects.less',
    '../issues/issues.less',
    './document.page.less',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentPage implements MayLeave {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly ago = this.i18n.ago;
  private readonly api = inject(DocumentsApi);
  private readonly projects = inject(ProjectsApi);
  private readonly auth = inject(AuthService);
  private readonly pending = inject(PendingTasks);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly page = inject(DOCUMENT);
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly attempt = new IdempotentAttempt();
  // By its name in the template: the class itself would put the editor in this page's bundle.
  private readonly form = viewChild<DocumentForm>('form');
  private readonly view = inject(DOCUMENT).defaultView;

  private readonly links = viewChild(DocumentLinks);

  /** Bound from the route parameter (withComponentInputBinding). */
  readonly documentRef = input.required<string>();
  /** `?version=2`, when it is a number. */
  private readonly versionParam = toSignal(
    this.route.queryParamMap.pipe(
      map((params) => {
        const version = params.get('version') ?? '';
        return /^[1-9]\d{0,8}$/.test(version) ? Number(version) : null;
      }),
    ),
    { initialValue: null },
  );

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal('');
  protected readonly document = signal<Document | null>(null);
  /** The earlier version on screen, if one is. */
  protected readonly old = signal<DocumentVersion | null>(null);
  protected readonly shown = computed<DocumentText | null>(
    () => this.old() ?? this.document(),
  );
  protected readonly versions = signal<DocumentVersionSummary[]>([]);
  protected readonly nextVersion = signal<number | null>(null);
  private readonly people = signal<ProjectPerson[]>([]);
  private readonly emails = computed(
    () => new Map(this.people().map((p) => [p.userId, p.email])),
  );
  protected readonly editing = signal(false);
  /** What takes focus when writing starts. */
  protected readonly focusOn = signal<'title' | 'text'>('title');
  /** A draft from before, brought back into the form; saved at the version it was written on. */
  protected readonly restored = signal<DocumentDraft | null>(null);
  protected readonly base = computed(
    () => this.restored()?.version ?? this.document()?.version ?? 0,
  );
  protected readonly draftName = (d: Document) => `document.${d.id}`;
  protected readonly saving = signal(false);
  protected readonly deleting = signal(false);
  protected readonly conflict = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly announcement = signal('');
  /** What could not be saved, because someone saved another version. */
  private unsaved: DocumentText | null = null;
  /** Deleted: leaving asks nothing. */
  private done = false;

  /** Members and above change documents; a viewer reads (VX-ADR-31). The server checks it again. */
  protected readonly canEdit = computed(() => {
    const me = this.auth.user()?.id;
    const role = this.people().find((p) => p.userId === me)?.role;
    return role !== undefined && role !== 'viewer';
  });

  constructor() {
    effect(() => {
      const ref = this.documentRef();
      untracked(() => {
        // After the redirect from an old key or a UUID, the document is the same one.
        const current = this.document();
        if (current && (ref === current.key || ref === current.id)) return;
        this.load();
      });
    });
    effect(() => {
      const version = this.versionParam();
      const document = this.document();
      untracked(() => {
        if (!document || version === null || version === document.version) {
          const wasOld = this.old() !== null;
          this.old.set(null);
          // Back from an earlier version: what was being written goes on.
          if (document && wasOld) this.bringBackDraft(document);
        } else if (this.old()?.version !== version) {
          this.pending.run(() => this.loadVersion(document, version));
        }
      });
    });
    const { after, copyKey } = subjectCommands();
    inject(PageCommands).registerSubject(() => {
      const document = this.document();
      if (!document || this.state() !== 'ready') return null;
      const { key, title } = document;
      const copy = copyKey(key, (text) => this.announcement.set(text));
      if (!this.canEdit() || this.editing() || this.old()) {
        return { key, title, commands: [copy] };
      }
      return {
        key,
        title,
        commands: [
          {
            id: 'document:edit',
            label: this.t('issue.command.edit', { key }),
            icon: '@tui.pencil',
            shortcut: 'E',
            run: after(() => this.edit()),
          },
          {
            id: 'document:link',
            label: this.t('links.command.issue', { key }),
            icon: '@tui.link',
            shortcut: 'L',
            run: after(() => this.links()?.focusAdd()),
          },
          copy,
          {
            id: 'document:delete',
            label: this.t('document.command.delete', { key }),
            icon: '@tui.trash-2',
            run: after(() => this.deleting.set(true)),
          },
        ],
      };
    });
  }

  /** Leaving with something written saves it as a new version first; if that fails, the page stays. */
  mayLeave(): boolean | Promise<boolean> {
    const form = this.form();
    if (this.done || !form?.dirty()) return true;
    if (!form.valid()) return false;
    const done = this.pending.add();
    return this.runSave(form.value()).finally(done);
  }

  protected person(userId: string | null): string {
    if (userId === null) return this.t('issue.someone');
    return this.emails().get(userId) ?? this.t('issue.formerMember');
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const ref = this.documentRef();
    this.state.set('loading');
    this.editing.set(false);
    this.old.set(null);
    this.actionError.set(null);
    try {
      const document = await this.api.get(ref);
      const [people, versions] = await Promise.all([
        this.projects.people(document.projectId),
        this.api.versions(document.id),
      ]);
      if (ref !== this.documentRef()) return;
      this.people.set(people);
      this.versions.set(versions.versions);
      this.nextVersion.set(versions.nextBefore);
      this.show(document);
      this.bringBackDraft(document);
      this.state.set('ready');
      // An old key, a UUID or another case: the address shows the current key (VX-ADR-34).
      if (ref !== document.key) {
        void this.router
          .navigate(['/documents', document.key], {
            replaceUrl: true,
            queryParamsHandling: 'preserve',
          })
          .catch(() => undefined);
      }
    } catch (error) {
      if (ref !== this.documentRef()) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.title.setTitle(
          this.t('page.title', { page: this.t('document.notFound') }),
        );
        this.state.set('not-found');
        return;
      }
      this.loadError.set(
        errorMessage(this.t, error, this.t('document.loadFailed')),
      );
      this.state.set('error');
    }
  }

  private async loadVersion(
    document: Document,
    version: number,
  ): Promise<void> {
    this.actionError.set(null);
    try {
      const found = await this.api.version(document.id, version);
      if (
        this.versionParam() === version &&
        this.document()?.id === document.id
      ) {
        // The form gives way to the version; what is written stays a draft.
        this.editing.set(false);
        this.restored.set(null);
        this.old.set(found);
      }
    } catch (error) {
      this.old.set(null);
      this.actionError.set(
        errorMessage(this.t, error, this.t('document.loadFailed')),
      );
    }
  }

  protected moreVersions(): void {
    const document = this.document();
    const before = this.nextVersion();
    if (!document || before === null) return;
    this.pending.run(async () => {
      try {
        const page = await this.api.versions(document.id, before);
        if (this.document()?.id !== document.id) return;
        this.versions.update((all) => [...all, ...page.versions]);
        this.nextVersion.set(page.nextBefore);
      } catch (error) {
        this.actionError.set(
          errorMessage(this.t, error, this.t('document.loadFailed')),
        );
      }
    });
  }

  private show(document: Document): void {
    this.document.set(document);
    this.title.setTitle(
      this.t('page.title', { page: `${document.key} ${document.title}` }),
    );
  }

  /** The versions again, after one was added. */
  private async refreshVersions(document: Document): Promise<void> {
    const page = await this.api.versions(document.id);
    this.versions.set(page.versions);
    this.nextVersion.set(page.nextBefore);
  }

  /** What was written here before a reload or on another visit, at the version it was written on. */
  private bringBackDraft(document: Document): void {
    const draft = asDocumentDraft(
      readDraft(this.view, this.draftName(document)),
    );
    const same =
      draft?.title === document.title && draft.body === document.body;
    if (!draft || same || !this.canEdit()) {
      if (draft) writeDraft(this.view, this.draftName(document), null);
      return;
    }
    this.restored.set(draft);
    this.focusOn.set('text');
    this.editing.set(true);
  }

  protected discardDraft(): void {
    this.form()?.forget();
    this.stopEditing();
  }

  protected edit(field: 'title' | 'text' = 'title'): void {
    if (!this.document() || !this.canEdit() || this.old()) return;
    if (this.editing()) return;
    this.actionError.set(null);
    this.focusOn.set(field);
    this.editing.set(true);
  }

  /** A click on the title or the text writes there; on a link, a box or to select text, it does not. */
  protected onClick(event: Event, field: 'title' | 'text'): void {
    const target = event.target as Element;
    if (
      (field === 'text' && target.closest('a, button, input')) ||
      this.page.getSelection()?.toString()
    ) {
      return;
    }
    this.edit(field);
  }

  /** The text is read as Markdown, not a control: a click on it is caught here. */
  protected onTextClick(event: Event): void {
    if ((event.target as Element).closest('[data-edit="text"]')) {
      this.onClick(event, 'text');
    }
  }

  protected stopEditing(): void {
    this.restored.set(null);
    this.editing.set(false);
    this.focusAfterRender('[data-edit="title"]');
  }

  protected save(text: DocumentText): void {
    this.pending.run(() => this.runSave(text));
  }

  /** `true` once it is saved, or when nothing changed. */
  private async runSave(text: DocumentText): Promise<boolean> {
    const document = this.document();
    if (!document || this.saving()) return false;
    if (
      !this.restored() &&
      text.title === document.title &&
      text.body === document.body
    ) {
      this.form()?.forget();
      this.stopEditing();
      return true;
    }
    const request = { ...text, expectedVersion: this.base() };
    this.saving.set(true);
    this.actionError.set(null);
    try {
      const saved = await this.api.update(
        document.id,
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      this.unsaved = null;
      this.form()?.forget();
      this.show(saved);
      this.announcement.set(
        this.t('document.saved', { key: saved.key, version: saved.version }),
      );
      this.stopEditing();
      // It is saved whether or not the list of versions loads.
      await this.refreshVersions(saved).catch(() => undefined);
      return true;
    } catch (error) {
      if (errorCode(error) === 'VERSION_CONFLICT') {
        this.unsaved = text;
        this.conflict.set(true);
      } else {
        this.actionError.set(
          errorMessage(this.t, error, this.t('document.saveFailed')),
        );
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  /** "Save mine as the next version": theirs stays in the history. */
  protected saveOnTop(): void {
    const text = this.unsaved;
    this.conflict.set(false);
    if (!text) return;
    this.pending.run(async () => {
      if (!(await this.reload())) return;
      // On top of the latest: the draft's own version is behind it now.
      this.restored.set(null);
      await this.runSave(text);
    });
  }

  /** "Drop mine and show theirs". */
  protected showTheirs(): void {
    this.unsaved = null;
    this.conflict.set(false);
    this.pending.run(async () => {
      if (!(await this.reload())) return;
      this.form()?.forget();
      this.stopEditing();
    });
  }

  private async reload(): Promise<boolean> {
    const id = this.document()?.id;
    if (!id) return false;
    try {
      const latest = await this.api.get(id);
      this.show(latest);
      await this.refreshVersions(latest);
      return true;
    } catch (error) {
      this.actionError.set(
        errorMessage(this.t, error, this.t('document.loadFailed')),
      );
      return false;
    }
  }

  protected restore(version: number): void {
    this.pending.run(async () => {
      const document = this.document();
      if (!document || this.saving()) return;
      const request = { version, expectedVersion: document.version };
      this.saving.set(true);
      this.actionError.set(null);
      try {
        const restored = await this.api.restore(
          document.id,
          request,
          this.attempt.keyFor(request),
        );
        this.attempt.done();
        this.show(restored);
        this.announcement.set(this.t('document.restored', { version }));
        await this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { version: null },
          queryParamsHandling: 'merge',
        });
        await this.refreshVersions(restored);
        this.focusAfterRender('[data-edit="title"]');
      } catch (error) {
        this.actionError.set(
          errorMessage(this.t, error, this.t('document.restoreFailed')),
        );
      } finally {
        this.saving.set(false);
      }
    });
  }

  protected remove(): void {
    this.pending.run(async () => {
      const document = this.document();
      if (!document || this.saving()) return;
      const { id, key, version } = document;
      this.saving.set(true);
      this.actionError.set(null);
      try {
        await this.api.delete(
          id,
          version,
          this.attempt.keyFor({ delete: id, version }),
        );
        this.attempt.done();
        this.done = true;
        const deleted: JustDeleted = { id, key, version };
        await this.router.navigate(['/documents'], { state: { deleted } });
      } catch (error) {
        this.actionError.set(
          errorMessage(this.t, error, this.t('document.deleteFailed')),
        );
      } finally {
        this.saving.set(false);
        this.deleting.set(false);
      }
    });
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(
      () => this.host.querySelector<HTMLElement>(selector)?.focus(),
      { injector: this.injector },
    );
  }

  /** `E` or `F2` writes the title, `L` goes to linking an issue (docs/ux.md §1). */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      this.state() !== 'ready' ||
      this.editing() ||
      this.page.querySelector('tui-dialog')
    ) {
      return;
    }
    const action = {
      KeyE: () => this.edit(),
      F2: () => this.edit(),
      KeyL: () => this.links()?.focusAdd(),
    }[event.code];
    if (!action) return;
    event.preventDefault();
    action();
  }
}
