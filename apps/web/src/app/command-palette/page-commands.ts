// SPDX-License-Identifier: AGPL-3.0-only
import {
  DestroyRef,
  Injectable,
  type Signal,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { PaletteCommand } from './commands';

/**
 * Commands of the page on screen ("New issue" on a project's issues). A page registers them for as
 * long as it lives; the palette lists them before the global ones.
 */
@Injectable({ providedIn: 'root' })
export class PageCommands {
  private readonly sources = signal<
    readonly Signal<readonly PaletteCommand[]>[]
  >([]);

  readonly commands = computed(() =>
    this.sources().flatMap((source) => source()),
  );

  /** Adds the commands until the calling component or service is destroyed. */
  register(
    commands: Signal<readonly PaletteCommand[]>,
    destroyRef = inject(DestroyRef),
  ): void {
    this.sources.update((all) => [...all, commands]);
    destroyRef.onDestroy(() =>
      this.sources.update((all) => all.filter((s) => s !== commands)),
    );
  }
}
