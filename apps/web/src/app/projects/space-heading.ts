// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  PendingTasks,
  afterNextRender,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiError } from '@taiga-ui/core';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
} from '@vectora-os/contracts';
import { pageShortcut } from '../departments/page-shortcut';
import { I18n } from '../i18n/i18n';
import { projectValidationErrors } from './validation-errors';

/** One field changed in place; the page sends it at the version on screen. */
export type SpaceChange = { name: string } | { description: string };

type Field = 'name' | 'description';

/**
 * The key, name and description at the top of a project or department page, changed in place as an
 * issue's title is (VX-163): a click, `E` or `F2` turns the name into a field of the same size
 * (Enter saves, Escape cancels, leaving it saves); a click turns the description into a text field
 * in its place (Ctrl/Cmd+Enter or leaving it saves, Escape cancels). `save` reports whether the
 * change was saved; when it was not, the field stays with what was typed and the page says why.
 */
@Component({
  selector: 'vec-space-heading',
  imports: [ReactiveFormsModule, TuiError],
  providers: [projectValidationErrors],
  host: { class: 'page-heading', '[class.editable]': 'canEdit()' },
  template: `
    <!-- The key over the name: issues are numbered with it (VX-12). -->
    <p class="eyebrow eyebrow_key">
      <span class="visually-hidden">{{ keyLabel() }}</span>&ngsp;{{
        spaceKey()
      }}
    </p>
    <h1 class="title" [class.title_editing]="editing() === 'name'">
      @if (editing() === 'name') {
        <input
          aria-describedby="space-name-error"
          autocomplete="off"
          class="title-field"
          data-name
          [attr.aria-invalid]="nameControl.invalid && nameControl.touched"
          [attr.aria-label]="t('projects.name')"
          [formControl]="nameControl"
          (blur)="saveName('blur')"
          (keydown.enter)="$event.preventDefault(); saveName('enter')"
          (keydown.escape)="$event.stopPropagation(); close('name', true)"
        />
      } @else if (canEdit()) {
        <button
          aria-keyshortcuts="e f2"
          class="title-text"
          data-edit="name"
          type="button"
          [attr.aria-description]="t('issue.editTitleHint')"
          [attr.title]="t('issue.editTitleHint')"
          (click)="onClick('name')"
        >
          {{ name() }}
        </button>
      } @else {
        <span>{{ name() }}</span>
      }
    </h1>
    <!-- Only with an error: an empty one would push the page down while the name is a field. -->
    @if (editing() === 'name' && nameControl.invalid && nameControl.touched) {
      <tui-error [formControl]="nameControl" id="space-name-error" />
    }
    @if (editing() === 'description') {
      <div class="description-editor">
        <textarea
          aria-describedby="space-description-error"
          class="lead description-field"
          data-description
          rows="3"
          [attr.aria-invalid]="
            descriptionControl.invalid && descriptionControl.touched
          "
          [attr.aria-label]="t('projects.description')"
          [formControl]="descriptionControl"
          [placeholder]="t('projects.descriptionPlaceholder')"
          (blur)="saveDescription('blur')"
          (keydown.control.enter)="saveDescription('keys')"
          (keydown.meta.enter)="saveDescription('keys')"
          (keydown.escape)="
            $event.stopPropagation(); close('description', true)
          "
        ></textarea>
        <tui-error
          id="space-description-error"
          [formControl]="descriptionControl"
        />
        <span class="hint" aria-hidden="true"
          ><kbd>Ctrl</kbd><kbd>Enter</kbd>{{ t('hint.save') }} <kbd>Esc</kbd
          >{{ t('hint.cancel') }}</span
        >
      </div>
    } @else if (canEdit()) {
      <button
        class="lead description description-text"
        data-edit="description"
        type="button"
        [attr.aria-description]="
          description() ? t('issue.editDescription') : null
        "
        [class.description-text_empty]="!description()"
        (click)="onClick('description')"
      >
        {{ description() || t('issue.addDescription') }}
      </button>
    } @else if (description()) {
      <p class="lead description">{{ description() }}</p>
    }
    <span class="visually-hidden" aria-live="polite">{{ announcement() }}</span>
  `,
  styleUrls: ['./projects.less', './space-heading.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpaceHeading {
  protected readonly t = inject(I18n).t;
  private readonly pending = inject(PendingTasks);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);

  /** Read before the key, for a screen reader ("Project key VX"). */
  readonly keyLabel = input.required<string>();
  readonly spaceKey = input.required<string>();
  readonly name = input.required<string>();
  readonly description = input.required<string>();
  readonly canEdit = input(false);
  readonly save = input.required<(change: SpaceChange) => Promise<boolean>>();

  protected readonly editing = signal<Field | null>(null);
  private saving = false;
  protected readonly announcement = signal('');

  protected readonly nameControl = new FormControl('', {
    nonNullable: true,
    validators: [
      Validators.required,
      Validators.maxLength(PROJECT_NAME_MAX_LENGTH),
    ],
  });
  protected readonly descriptionControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(PROJECT_DESCRIPTION_MAX_LENGTH)],
  });

  constructor() {
    pageShortcut('KeyE', () => this.edit('name'));
    pageShortcut('F2', () => this.edit('name'));
  }

  /** The field takes the saved value and the focus, the name's text selected. */
  edit(field: Field): void {
    if (!this.canEdit() || this.editing() === field) return;
    if (field === 'name') this.nameControl.reset(this.name());
    else this.descriptionControl.reset(this.description());
    this.editing.set(field);
    afterNextRender(
      () => {
        const element = this.host.nativeElement.querySelector<
          HTMLInputElement | HTMLTextAreaElement
        >(field === 'name' ? 'input[data-name]' : 'textarea[data-description]');
        element?.focus();
        if (field === 'name') element?.select();
      },
      { injector: this.injector },
    );
  }

  /** Back to reading, the typed text dropped: Escape, or the page after a reload. */
  close(field: Field, refocus = false): void {
    if (this.editing() !== field) return;
    this.editing.set(null);
    if (!refocus) return;
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(`[data-edit="${field}"]`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  /** A click edits; a click that ends a selection of the text does not. */
  protected onClick(field: Field): void {
    if (this.document.getSelection()?.toString()) return;
    this.edit(field);
  }

  /**
   * Enter saves the name; leaving the field saves it too, or puts the old one back when it is
   * empty. Saving an empty name from Enter says why, and the field stays.
   */
  protected saveName(from: 'enter' | 'blur'): void {
    if (this.editing() !== 'name' || this.saving) return;
    const name = this.nameControl.value.trim();
    this.nameControl.setValue(name);
    if (this.nameControl.invalid) {
      if (from === 'blur') this.editing.set(null);
      else this.nameControl.markAsTouched();
      return;
    }
    if (name === this.name()) {
      this.close('name', from === 'enter');
      return;
    }
    this.commit('name', { name }, from === 'enter');
  }

  protected saveDescription(from: 'keys' | 'blur'): void {
    if (this.editing() !== 'description' || this.saving) return;
    const description = this.descriptionControl.value.trim();
    this.descriptionControl.setValue(description);
    if (this.descriptionControl.invalid) {
      this.descriptionControl.markAsTouched();
      return;
    }
    if (description === this.description()) {
      this.close('description', from === 'keys');
      return;
    }
    this.commit('description', { description }, from === 'keys');
  }

  private commit(field: Field, change: SpaceChange, refocus: boolean): void {
    this.saving = true;
    this.pending.run(async () => {
      try {
        if (!(await this.save()(change))) return;
        this.announcement.set(this.t('project.saved'));
        this.close(field, refocus);
      } finally {
        this.saving = false;
      }
    });
  }
}
