// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PendingTasks,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  TuiDropdown,
  TuiError,
  TuiLabel,
  TuiLink,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit';
import { errorMessage } from '../auth/error-message';
import { Workspace } from '../departments/workspace';
import { I18n } from '../i18n/i18n';
import { IdempotentAttempt } from '../projects/projects.api';
import { DocumentForm } from './document-form';
import { DocumentsApi, type DocumentText } from './documents.api';
import type { MayLeave } from './documents.routes';
import { OptionList } from '../issues/option-list';

/** `/documents/new` (VX-16): a new document, in the project of `?project=` or the one chosen here. */
@Component({
  selector: 'vec-document-new-page',
  imports: [
    OptionList,
    DocumentForm,
    ReactiveFormsModule,
    RouterLink,
    TuiChevron,
    TuiDataListWrapper,
    TuiDropdown,
    TuiError,
    TuiLabel,
    TuiLink,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">{{ t('nav.documents') }}</p>
        <h1 class="title">{{ t('documents.new') }}</h1>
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
    <div class="panel panel_padded">
      <vec-document-form
        [saving]="saving()"
        [submitLabel]="t('document.create')"
        (cancelled)="leave()"
        (submitted)="submit($event)"
      >
        <label class="field" tuiLabel>
          {{ t('issue.project') }}
          <tui-textfield
            tuiChevron
            [stringify]="label"
            [tuiTextfieldCleaner]="false"
          >
            <input
              aria-describedby="document-project-error"
              tuiSelect
              [formControl]="project"
            />
            <vec-option-list *tuiDropdown [items]="keys()" [label]="label" />
          </tui-textfield>
        </label>
        <tui-error id="document-project-error" [formControl]="project" />
      </vec-document-form>
      @if (keys().length === 0) {
        <p class="text">
          {{ t('documents.needsProject') }}
          <a routerLink="/projects" tuiLink>{{ t('page.goToProjects') }}</a>
        </p>
      }
    </div>
  `,
  styleUrl: '../projects/projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentNewPage implements MayLeave {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(DocumentsApi);
  private readonly workspace = inject(Workspace);
  private readonly pending = inject(PendingTasks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly attempt = new IdempotentAttempt();
  private readonly form = viewChild(DocumentForm);

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly project = new FormControl<string | null>(
    null,
    Validators.required,
  );
  /** Where the user may write; the server checks it again. */
  private readonly writable = computed(() =>
    this.workspace
      .projects()
      .filter((p) => p.role !== null && p.role !== 'viewer'),
  );
  protected readonly keys = computed(() => this.writable().map((p) => p.key));
  protected readonly label = (key: string): string => {
    const project = this.writable().find((p) => p.key === key);
    return project ? `${project.key} · ${project.name}` : key;
  };
  /** Saved, or given up with a yes: nothing left to ask about. */
  private done = false;

  constructor() {
    const wanted = this.route.snapshot.queryParamMap.get('project');
    effect(() => {
      const keys = this.keys();
      untracked(() => {
        if (this.project.value) return;
        const only = keys.length === 1 ? keys[0] : null;
        const start = keys.find((key) => key === wanted) ?? only;
        if (start) this.project.setValue(start);
      });
    });
  }

  mayLeave(): boolean {
    return this.done || (this.form()?.mayLeave() ?? true);
  }

  protected leave(): void {
    this.done = true;
    void this.router.navigate(['/documents']).catch(() => undefined);
  }

  protected submit(text: DocumentText): void {
    const project = this.project.value;
    if (!project) {
      this.project.markAsTouched();
      this.project.updateValueAndValidity();
      this.host.querySelector<HTMLInputElement>('input[tuiSelect]')?.focus();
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
      this.done = true;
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
