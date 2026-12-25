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
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiLink, TuiNotification } from '@taiga-ui/core';
import { errorMessage } from '../auth/error-message';
import { Workspace } from '../departments/workspace';
import { readDraft, writeDraft } from '../drafts';
import { I18n } from '../i18n/i18n';
import { type PickerOption, VecPicker } from '../picker/picker';
import { IdempotentAttempt } from '../projects/projects.api';
import { DocumentForm, asDocumentDraft } from './document-form';
import { DocumentsApi, type DocumentText } from './documents.api';
import type { MayLeave } from './documents.routes';

const DRAFT = 'document.new';
const PROJECT_DRAFT = 'document.new.project';

/**
 * `/documents/new` (VX-16): an empty document page, written where it will be read (the
 * create-and-edit plan, step 6). The project is a chip over the title, from `?project=`, the only one
 * the user may write in, or the draft. Ctrl/Cmd+Enter creates it. What is written stays a draft in
 * this tab: leaving the page, Escape or a reload loses nothing, and the page says when it brings a
 * draft back.
 */
@Component({
  selector: 'vec-document-new-page',
  imports: [
    DocumentForm,
    RouterLink,
    TuiButton,
    TuiLink,
    TuiNotification,
    VecPicker,
  ],
  template: `
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">{{ t('nav.documents') }}</p>
        <h1 class="visually-hidden">{{ t('documents.new') }}</h1>
      </div>
    </header>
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
    <article class="sheet">
      <!-- Discarding a draft starts the form again, empty. -->
      @for (round of [round()]; track round) {
        <vec-document-form
          escapeKeeps
          [draft]="{ name: draftName, version: 0 }"
          [saving]="saving()"
          [start]="start"
          [submitLabel]="t('document.create')"
          (cancelled)="leave()"
          (submitted)="submit($event)"
        >
          <p class="key-line">
            <vec-picker
              chip
              describedBy="document-project-error"
              [emptyText]="t('common.nothingFound')"
              [label]="t('issue.project')"
              [options]="projectOptions()"
              [placeholder]="t('picker.project')"
              [value]="project() ?? ''"
              (picked)="pick($event)"
            />
            @if (restored()) {
              <span class="draft" role="status">
                {{ t('issue.draftKept') }}
                <button
                  appearance="flat"
                  size="xs"
                  tuiButton
                  type="button"
                  (click)="discardDraft()"
                >
                  {{ t('issue.draftDiscard') }}
                </button>
              </span>
            }
          </p>
          @if (projectMissing()) {
            <p class="too-long" id="document-project-error" role="alert">
              {{ t('document.projectRequired') }}
            </p>
          }
        </vec-document-form>
      }
      @if (keys().length === 0) {
        <p class="text">
          {{ t('documents.needsProject') }}
          <a routerLink="/projects" tuiLink>{{ t('page.goToProjects') }}</a>
        </p>
      }
    </article>
  `,
  styleUrls: ['../projects/projects.less', './document.page.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentNewPage implements MayLeave {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(DocumentsApi);
  private readonly workspace = inject(Workspace);
  private readonly pending = inject(PendingTasks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly attempt = new IdempotentAttempt();
  private readonly form = viewChild(DocumentForm);
  private readonly picker = viewChild(VecPicker);

  protected readonly draftName = DRAFT;
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly project = signal<string | null>(null);
  protected readonly projectMissing = signal(false);
  /** Each discarded draft starts the form again. */
  protected readonly round = signal(0);
  protected start: DocumentText = { title: '', body: '' };
  /** The page opened with a draft: it says so and offers to discard it. */
  protected readonly restored = signal(false);

  /** Where the user may write; the server checks it again. */
  private readonly writable = computed(() =>
    this.workspace
      .projects()
      .filter((p) => p.role !== null && p.role !== 'viewer'),
  );
  protected readonly keys = computed(() => this.writable().map((p) => p.key));
  protected readonly projectOptions = computed<PickerOption[]>(() =>
    this.writable().map((p) => ({ id: p.key, label: `${p.key} · ${p.name}` })),
  );

  constructor() {
    const draft = asDocumentDraft(readDraft(this.view, DRAFT));
    if (draft) {
      this.start = { title: draft.title, body: draft.body };
      this.restored.set(true);
    }
    const kept = readDraft(this.view, PROJECT_DRAFT);
    const wanted =
      this.route.snapshot.queryParamMap.get('project') ??
      (typeof kept === 'string' ? kept : null);
    effect(() => {
      const keys = this.keys();
      untracked(() => {
        if (this.project()) return;
        const only = keys.length === 1 ? keys[0] : null;
        const start = keys.find((key) => key === wanted) ?? only;
        if (start) this.project.set(start);
      });
    });
    // The project goes with the draft, however it was chosen.
    effect(() => {
      const project = this.project();
      if (project) writeDraft(this.view, PROJECT_DRAFT, project);
    });
  }

  /** Nothing is lost by leaving: what is written stays a draft. */
  mayLeave(): boolean {
    return true;
  }

  protected pick(key: string): void {
    this.project.set(key);
    this.projectMissing.set(false);
  }

  protected discardDraft(): void {
    this.form()?.forget();
    writeDraft(this.view, PROJECT_DRAFT, null);
    this.start = { title: '', body: '' };
    this.restored.set(false);
    this.round.update((n) => n + 1);
  }

  protected leave(): void {
    void this.router.navigate(['/documents']).catch(() => undefined);
  }

  protected submit(text: DocumentText): void {
    const project = this.project();
    if (!project) {
      this.projectMissing.set(true);
      this.picker()?.openMenu();
      return;
    }
    this.pending.run(() => this.create(project, text));
  }

  private async create(project: string, text: DocumentText): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const document = await this.api.create(
        project,
        text,
        this.attempt.keyFor({ project, ...text }),
      );
      this.attempt.done();
      this.form()?.forget();
      writeDraft(this.view, PROJECT_DRAFT, null);
      await this.router.navigate(['/documents', document.key], {
        replaceUrl: true,
      });
    } catch (error) {
      this.error.set(
        errorMessage(this.t, error, this.t('document.createFailed')),
      );
    } finally {
      this.saving.set(false);
    }
  }
}
