// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  PendingTasks,
  inject,
} from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { I18n } from '../i18n/i18n';
import { Workspace } from './workspace';

/** Longer groups show this many projects and a link to the rest. */
export const TREE_LIMIT = 8;

/** The sidebar's projects, grouped by department (VX-133). Native disclosure: Enter opens a group. */
@Component({
  selector: 'vec-project-tree',
  imports: [RouterLink, RouterLinkActive],
  template: `
    @if (workspace.groups().length > 0) {
      <nav class="tree" [attr.aria-label]="t('tree.label')">
        @for (
          group of workspace.groups();
          track group.department?.id ?? 'none'
        ) {
          <details class="group" open>
            <summary class="summary">
              @if (group.department; as d) {
                <span class="group-key">{{ d.key }}</span>
                <span class="group-name">{{ d.name }}</span>
              } @else {
                <span class="group-name">{{ t('tree.none') }}</span>
              }
            </summary>
            <ul class="projects">
              @if (group.department; as d) {
                <li>
                  <a
                    class="link link_department"
                    routerLinkActive="link_active"
                    [ariaCurrentWhenActive]="'page'"
                    [routerLink]="['/departments', d.key]"
                    >{{ t('department.page') }} {{ d.key }}</a
                  >
                </li>
              }
              @for (
                project of group.projects.slice(0, limit);
                track project.id
              ) {
                <li>
                  <a
                    class="link"
                    routerLinkActive="link_active"
                    [ariaCurrentWhenActive]="true"
                    [routerLink]="['/projects', project.key]"
                    ><span class="key">{{ project.key }}</span>
                    <span class="name">{{ project.name }}</span></a
                  >
                </li>
              }
              @if (group.projects.length > limit) {
                <li>
                  <a
                    class="link link_all"
                    [routerLink]="
                      group.department
                        ? ['/departments', group.department.key]
                        : ['/projects']
                    "
                    >{{ t('tree.all', { count: group.projects.length }) }}</a
                  >
                </li>
              }
            </ul>
          </details>
        }
      </nav>
    }
  `,
  styleUrl: './project-tree.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectTree {
  protected readonly t = inject(I18n).t;
  protected readonly workspace = inject(Workspace);
  protected readonly limit = TREE_LIMIT;

  constructor() {
    inject(PendingTasks).run(() => this.workspace.refresh());
  }
}
