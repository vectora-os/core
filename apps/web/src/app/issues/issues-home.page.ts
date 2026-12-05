// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiLink, TuiNotification } from '@taiga-ui/core';
import type { ProjectSummary } from '@vectora-os/contracts';
import { VecList, VecListPrimary, VecListRow } from '@vectora-os/ui';
import { errorMessage } from '../auth/error-message';
import { LastProject } from '../projects/last-project';
import { ProjectsApi } from '../projects/projects.api';

/**
 * `/issues` (VX-123): issues live in projects, so the section opens the issues of the project the
 * user last opened, or of their only project; otherwise it asks which project.
 */
@Component({
  selector: 'vec-issues-home-page',
  imports: [
    RouterLink,
    TuiButton,
    TuiIcon,
    TuiLink,
    TuiNotification,
    VecList,
    VecListPrimary,
    VecListRow,
  ],
  template: `
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">Work</p>
        <h1 class="title">Issues</h1>
        <p class="lead">
          Issues live in projects. Choose one to see its issues.
        </p>
      </div>
    </header>
    @switch (state()) {
      @case ('loading') {
        <div class="panel" role="status">
          <span class="visually-hidden">Loading projects</span>
          @for (row of skeletonRows; track row) {
            <div class="row row_skeleton" aria-hidden="true">
              <span class="skeleton skeleton_key"></span>
              <span class="skeleton skeleton_text"></span>
            </div>
          }
        </div>
      }
      @case ('error') {
        <div
          appearance="negative"
          class="alert"
          role="alert"
          size="m"
          tuiNotification
        >
          {{ error() }}
        </div>
        <button
          appearance="secondary"
          size="m"
          tuiButton
          type="button"
          (click)="load()"
        >
          Try again
        </button>
      }
      @default {
        @if (projects().length === 0) {
          <div class="empty">
            <tui-icon class="empty-icon" icon="@tui.folder" />
            <h2 class="empty-title">No projects yet</h2>
            <p class="text">
              Issues belong to a project. Once you have a role in one, its
              issues appear here.
              <a routerLink="/projects" tuiLink>Go to Projects</a>
            </p>
          </div>
        } @else {
          <ul aria-label="Projects" class="panel list" vecList>
            @for (project of projects(); track project.id) {
              <li class="row item" [vecListRow]="project.id">
                <span class="key">{{ project.key }}</span>
                <a
                  class="row-link"
                  vecListPrimary
                  [routerLink]="['/projects', project.key, 'issues']"
                  >{{ project.name }}</a
                >
              </li>
            }
          </ul>
          <p class="list-hint">
            <span><kbd>J</kbd><kbd>K</kbd>move</span>
            <span><kbd>Enter</kbd>open issues</span>
          </p>
        }
      }
    }
  `,
  styleUrl: '../projects/projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuesHomePage {
  private readonly api = inject(ProjectsApi);
  private readonly pending = inject(PendingTasks);
  private readonly router = inject(Router);
  private readonly lastProject = inject(LastProject);

  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly error = signal('');
  protected readonly projects = signal<ProjectSummary[]>([]);
  protected readonly skeletonRows = [1, 2, 3];

  constructor() {
    this.load();
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    this.state.set('loading');
    try {
      const projects = await this.api.list();
      const last = this.lastProject.get();
      const target =
        projects.find((p) => p.key === last) ??
        (projects.length === 1 ? projects[0] : undefined);
      if (target) {
        const moved = await this.router
          .navigate(['/projects', target.key, 'issues'], { replaceUrl: true })
          .catch(() => false);
        if (moved) return;
      }
      this.projects.set(projects);
      this.state.set('ready');
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not load projects.'));
      this.state.set('error');
    }
  }
}
