// SPDX-License-Identifier: AGPL-3.0-only
import { NewSpaceDialog } from './new-space-dialog';
import { I18n } from '../i18n/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  PendingTasks,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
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

export function createdElsewhere(state: unknown): CreatedElsewhere | null {
  const s = state as Partial<CreatedElsewhere> | null | undefined;
  return typeof s?.createdKey === 'string' && typeof s.ownerEmail === 'string'
    ? { createdKey: s.createdKey, ownerEmail: s.ownerEmail }
    : null;
}

/** `/projects`: the projects the user has a role in (VX-93). */
@Component({
  selector: 'vec-project-list-page',
  imports: [
    NewSpaceDialog,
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
        <p class="eyebrow">{{ t('projects.workspace') }}</p>
        <div class="title-row">
          <h1 class="title">{{ t('nav.projects') }}</h1>
          @if (state() === 'ready' && projects().length > 0) {
            <span class="count" aria-hidden="true">{{
              projects().length
            }}</span>
          }
        </div>
        <p class="lead">
          {{ t('projects.lead') }}
        </p>
      </div>
      @if (canCreate()) {
        <a
          appearance="primary"
          iconStart="@tui.plus"
          routerLink="new"
          size="s"
          tuiButton
          >{{ t('projects.new') }}</a
        >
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
        {{
          t('projects.createdElsewhere', {
            key: c.createdKey,
            owner: c.ownerEmail,
          })
        }}
      </div>
    }
    @switch (state()) {
      @case ('loading') {
        <div class="panel" role="status">
          <span class="visually-hidden">{{ t('issues.loadingProjects') }}</span>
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
          {{ t('common.tryAgain') }}
        </button>
      }
      @default {
        @if (projects().length === 0) {
          <div class="empty">
            <tui-icon class="empty-icon" icon="@tui.folder-plus" />
            <h2 class="empty-title">{{ t('issues.noProjects') }}</h2>
            <p class="text">
              @if (canCreate()) {
                {{ t('projects.emptyCreate') }}
              } @else {
                {{ t('projects.emptyAsk') }}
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
                    [attr.aria-label]="
                      t('projects.select', { key: project.key })
                    "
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
                  {{
                    t('projects.updated', { when: updated(project.updatedAt) })
                  }}
                </time>
              </li>
            }
          </ul>
          <p class="list-hint">
            <span><kbd>J</kbd><kbd>K</kbd>{{ t('hint.move') }}</span>
            <span><kbd>X</kbd>{{ t('hint.select') }}</span>
            <span><kbd>Enter</kbd>{{ t('hint.open') }}</span>
          </p>
          <vec-bulk-bar
            [clearLabel]="t('bulk.clear')"
            [count]="list.selected().length"
            [countLabel]="t('bulk.count', { count: list.selected().length })"
            [label]="t('bulk.label')"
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
              {{ t('issues.copyKeys') }}
            </button>
          </vec-bulk-bar>
          <span class="visually-hidden" aria-live="polite">{{ copied() }}</span>
        }
      }
    }
    @if (creating()) {
      <vec-new-space-dialog
        kind="project"
        [departmentKey]="null"
        [open]="true"
        (openChange)="closeCreate($event)"
      />
    }
  `,
  styleUrl: './projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectListPage {
  private readonly route = inject(ActivatedRoute);
  private readonly navigation = inject(Router);
  /** On the `new` route the quick create window opens over this page (docs/ux.md). */
  protected readonly creating = computed(
    () => this.route.snapshot.data['create'] === true && this.canCreate(),
  );

  /** Cancelled or Escape: back to this page without `new`; a created one opened its own page. */
  protected closeCreate(open: boolean): void {
    if (open) return;
    void this.navigation.navigate(['/projects'], { replaceUrl: true });
  }

  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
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
      this.copied.set(this.t('issues.copied', { count: keys.length }));
    } catch {
      this.copied.set(this.t('issues.copyFailed'));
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
        errorMessage(this.t, error, this.t('issues.loadProjectsFailed')),
      );
      this.state.set('error');
    }
  }
}
