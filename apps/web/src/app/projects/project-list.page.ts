// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import {
  VecBulkBar,
  VecList,
  VecListPrimary,
  VecListRow,
} from '@vectora-os/ui';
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
  imports: [
    RouterLink,
    TuiButton,
    TuiIcon,
    TuiNotification,
    VecBulkBar,
    VecList,
    VecListPrimary,
    VecListRow,
  ],
  template: `
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">Workspace</p>
        <div class="title-row">
          <h1 class="title">Projects</h1>
          @if (state() === 'ready' && projects().length > 0) {
            <span class="count" aria-hidden="true">{{
              projects().length
            }}</span>
          }
        </div>
        <p class="lead">
          Each project keeps its issues, documents, decisions and agent work
          together.
        </p>
      </div>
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
    </header>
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
            <tui-icon class="empty-icon" icon="@tui.folder-plus" />
            <h2 class="empty-title">No projects yet</h2>
            <p class="text">
              @if (canCreate()) {
                Create the first one: its issues, documents and decisions will
                live there, for people and agents alike.
              } @else {
                You are not in any project yet. Ask an instance admin to add
                you.
              }
            </p>
          </div>
        } @else {
          <ul class="panel list" vecList #list="vecList">
            @for (project of projects(); track project.id) {
              <li
                class="row item"
                [class.item_selected]="list.isSelected(project.id)"
                [vecListRow]="project.id"
              >
                <!-- Out of the tab order: x selects from the keyboard (hint below the list).
                     The label is the 24 px pointer target around the 16 px box (WCAG 2.5.8). -->
                <label class="select-target">
                  <input
                    class="select"
                    tabindex="-1"
                    type="checkbox"
                    [attr.aria-label]="'Select ' + project.key"
                    [checked]="list.isSelected(project.id)"
                    (click)="list.toggle(project.id, $event.shiftKey)"
                  />
                </label>
                <div class="row-main">
                  <h2 class="item-title">
                    <span class="key">{{ project.key }}</span>&ngsp;
                    <a
                      class="row-link"
                      vecListPrimary
                      [routerLink]="[project.key]"
                      >{{ project.name }}</a
                    >
                  </h2>
                  @if (project.description) {
                    <p class="description">{{ project.description }}</p>
                  }
                </div>
                <time class="updated" [attr.datetime]="project.updatedAt">
                  Updated {{ updated(project.updatedAt) }}
                </time>
              </li>
            }
          </ul>
          <p class="list-hint">
            <span><kbd>J</kbd><kbd>K</kbd>move</span>
            <span><kbd>X</kbd>select</span>
            <span><kbd>Enter</kbd>open</span>
          </p>
          <vec-bulk-bar
            [count]="list.selected().length"
            (cleared)="list.clear(); list.focusActive()"
          >
            <button
              appearance="secondary-grayscale"
              class="bulk-action"
              iconStart="@tui.copy"
              size="xs"
              tuiButton
              type="button"
              (click)="copyKeys(list.selected())"
            >
              Copy keys
            </button>
          </vec-bulk-bar>
          <span class="visually-hidden" aria-live="polite">{{ copied() }}</span>
        }
      }
    }
  `,
  styleUrl: './projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectListPage {
  private readonly i18n = inject(I18n);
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
  protected readonly skeletonRows = [1, 2, 3];
  protected readonly updated = (iso: string) => this.i18n.ago(iso);
  /** Announced after copying, for screen readers. */
  protected readonly copied = signal('');

  /** Puts the keys of the selected projects on the clipboard, in list order: "VX, CORE". */
  protected async copyKeys(ids: readonly string[]): Promise<void> {
    const byId = new Map(this.projects().map((p) => [p.id, p.key]));
    const keys = ids.map((id) => byId.get(id)).filter(Boolean);
    try {
      await navigator.clipboard.writeText(keys.join(', '));
      this.copied.set(
        `Copied ${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`,
      );
    } catch {
      this.copied.set('Could not copy: the browser did not allow it.');
    }
  }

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
      this.error.set(
        errorMessage(this.i18n.t, error, 'Could not load projects.'),
      );
      this.state.set('error');
    }
  }
}
