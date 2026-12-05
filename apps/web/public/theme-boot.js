// SPDX-License-Identifier: AGPL-3.0-only
// Applies the stored theme before the app loads, so the page never flashes another theme (VX-116).
// The same rules as ThemeService in src/app/theme.ts; families as THEME_FAMILIES in packages/ui.
{
  const families = ['aqua', 'luminous', 'meadow', 'orchid'];
  let family = 'aqua';
  let dark = null;
  try {
    const stored = localStorage.getItem('vecThemeFamily');
    if (families.includes(stored)) family = stored;
    const mode = localStorage.getItem('tuiDark');
    if (mode === 'true' || mode === 'false') dark = mode === 'true';
  } catch {
    // Storage blocked: the default family, following the system.
  }
  dark ??= window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = `${family}-${dark ? 'dark' : 'light'}`;
}
