// SPDX-License-Identifier: AGPL-3.0-only
import { Injectable, computed, inject } from '@angular/core';
import { type Params, Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import type { PaletteCommand } from '../command-palette/commands';
import { PageCommands } from '../command-palette/page-commands';
import { Workspace } from '../departments/workspace';
import { I18n } from '../i18n/i18n';

/** How long after `N` its second letter counts. */
export const NEW_WINDOW_MS = 1500;

/** One thing to create; `N` and then the letter of `code` creates it from any page. */
export interface NewCommand extends PaletteCommand {
  readonly code: string;
  readonly shortcut: string;
}

/**
 * What the user may create, from any page (the create-and-edit plan, step 9): the "+" menu of the
 * sidebar, the palette and `N` + a letter all offer the same. Where the page has its own command for
 * it (`issue:new` on a project's issues), that one runs. The server checks every creation again.
 */
@Injectable({ providedIn: 'root' })
export class NewCommands {
  private readonly t = inject(I18n).t;
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(Workspace);
  private readonly page = inject(PageCommands);
  private pressedAt = 0;

  private readonly writable = computed(() =>
    this.workspace
      .projects()
      .filter((p) => p.role !== null && p.role !== 'viewer')
      .map((p) => p.key),
  );

  readonly commands = computed<readonly NewCommand[]>(() => {
    const command = (
      id: string,
      label: string,
      icon: string,
      letter: string,
      create: () => void,
    ): NewCommand => ({
      id,
      label,
      icon,
      code: `Key${letter}`,
      shortcut: `N ${letter}`,
      run: () => {
        const own = this.page.commands().find((c) => c.id === id);
        if (own) own.run();
        else create();
      },
    });
    const { t } = this;
    return [
      ...(this.writable().length > 0
        ? [
            command('issue:new', t('issues.new'), '@tui.list-todo', 'I', () =>
              this.go('/issues', { ...this.here(), new: 1 }),
            ),
            command(
              'document:new',
              t('documents.new'),
              '@tui.file-text',
              'D',
              () => this.go('/documents/new', this.here()),
            ),
          ]
        : []),
      ...(this.auth.user()?.instanceAdmin
        ? [
            command('project:new', t('projects.new'), '@tui.folder', 'P', () =>
              this.go('/projects/new'),
            ),
            command(
              'department:new',
              t('departments.new'),
              '@tui.building-2',
              'T',
              () => this.go('/departments/new'),
            ),
          ]
        : []),
    ];
  });

  private go(path: string, queryParams: Params = {}): void {
    void this.router.navigate([path], { queryParams }).catch(() => undefined);
  }

  /** On a project's pages, an issue or a document starts in that project. */
  private here(): Params {
    const key = /^\/projects\/([^/?#]+)/.exec(this.router.url)?.[1];
    return key && this.writable().includes(key) ? { project: key } : {};
  }

  /** `N`, then a letter; `true` when the key was one of the two. The caller checks where focus is. */
  onKey(code: string): boolean {
    const second = Date.now() - this.pressedAt < NEW_WINDOW_MS;
    this.pressedAt = 0;
    const command = second && this.commands().find((c) => c.code === code);
    if (command) {
      command.run();
      return true;
    }
    if (code !== 'KeyN' || this.commands().length === 0) return false;
    this.pressedAt = Date.now();
    return true;
  }
}
