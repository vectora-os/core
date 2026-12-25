// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
} from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import {
  THEME_FAMILIES,
  VecTooltip,
  themeName,
  type ThemeFamily,
} from '@vectora-os/ui';
import {
  FAMILY_LABELS,
  MODE_LABELS,
  THEME_MODES,
  ThemeService,
  type ThemeMode,
} from '../theme';

/**
 * The theme picker in the sidebar: a native popover (Escape and a click outside close it, focus returns
 * to the button) with two radio groups, the colour family and the mode.
 */
@Component({
  selector: 'vec-theme-menu',
  imports: [TuiButton, VecTooltip],
  templateUrl: './theme-menu.html',
  styleUrl: './theme-menu.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThemeMenu {
  protected readonly t = inject(I18n).t;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly theme = inject(ThemeService);
  protected readonly families = THEME_FAMILIES;
  protected readonly modes = THEME_MODES;
  protected readonly familyLabels = FAMILY_LABELS;
  protected readonly modeLabels = MODE_LABELS;

  /** A swatch shows the family in the mode in effect now. */
  protected swatchTheme(family: ThemeFamily): string {
    return themeName(family, this.theme.dark());
  }

  protected chooseFamily(family: ThemeFamily): void {
    this.theme.setFamily(family);
  }

  protected chooseMode(mode: ThemeMode): void {
    this.theme.setMode(mode);
  }

  /** On open, focus goes to the chosen family, so the arrow keys move between families at once. */
  protected onToggle(event: Event): void {
    if ((event as ToggleEvent).newState === 'open') {
      this.host.nativeElement
        .querySelector<HTMLInputElement>('input[name="theme-family"]:checked')
        ?.focus();
    }
  }
}
