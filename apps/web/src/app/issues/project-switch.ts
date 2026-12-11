// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import type { Project } from '@vectora-os/contracts';
import { Workspace } from '../departments/workspace';
import { I18n } from '../i18n/i18n';

/**
 * Which project's issues are on screen, and a list to go to another's: the same projects, by
 * department, as in the sidebar. The list or board view stays; the status filter goes, since each
 * project has its own statuses.
 */
@Component({
  selector: 'vec-project-switch',
  imports: [RouterLink, TuiButton, TuiDataList, TuiDropdown, TuiIcon],
  template: `
    <button
      class="trigger"
      tuiDropdownRole="menu"
      type="button"
      [attr.aria-label]="name()"
      [tuiDropdown]="list"
      [tuiDropdownOpen]="open()"
      (tuiDropdownOpenChange)="setOpen($event)"
    >
      @if (current(); as p) {
        <span class="key">{{ p.key }}</span>
        <span class="name">{{ p.name }}</span>
      } @else {
        <span class="name">{{ t('issues.chooseProject') }}</span>
      }
      <tui-icon class="arrow" icon="@tui.chevron-down" />
    </button>
    @if (current(); as p) {
      <a
        appearance="flat-grayscale"
        class="project-link"
        iconStart="@tui.folder"
        size="xs"
        tuiIconButton
        [attr.aria-label]="t('issues.openProject', { project: p.key })"
        [attr.title]="t('issues.openProject', { project: p.key })"
        [routerLink]="['/projects', p.key]"
      ></a>
    }
    <ng-template #list>
      <tui-data-list [attr.aria-label]="t('issues.chooseProject')">
        <button role="menuitem" tuiOption type="button" (click)="chooseAll()">
          {{ t('issues.allProjects') }}
        </button>
        @for (group of groups(); track group.department?.id ?? 'none') {
          <tui-opt-group
            [attr.aria-label]="group.department?.name ?? t('tree.none')"
            [label]="group.department?.name ?? t('tree.none')"
          >
            @for (project of group.projects; track project.id) {
              <button
                role="menuitemradio"
                tuiOption
                type="button"
                [attr.aria-checked]="project.id === current()?.id"
                [iconEnd]="project.id === current()?.id ? '@tui.check' : ''"
                (click)="choose(project)"
              >
                {{ project.key }} · {{ project.name }}
              </button>
            }
          </tui-opt-group>
        }
      </tui-data-list>
    </ng-template>
  `,
  styleUrl: './project-switch.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectSwitch {
  protected readonly t = inject(I18n).t;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly workspace = inject(Workspace);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** The project in the address: its key, or its UUID from an old link. */
  readonly project = input.required<string>();

  protected readonly open = signal(false);
  /** A department without projects has nothing to choose. */
  protected readonly groups = computed(() =>
    this.workspace.groups().filter((group) => group.projects.length > 0),
  );
  protected readonly current = computed(() => {
    const ref = this.project().toLowerCase();
    return this.workspace
      .projects()
      .find((p) => p.key.toLowerCase() === ref || p.id === ref);
  });
  protected readonly name = computed(() => {
    const p = this.current();
    return p
      ? this.t('issues.currentProject', { project: `${p.key} ${p.name}` })
      : this.t('issues.chooseProject');
  });

  protected setOpen(open: boolean): void {
    this.open.set(open);
    // Someone else may have added a project since the sidebar loaded them.
    if (open) void this.workspace.refresh();
  }

  protected chooseAll(): void {
    this.open.set(false);
    void this.router.navigate(['/issues']).catch(() => undefined);
  }

  /** Goes to the project's issues; focus goes back to the button. */
  protected choose(project: Project): void {
    this.open.set(false);
    this.host.nativeElement.querySelector('button')?.focus();
    const view = this.route.snapshot.queryParamMap.get('view');
    void this.router
      .navigate(['/projects', project.key, 'issues'], {
        queryParams: view ? { view } : {},
      })
      .catch(() => undefined);
  }
}
