// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  PendingTasks,
  ElementRef,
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
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import {
  TuiButton,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiLink,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  type ProjectPerson,
  type Project,
  type UpdateProjectRequest,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { errorCode, errorMessage } from '../auth/error-message';
import { revealErrors } from '../auth/form-a11y';
import { IssueStatusEditor } from '../issues/issue-status-editor';
import { PageCommands } from '../command-palette/page-commands';
import { Workspace } from '../departments/workspace';
import { MoveProjectDialog } from './move-project-dialog';
import { ROLE_LABEL } from './role-label';
import { IdempotentAttempt, ProjectsApi } from './projects.api';
import { projectValidationErrors } from './validation-errors';

type State = 'loading' | 'not-found' | 'error' | 'ready';

/**
 * `/projects/:projectId` (its key, such as `VX`, or its UUID): a project, its members (read-only),
 * its issue statuses and, for owners, its settings (VX-93); maintainers and owners edit the
 * statuses (VX-131).
 */
@Component({
  selector: 'vec-project-page',
  imports: [
    IssueStatusEditor,
    MoveProjectDialog,
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiLink,
    TuiNotification,
    TuiTextarea,
    TuiTextfield,
  ],
  providers: [projectValidationErrors],
  template: `
    @switch (state()) {
      @case ('loading') {
        <div class="panel panel_padded" role="status">
          <span class="visually-hidden">{{ t('project.loading') }}</span>
          <span class="skeleton skeleton_title" aria-hidden="true"></span>
          <span class="skeleton skeleton_text" aria-hidden="true"></span>
        </div>
      }
      @case ('not-found') {
        <h1 class="title">{{ t('issues.projectNotFound') }}</h1>
        <p class="text">
          {{ t('issues.projectNotFoundText') }}
          <a routerLink="/projects" tuiLink>{{ t('issues.backToProjects') }}</a>
        </p>
      }
      @case ('error') {
        <h1 class="title">{{ t('project.page') }}</h1>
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
          size="m"
          tuiButton
          type="button"
          (click)="load()"
        >
          {{ t('common.tryAgain') }}
        </button>
      }
      @default {
        @if (project(); as p) {
          <header class="page-header">
            <div class="page-heading">
              <!-- The key over the name: issues are numbered with it (VX-12). -->
              <p class="eyebrow eyebrow_key">
                <span class="visually-hidden">{{
                  t('project.key')
                }}</span>&ngsp;{{ p.key }}
              </p>
              <h1 class="title">{{ p.name }}</h1>
              @if (!editing()) {
                @if (p.description) {
                  <p class="lead description">{{ p.description }}</p>
                } @else {
                  <p class="lead">{{ t('issue.noDescription') }}</p>
                }
              }
            </div>
            <div class="header-actions">
              <a
                appearance="secondary"
                iconStart="@tui.list-todo"
                size="s"
                tuiButton
                [routerLink]="['/projects', p.key, 'issues']"
                >{{ t('issues.title') }}</a
              >
              <a
                appearance="secondary"
                iconStart="@tui.file-text"
                routerLink="/documents"
                size="s"
                tuiButton
                [queryParams]="{ project: p.key }"
                >{{ t('nav.documents') }}</a
              >
              @if (canEdit() && !editing()) {
                <button
                  appearance="secondary"
                  iconStart="@tui.pencil"
                  size="s"
                  tuiButton
                  type="button"
                  (click)="edit()"
                >
                  {{ t('common.edit') }}
                </button>
              }
            </div>
          </header>
          @if (saved()) {
            <div
              appearance="positive"
              class="alert"
              role="status"
              size="m"
              tuiNotification
            >
              {{ t('project.saved') }}
            </div>
          }
          <div class="project-layout">
            <div class="project-main">
              @if (editing()) {
                <section
                  class="panel panel_padded"
                  aria-labelledby="edit-title"
                >
                  <h2 class="section-title" id="edit-title">
                    {{ t('project.edit') }}
                  </h2>
                  @if (conflict()) {
                    <div
                      appearance="warning"
                      class="alert"
                      role="alert"
                      size="m"
                      tuiNotification
                    >
                      {{ t('project.conflict') }}
                      <button
                        appearance="secondary"
                        size="s"
                        tuiButton
                        type="button"
                        (click)="reload()"
                      >
                        {{ t('project.reload') }}
                      </button>
                    </div>
                  }
                  @if (saveError(); as message) {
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
                  <form
                    class="form"
                    novalidate
                    [formGroup]="form"
                    (ngSubmit)="save()"
                  >
                    <label class="field" tuiLabel>
                      {{ t('projects.name') }}
                      <tui-textfield>
                        <input
                          aria-describedby="project-name-error"
                          autocomplete="off"
                          formControlName="name"
                          tuiInput
                        />
                      </tui-textfield>
                    </label>
                    <tui-error formControlName="name" id="project-name-error" />
                    <label class="field" tuiLabel>
                      {{ t('projects.description') }}
                      <tui-textfield>
                        <textarea
                          aria-describedby="project-description-error"
                          formControlName="description"
                          tuiTextarea
                        ></textarea>
                      </tui-textfield>
                    </label>
                    <tui-error
                      formControlName="description"
                      id="project-description-error"
                    />
                    <div class="actions">
                      <button
                        size="m"
                        tuiButton
                        type="submit"
                        [disabled]="conflict()"
                        [loading]="saving()"
                      >
                        {{ t('common.save') }}
                      </button>
                      <button
                        appearance="secondary"
                        size="m"
                        tuiButton
                        type="button"
                        (click)="cancel()"
                      >
                        {{ t('common.cancel') }}
                      </button>
                    </div>
                  </form>
                </section>
              } @else {
                <section
                  class="panel panel_padded"
                  aria-labelledby="overview-title"
                >
                  <h2 class="section-title" id="overview-title">
                    {{ t('project.overview') }}
                  </h2>
                  <dl class="facts">
                    <div class="fact">
                      <dt>{{ t('projects.key') }}</dt>
                      <dd>
                        <span class="key">{{ p.key }}</span>
                      </dd>
                    </div>
                    <div class="fact">
                      <dt>{{ t('project.issueKeys') }}</dt>
                      <dd>
                        <span class="key">{{ p.key }}-1, {{ p.key }}-2, …</span>
                      </dd>
                    </div>
                    <div class="fact">
                      <dt>{{ t('project.department') }}</dt>
                      <dd class="fact-value">
                        @if (p.department; as d) {
                          <a tuiLink [routerLink]="['/departments', d.key]"
                            >{{ d.key }} {{ d.name }}</a
                          >
                        } @else {
                          {{ t('tree.none') }}
                        }
                        @if (canEdit()) {
                          <button
                            appearance="secondary"
                            size="xs"
                            tuiButton
                            type="button"
                            [attr.aria-label]="
                              t('move.command', { key: p.key })
                            "
                            (click)="moving.set(true)"
                          >
                            {{ t('project.change') }}
                          </button>
                        }
                      </dd>
                    </div>
                    <div class="fact">
                      <dt>{{ t('project.updatedAt') }}</dt>
                      <dd>
                        <time [attr.datetime]="p.updatedAt">{{
                          updated(p.updatedAt)
                        }}</time>
                      </dd>
                    </div>
                  </dl>
                </section>
              }
              <vec-issue-status-editor
                [canManage]="canManageStatuses()"
                [projectId]="p.key"
              />
            </div>
            <section
              class="panel members-panel"
              aria-labelledby="members-title"
            >
              <div class="panel-header">
                <h2 class="section-title" id="members-title">
                  {{ t('project.members') }}
                </h2>
                <span class="count" aria-hidden="true">{{
                  members().length
                }}</span>
              </div>
              <ul class="members">
                @for (m of members(); track m.userId) {
                  <li class="member">
                    <span class="avatar" aria-hidden="true">{{
                      m.email.charAt(0).toUpperCase()
                    }}</span>
                    <span class="member-email"
                      >{{ m.email }}
                      @if (m.inherited) {
                        <span class="member-source">{{
                          t('project.viaDepartment')
                        }}</span>
                      }
                    </span>
                    <span class="role">{{ t(roleLabel[m.role]) }}</span>
                  </li>
                }
              </ul>
            </section>
          </div>
          <vec-move-project-dialog
            [open]="moving()"
            [project]="p"
            (moved)="onMoved($event)"
            (openChange)="moving.set($event)"
          />
        }
      }
    }
  `,
  styleUrl: './projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectPage {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly api = inject(ProjectsApi);
  /** Loads count as pending work, so the app (and its tests) are stable only once data is in. */
  private readonly pending = inject(PendingTasks);
  private readonly auth = inject(AuthService);
  private readonly title = inject(Title);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly attempt = new IdempotentAttempt();

  private readonly router = inject(Router);
  private readonly workspace = inject(Workspace);

  /** Bound from the route parameter (withComponentInputBinding): the key, or a UUID from old links. */
  readonly projectId = input.required<string>();

  protected readonly roleLabel = ROLE_LABEL;
  protected readonly updated = (iso: string) => this.i18n.ago(iso);
  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal('');
  protected readonly project = signal<Project | null>(null);
  protected readonly members = signal<ProjectPerson[]>([]);
  protected readonly editing = signal(false);
  /** The "move to a department" dialog (VX-133). */
  protected readonly moving = signal(false);
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly conflict = signal(false);
  protected readonly saveError = signal<string | null>(null);

  /** Settings are the owner's (VX-ADR-31); the server checks it again. */
  protected readonly canEdit = computed(() => {
    const me = this.auth.user()?.id;
    return this.members().some((m) => m.userId === me && m.role === 'owner');
  });

  /** Issue statuses are maintainers' and owners' (`issue_status.manage`, VX-130). */
  protected readonly canManageStatuses = computed(() => {
    const me = this.auth.user()?.id;
    return this.members().some(
      (m) => m.userId === me && (m.role === 'owner' || m.role === 'maintainer'),
    );
  });

  protected readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(PROJECT_NAME_MAX_LENGTH),
      ],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(PROJECT_DESCRIPTION_MAX_LENGTH)],
    }),
  });

  constructor() {
    inject(PageCommands).register(
      computed(() => {
        const p = this.project();
        if (!p || !this.canEdit()) return [];
        return [
          {
            id: 'project:move',
            label: this.t('move.command', { key: p.key }),
            icon: '@tui.building-2',
            run: () => this.moving.set(true),
          },
        ];
      }),
    );
    effect(() => {
      this.projectId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const id = this.projectId();
    this.state.set('loading');
    try {
      const [project, members] = await Promise.all([
        this.api.get(id),
        this.api.people(id),
      ]);
      if (id !== this.projectId()) return;
      this.show(project);
      this.members.set(members);
      this.state.set('ready');
      // Old links name the project by UUID: show its key in the address instead (VX-ADR-34).
      if (id !== project.key) {
        void this.router
          .navigate(['/projects', project.key], { replaceUrl: true })
          .catch(() => undefined);
      }
    } catch (error) {
      if (id !== this.projectId()) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.title.setTitle(
          this.t('page.title', { page: this.t('issues.projectNotFound') }),
        );
        this.state.set('not-found');
        return;
      }
      this.loadError.set(
        errorMessage(this.t, error, this.t('project.loadFailed')),
      );
      this.state.set('error');
    }
  }

  /** Moved to another department: some people gained or lost access, this one included. */
  protected onMoved(project: Project): void {
    this.pending.run(async () => {
      await this.workspace.refresh();
      if (project.role === null) {
        await this.router.navigate(['/projects']);
        return;
      }
      this.show(project);
      this.members.set(await this.api.people(project.id));
    });
  }

  protected edit(): void {
    const p = this.project();
    if (!p) return;
    this.form.reset({ name: p.name, description: p.description });
    this.saved.set(false);
    this.conflict.set(false);
    this.saveError.set(null);
    this.editing.set(true);
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLInputElement>('input[formcontrolname="name"]')
          ?.focus(),
      { injector: this.injector },
    );
  }

  protected cancel(): void {
    this.editing.set(false);
    this.conflict.set(false);
  }

  /** After a version conflict: the latest project, the form refilled from it. */
  protected reload(): void {
    this.pending.run(() => this.runReload());
  }

  private async runReload(): Promise<void> {
    try {
      this.show(await this.api.get(this.projectId()));
      this.edit();
    } catch (error) {
      this.saveError.set(
        errorMessage(this.t, error, this.t('project.reloadFailed')),
      );
    }
  }

  protected save(): void {
    this.pending.run(() => this.runSave());
  }

  private async runSave(): Promise<void> {
    const p = this.project();
    if (!p || this.saving() || this.conflict()) return;
    const name = this.form.controls.name.value.trim();
    const description = this.form.controls.description.value.trim();
    this.form.setValue({ name, description });
    if (this.form.invalid) {
      revealErrors(this.form, this.host.nativeElement);
      return;
    }
    if (name === p.name && description === p.description) {
      this.editing.set(false);
      return;
    }
    const request: UpdateProjectRequest = {
      ...(name !== p.name && { name }),
      ...(description !== p.description && { description }),
      expectedVersion: p.version,
    };
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const updated = await this.api.update(
        p.id,
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      this.show(updated);
      void this.workspace.refresh();
      this.editing.set(false);
      this.saved.set(true);
    } catch (error) {
      if (errorCode(error) === 'VERSION_CONFLICT') {
        this.conflict.set(true);
      } else {
        this.saveError.set(
          errorMessage(this.t, error, this.t('project.saveFailed')),
        );
      }
    } finally {
      this.saving.set(false);
    }
  }

  private show(project: Project): void {
    this.project.set(project);
    this.title.setTitle(
      this.t('page.title', { page: `${project.key} ${project.name}` }),
    );
  }
}
