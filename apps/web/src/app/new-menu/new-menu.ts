// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { VecTooltip } from '@vectora-os/ui';
import { I18n } from '../i18n/i18n';
import { type NewCommand, NewCommands } from './new-commands';

/** The "+" of the sidebar: everything the user may create, each with its keys. */
@Component({
  selector: 'vec-new-menu',
  imports: [TuiButton, TuiDataList, TuiDropdown, TuiIcon, VecTooltip],
  template: `
    @if (commands().length > 0) {
      <button
        appearance="flat-grayscale"
        class="trigger"
        iconStart="@tui.plus"
        size="s"
        tuiDropdownRole="menu"
        tuiIconButton
        type="button"
        [attr.aria-label]="t('shell.new')"
        [vecTooltip]="t('shell.new')"
        vecTooltipKey="N"
        [tuiDropdown]="list"
        [tuiDropdownOpen]="open()"
        (tuiDropdownOpenChange)="open.set($event)"
      ></button>
    }
    <ng-template #list>
      <tui-data-list [attr.aria-label]="t('shell.new')">
        @for (command of commands(); track command.id) {
          <button
            role="menuitem"
            tuiOption
            type="button"
            (click)="run(command)"
          >
            <tui-icon aria-hidden="true" class="icon" [icon]="command.icon" />
            <span class="label">{{ command.label }}</span>
            <span aria-hidden="true" class="keys">
              @for (key of command.shortcut.split(' '); track key) {
                <kbd>{{ key }}</kbd>
              }
            </span>
          </button>
        }
      </tui-data-list>
    </ng-template>
  `,
  styleUrl: './new-menu.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewMenu {
  protected readonly t = inject(I18n).t;
  protected readonly commands = inject(NewCommands).commands;
  protected readonly open = signal(false);

  protected run(command: NewCommand): void {
    this.open.set(false);
    command.run();
  }
}
