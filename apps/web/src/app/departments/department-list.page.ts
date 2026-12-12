// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import type { Department } from '@vectora-os/contracts';
import { VecList, VecListPrimary, VecListRow } from '@vectora-os/ui';
import { AuthService } from '../auth/auth.service';
import { errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';
import { NewSpaceDialog } from '../projects/new-space-dialog';
import { I18n } from '../i18n/i18n';
import { createdElsewhere } from '../projects/project-list.page';
import { DepartmentsApi } from './departments.api';
import { pageShortcut } from './page-shortcut';
import { Workspace } from './workspace';

/** `/departments`: the departments the user has a role in (VX-133). */
@Component({
  selector: 'vec-department-list-page',
  imports: [
    NewSpaceDialog,
    RouterLink,
    TuiButton,
    TuiIcon,
    TuiNotification,
    VecList,
    VecListPrimary,
    VecListRow,
  ],
  template: `
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">{{ t('projects.workspace') }}</p>
        <h1 class="title">{{ t('nav.departments') }}</h1>
        <p class="lead">{{ t('departments.lead') }}</p>
      </div>
      @if (canCreate()) {
        <a
          appearance="primary"
          aria-keyshortcuts="c"
          iconStart="@tui.plus"
          routerLink="new"
          size="s"
          tuiButton
          [attr.title]="t('departments.newShortcut')"
        >
          {{ t('departments.new') }}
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
        {{
          t('departments.createdElsewhere', {
            key: c.createdKey,
            owner: c.ownerEmail,
          })
        }}
      </div>
    }
    @switch (state()) {
      @case ('loading') {
        <div class="panel" role="status">
          <span class="visually-hidden">{{ t('departments.loading') }}</span>
          @for (row of [1, 2, 3]; track row) {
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
        @if (departments().length === 0) {
          <div class="empty">
            <tui-icon class="empty-icon" icon="@tui.building-2" />
            <h2 class="empty-title">{{ t('departments.empty') }}</h2>
            <p class="text">
              {{
                canCreate()
                  ? t('departments.emptyCreate', { key: 'C' })
                  : t('departments.emptyAsk')
              }}
            </p>
            @if (canCreate()) {
              <a appearance="primary" routerLink="new" size="m" tuiButton>
                {{ t('departments.new') }}
              </a>
            }
          </div>
        } @else {
          <ul class="panel list" vecList>
            @for (d of departments(); track d.id) {
              <li class="row item" [vecListRow]="d.id">
                <div class="row-main">
                  <h2 class="item-title">
                    <span class="key">{{ d.key }}</span>&ngsp;
                    <a class="row-link" vecListPrimary [routerLink]="[d.key]">{{
                      d.name
                    }}</a>
                  </h2>
                  @if (d.description) {
                    <p class="description">{{ d.description }}</p>
                  }
                </div>
                <span class="updated">{{
                  t('departments.projects', { count: projectCount(d.id) })
                }}</span>
              </li>
            }
          </ul>
          <p class="list-hint">
            <span><kbd>J</kbd><kbd>K</kbd>{{ t('hint.move') }}</span>
            <span><kbd>Enter</kbd>{{ t('hint.open') }}</span>
          </p>
        }
      }
    }
    @if (creating()) {
      <vec-new-space-dialog
        kind="department"
        [departmentKey]="null"
        [open]="true"
        (openChange)="closeCreate($event)"
      />
    }
  `,
  styleUrl: '../projects/projects.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DepartmentListPage {
  private readonly route = inject(ActivatedRoute);
  private readonly navigation = inject(Router);
  /** On the `new` route the quick create window opens over this page (docs/ux.md). */
  protected readonly creating = computed(
    () => this.route.snapshot.data['create'] === true && this.canCreate(),
  );

  /** Cancelled or Escape: back to this page without `new`; a created one opened its own page. */
  protected closeCreate(open: boolean): void {
    if (open) return;
    void this.navigation.navigate(['/departments'], { replaceUrl: true });
  }

  protected readonly t = inject(I18n).t;
  private readonly api = inject(DepartmentsApi);
  private readonly workspace = inject(Workspace);
  private readonly pending = inject(PendingTasks);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Only an instance admin creates departments (VX-ADR-37); the server checks it again. */
  protected readonly canCreate = computed(
    () => this.auth.user()?.instanceAdmin === true,
  );
  protected readonly created = signal(
    createdElsewhere(this.router.currentNavigation()?.extras.state),
  );
  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly error = signal('');
  protected readonly departments = signal<Department[]>([]);

  constructor() {
    this.load();
    pageShortcut('KeyC', () => {
      if (this.canCreate()) this.create();
    });
    inject(PageCommands).register(
      computed(() =>
        this.canCreate()
          ? [
              {
                id: 'department:new',
                label: this.t('departments.new'),
                icon: '@tui.plus',
                shortcut: 'C',
                run: () => this.create(),
              },
            ]
          : [],
      ),
    );
  }

  protected projectCount(departmentId: string): number {
    return (
      this.workspace.groups().find((g) => g.department?.id === departmentId)
        ?.projects.length ?? 0
    );
  }

  protected load(): void {
    this.pending.run(async () => {
      this.state.set('loading');
      try {
        const [departments] = await Promise.all([
          this.api.list(),
          this.workspace.refresh(),
        ]);
        this.departments.set(departments);
        this.state.set('ready');
      } catch (error) {
        this.error.set(
          errorMessage(this.t, error, this.t('departments.loadFailed')),
        );
        this.state.set('error');
      }
    });
  }

  private create(): void {
    void this.router.navigate(['/departments/new']);
  }
}
