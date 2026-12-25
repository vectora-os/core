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

/** What the palette was opened on, an issue or a document, and what can be done to it. */
export interface CommandSubject {
  readonly key: string;
  readonly title: string;
  readonly commands: readonly PaletteCommand[];
}

/** The subject of the page, or of what has focus in it; `null` when there is none. */
type SubjectOf = (focused: Element | null) => CommandSubject | null;

/**
 * Commands of the page on screen ("New issue" on a project's issues). A page registers them for as
 * long as it lives; the palette lists them before the global ones. A page also says what the palette
 * is about when it opens there: the issue of the page, or the one in focus in a list (VX-159).
 */
@Injectable({ providedIn: 'root' })
export class PageCommands {
  private readonly sources = signal<
    readonly Signal<readonly PaletteCommand[]>[]
  >([]);

  readonly commands = computed(() =>
    this.sources().flatMap((source) => source()),
  );

  private subjects: readonly SubjectOf[] = [];
  /** What the open palette is about. */
  readonly subject = signal<CommandSubject | null>(null);

  /** The palette opens while `focused` has focus. */
  opened(focused: Element | null): void {
    this.subject.set(this.subjectFor(focused));
  }

  subjectFor(focused: Element | null): CommandSubject | null {
    for (const of of this.subjects) {
      const subject = of(focused);
      if (subject) return subject;
    }
    return null;
  }

  registerSubject(of: SubjectOf, destroyRef = inject(DestroyRef)): void {
    this.subjects = [...this.subjects, of];
    destroyRef.onDestroy(() => {
      this.subjects = this.subjects.filter((s) => s !== of);
    });
  }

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
