// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiLink, TuiLoader, TuiNotification } from '@taiga-ui/core';
import type { ProjectSummary } from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { errorMessage } from '../auth/error-message';
import { ProjectsApi } from './projects.api';

/** Navigation state the create screen leaves when the new project belongs to someone else. */
export interface CreatedElsewhere {
  readonly createdKey: string;
  readonly ownerEmail: string;
}

function createdElsewhere(state: unknown): CreatedElsewhere | null {
  const s = state as Partial<CreatedElsewhere> | null | undefined;
  return typeof s?.createdKey === 'string' && typeof s.ownerEmail === 'string'
    ? { createdKey: s.createdKey, ownerEmail: s.ownerEmail }
    : null;
}

/** `/projects`: the projects the user has a role in (VX-93). */
@Component({
  selector: 'vec-project-list-page',
  imports: [RouterLink, TuiButton, TuiLink, TuiLoader, TuiNotification],
  template: `
    <div class="heading">
      <h1 class="title">Projects</h1>
      @if (canCreate()) {
        <a
          appearance="primary"
          iconStart="@tui.plus"
          routerLink="new"
          size="m"
          tuiButton
        >
          New project
        </a>
      }
    </div>
    @if (created(); as c) {
      <div
        appearance="positive"
        class="alert"
        role="status"
        size="m"
        tuiNotification
      >
        Project {{ c.createdKey }} created; its owner is {{ c.ownerEmail }}. You
        see a project only with a role in it.
      </div>
    }
    @switch (state()) {
      @case ('loading') {
        <tui-loader size="l" textContent="Loading projects" />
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
          <p class="text">
            @if (canCreate()) {
              No projects yet. Create the first one.
            } @else {
              You are not in any project yet. Ask an instance admin to add you.
            }
          </p>
        } @else {
          <ul class="list">
            @for (project of projects(); track project.id) {
              <li class="item">
                <h2 class="item-title">
                  <span class="key">{{ project.key }}</span>&ngsp;
                  <a tuiLink [routerLink]="[project.id]">{{ project.name }}</a>
                </h2>
                @if (project.description) {
                  <p class="description">{{ project.description }}</p>
                }
              </li>
            }
          </ul>
        }
      }
    }
  `,
  styleUrl: './projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectListPage {
  private readonly api = inject(ProjectsApi);
  /** Loads count as pending work, so the app (and its tests) are stable only once data is in. */
  private readonly pending = inject(PendingTasks);
  private readonly auth = inject(AuthService);

  /** Only an instance admin creates projects (VX-ADR-31); the server checks it again. */
  protected readonly canCreate = () => this.auth.user()?.instanceAdmin === true;
  protected readonly created = signal(
    createdElsewhere(inject(Router).currentNavigation()?.extras.state),
  );
  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly error = signal('');
  protected readonly projects = signal<ProjectSummary[]>([]);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    this.state.set('loading');
    try {
      this.projects.set(await this.api.list());
      this.state.set('ready');
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not load projects.'));
      this.state.set('error');
    }
  }
}
