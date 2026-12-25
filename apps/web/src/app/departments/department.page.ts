// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiLink, TuiNotification } from '@taiga-ui/core';
import type {
  Department,
  IssueCounts,
  Project,
  ProjectMember,
  UpdateDepartmentRequest,
} from '@vectora-os/contracts';
import { VecList, VecListPrimary, VecListRow } from '@vectora-os/ui';
import { errorCode, errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';
import { NewSpaceDialog } from '../projects/new-space-dialog';
import { I18n } from '../i18n/i18n';
import { ROLE_LABEL } from '../projects/role-label';
import { IdempotentAttempt, ProjectsApi } from '../projects/projects.api';
import { SpaceHeading, type SpaceChange } from '../projects/space-heading';
import { Workspace } from './workspace';
import { DepartmentsApi } from './departments.api';
import { IssueProgress } from './issue-progress';
import { pageShortcut } from './page-shortcut';

/**
 * `/departments/:departmentRef` (its key, such as `ENG`, or its UUID): the department's projects
 * with their progress, and its members (VX-133). An owner creates projects here and changes the
 * name and description in place (VX-173).
 */
@Component({
  selector: 'vec-department-page',
  imports: [
    NewSpaceDialog,
    IssueProgress,
    RouterLink,
    SpaceHeading,
    TuiButton,
    TuiIcon,
    TuiLink,
    TuiNotification,
    VecList,
    VecListPrimary,
    VecListRow,
  ],
  template: `
    @switch (state()) {
      @case ('loading') {
        <div class="panel panel_padded" role="status">
          <span class="visually-hidden">{{ t('department.loading') }}</span>
          <span class="skeleton skeleton_title" aria-hidden="true"></span>
          <span class="skeleton skeleton_text" aria-hidden="true"></span>
        </div>
      }
      @case ('not-found') {
        <h1 class="title">{{ t('department.notFound') }}</h1>
        <p class="text">
          {{ t('department.notFoundText') }}
          <a routerLink="/departments" tuiLink>{{ t('department.back') }}</a>
        </p>
      }
      @case ('error') {
        <h1 class="title">{{ t('department.page') }}</h1>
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
        @if (department(); as d) {
          <header class="page-header">
            <vec-space-heading
              [canEdit]="isOwner()"
              [description]="d.description"
              [keyLabel]="t('department.key')"
              [name]="d.name"
              [save]="saveChange"
              [spaceKey]="d.key"
            />
            @if (isOwner()) {
              <a
                appearance="primary"
                aria-keyshortcuts="c"
                iconStart="@tui.plus"
                size="s"
                tuiButton
                [routerLink]="['/departments', d.key, 'projects', 'new']"
              >
                {{ t('projects.new') }}
                <kbd class="button-kbd" aria-hidden="true">C</kbd>
              </a>
            }
          </header>
          @if (conflict()) {
            <div
              appearance="warning"
              class="alert"
              role="alert"
              size="m"
              tuiNotification
            >
              {{ t('department.conflict') }}
              <button
                appearance="secondary"
                size="s"
                tuiButton
                type="button"
                (click)="reload()"
              >
                {{ t('department.reload') }}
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
          <div class="project-layout">
            <section class="panel" aria-labelledby="projects-title">
              <div class="panel-header">
                <h2 class="section-title" id="projects-title">
                  {{ t('department.projects') }}
                </h2>
                <span class="count" aria-hidden="true">{{
                  projects().length
                }}</span>
              </div>
              @if (projects().length === 0) {
                <div class="none">
                  <tui-icon class="empty-icon" icon="@tui.folder" />
                  <p class="text">
                    {{ t('department.noProjects') }}
                    @if (isOwner()) {
                      {{ t('department.noProjectsOwner') }}
                    }
                  </p>
                </div>
              } @else {
                <ul
                  class="portfolio"
                  vecList
                  [attr.aria-label]="t('department.projects')"
                >
                  @for (p of projects(); track p.id) {
                    <li
                      class="row item portfolio-row"
                      [attr.data-project]="p.key"
                      [vecListRow]="p.id"
                    >
                      <h3 class="item-title">
                        <span class="key">{{ p.key }}</span>&ngsp;
                        <a
                          class="row-link"
                          vecListPrimary
                          [routerLink]="['/projects', p.key]"
                          >{{ p.name }}</a
                        >
                      </h3>
                      <vec-issue-progress [counts]="progress().get(p.id)" />
                    </li>
                  }
                </ul>
              }
            </section>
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
                    <span class="member-email">{{ m.email }}</span>
                    <span class="role">{{ t(roleLabel[m.role]) }}</span>
                  </li>
                }
              </ul>
              <p class="members-hint">{{ t('department.membersHint') }}</p>
            </section>
          </div>
        }
      }
    }
    @if (creating()) {
      <vec-new-space-dialog
        kind="project"
        [departmentKey]="department()?.key ?? null"
        [open]="true"
        (cancelled)="closeCreate()"
      />
    }
  `,
  styleUrls: ['../projects/projects.less', './department.page.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DepartmentPage {
  private readonly route = inject(ActivatedRoute);
  private readonly navigation = inject(Router);
  /** On the `new` route the quick create window opens over this page (docs/ux.md). */
  protected readonly creating = computed(
    () => this.route.snapshot.data['create'] === true && this.isOwner(),
  );

  /** Cancelled or Escape: back to this page without `new`; a created one opens its own page. */
  protected closeCreate(): void {
    void this.navigation.navigate(['/departments', this.departmentRef()], {
      replaceUrl: true,
    });
  }

  protected readonly t = inject(I18n).t;
  private readonly api = inject(DepartmentsApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly pending = inject(PendingTasks);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly workspace = inject(Workspace);
  private readonly heading = viewChild(SpaceHeading);
  private readonly attempt = new IdempotentAttempt();

  /** Bound from the route parameter (withComponentInputBinding). */
  readonly departmentRef = input.required<string>();

  protected readonly roleLabel = ROLE_LABEL;
  protected readonly state = signal<
    'loading' | 'not-found' | 'error' | 'ready'
  >('loading');
  protected readonly loadError = signal('');
  protected readonly conflict = signal(false);
  protected readonly saveError = signal<string | null>(null);
  protected readonly department = signal<Department | null>(null);
  protected readonly members = signal<ProjectMember[]>([]);
  protected readonly projects = signal<Project[]>([]);
  protected readonly progress = signal<ReadonlyMap<string, IssueCounts>>(
    new Map(),
  );
  /** An owner creates projects here (VX-ADR-37); the server checks it again. */
  protected readonly isOwner = computed(
    () => this.department()?.role === 'owner',
  );

  constructor() {
    effect(() => {
      const ref = this.departmentRef();
      untracked(() => {
        // After the redirect from a UUID or another case, the department is the same one.
        if (ref !== this.department()?.key) this.load();
      });
    });
    pageShortcut('KeyC', () => this.create());
    inject(PageCommands).register(
      computed(() => {
        const d = this.department();
        if (!d || !this.isOwner()) return [];
        return [
          {
            id: 'department:new-project',
            label: this.t('department.newProjectIn', { key: d.key }),
            icon: '@tui.plus',
            shortcut: 'C',
            run: () => this.create(),
          },
        ];
      }),
    );
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const ref = this.departmentRef();
    this.state.set('loading');
    try {
      const department = await this.api.get(ref);
      const [members, projects, progress] = await Promise.all([
        this.api.members(department.id),
        this.projectsApi.list(),
        this.api.progress(),
      ]);
      if (ref !== this.departmentRef()) return;
      this.show(department);
      this.members.set(members);
      this.projects.set(
        projects.filter((p) => p.department?.id === department.id),
      );
      this.progress.set(progress);
      this.state.set('ready');
      if (ref !== department.key) {
        void this.router
          .navigate(['/departments', department.key], { replaceUrl: true })
          .catch(() => undefined);
      }
    } catch (error) {
      if (ref !== this.departmentRef()) return;
      this.department.set(null);
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.title.setTitle(
          this.t('page.title', { page: this.t('department.notFound') }),
        );
        this.state.set('not-found');
        return;
      }
      this.loadError.set(
        errorMessage(this.t, error, this.t('department.loadFailed')),
      );
      this.state.set('error');
    }
  }

  /** The name or the description, changed in place, at the version on screen. */
  protected readonly saveChange = async (
    change: SpaceChange,
  ): Promise<boolean> => {
    const d = this.department();
    if (!d || this.conflict()) return false;
    const request: UpdateDepartmentRequest = {
      ...change,
      expectedVersion: d.version,
    };
    this.saveError.set(null);
    try {
      const updated = await this.api.update(
        d.id,
        request,
        this.attempt.keyFor(request),
      );
      this.attempt.done();
      this.show(updated);
      void this.workspace.refresh();
      return true;
    } catch (error) {
      if (errorCode(error) === 'VERSION_CONFLICT') {
        this.conflict.set(true);
      } else {
        this.saveError.set(
          errorMessage(this.t, error, this.t('department.saveFailed')),
        );
      }
      return false;
    }
  };

  /** After a version conflict: the latest department, the field closed; the change is made again. */
  protected reload(): void {
    this.pending.run(async () => {
      const d = this.department();
      if (!d) return;
      try {
        this.show(await this.api.get(d.id));
        this.conflict.set(false);
        this.saveError.set(null);
        this.heading()?.close('name');
        this.heading()?.close('description');
      } catch (error) {
        this.saveError.set(
          errorMessage(this.t, error, this.t('department.reloadFailed')),
        );
      }
    });
  }

  private show(department: Department): void {
    this.department.set(department);
    this.title.setTitle(
      this.t('page.title', { page: `${department.key} ${department.name}` }),
    );
  }

  private create(): void {
    const d = this.department();
    if (!d || !this.isOwner()) return;
    void this.router.navigate(['/departments', d.key, 'projects', 'new']);
  }
}
