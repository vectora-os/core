// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { TuiValidationError } from '@taiga-ui/cdk';
import {
  TuiButton,
  TuiDropdown,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiDataListWrapper } from '@taiga-ui/kit';
import { debounceTime } from 'rxjs';
import { I18n } from '../i18n/i18n';

/** Something that can be linked. */
export interface LinkTarget {
  readonly key: string;
  readonly title: string;
}

/** How long typing must pause before a search. */
export const SEARCH_DELAY_MS = 200;
const SHOWN = 8;

/**
 * Chooses an issue or a document to link: by words of its title from the list, or by its key and
 * Enter. Whoever uses it does the linking and answers with `clear()` or `refuse()`.
 */
@Component({
  selector: 'vec-link-picker',
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiDataListWrapper,
    TuiDropdown,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiTextfield,
  ],
  template: `
    <form
      class="add"
      novalidate
      [formGroup]="form"
      (keydown.escape)="escape()"
      (ngSubmit)="submit()"
    >
      <ng-content />
      <label class="field add-field add-field_key" tuiLabel>
        <span class="picker-label">{{ label() }}</span>
        <tui-textfield
          tuiTextfieldSize="s"
          [open]="open()"
          (openChange)="open.set($event)"
        >
          <input
            aria-autocomplete="list"
            autocomplete="off"
            formControlName="link"
            role="combobox"
            tuiInput
            [attr.aria-describedby]="errorId()"
            [placeholder]="placeholder()"
            [attr.aria-controls]="errorId() + '-list'"
            [attr.aria-expanded]="open()"
            (click)="open.set(true)"
            (input)="open.set(true)"
          />
          <tui-data-list-wrapper
            *tuiDropdown
            [attr.id]="errorId() + '-list'"
            [emptyContent]="t('links.nothing')"
            [items]="items()"
          />
        </tui-textfield>
      </label>
      <button
        appearance="secondary"
        class="add-button"
        size="s"
        tuiButton
        type="submit"
        [loading]="busy()"
      >
        {{ submitLabel() }}
      </button>
      <tui-error
        class="add-error"
        formControlName="link"
        [attr.id]="errorId()"
      />
    </form>
  `,
  styleUrls: ['../projects/projects.less', './issue-relations.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkPicker {
  protected readonly t = inject(I18n).t;
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly label = input.required<string>();
  readonly placeholder = input.required<string>();
  readonly submitLabel = input.required<string>();
  /** The id of the message under the field. */
  readonly errorId = input.required<string>();
  readonly busy = input(false);
  /** What matches the words; the newest ones when there are none. */
  readonly search =
    input.required<(text: string) => Promise<readonly LinkTarget[]>>();
  /** The key to link; empty if nothing was entered. */
  readonly chosen = output<string>();
  readonly closed = output<void>();

  /** `null` while the first search runs: the list shows that it loads. */
  protected readonly items = signal<readonly string[] | null>(null);
  /** Whether the list is open. Enter in the field links what is typed, whatever the list offers. */
  protected readonly open = signal(false);
  private targets = new Map<string, string>();
  private searches = 0;

  protected readonly form = new FormGroup({
    link: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  constructor() {
    const { valueChanges } = this.form.controls.link;
    valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
      // Choosing from the list links at once.
      if (value && this.targets.has(value)) this.submit();
    });
    valueChanges
      .pipe(debounceTime(SEARCH_DELAY_MS), takeUntilDestroyed())
      .subscribe((value) => void this.find(value));
    afterNextRender(() => void this.find(''));
  }

  focus(): void {
    this.host
      .querySelector<HTMLInputElement>('input[formcontrolname="link"]')
      ?.focus();
  }

  /** After linking: ready for the next one. */
  clear(): void {
    this.form.controls.link.setValue('');
    this.focus();
  }

  /** The field is marked invalid until the next edit, and its message is read with it. */
  refuse(message: string): void {
    const field = this.form.controls.link;
    // tui-error shows the message of a TuiValidationError as it is.
    field.setErrors({ refused: new TuiValidationError(message) });
    field.markAsTouched();
    this.focus();
  }

  protected escape(): void {
    if (this.open()) this.open.set(false);
    else this.closed.emit();
  }

  protected submit(): void {
    if (this.busy()) return;
    this.open.set(false);
    const value = this.form.controls.link.value.trim();
    this.chosen.emit(this.targets.get(value) ?? value);
  }

  private async find(text: string): Promise<void> {
    if (this.targets.has(text)) return;
    const search = ++this.searches;
    const found = await this.search()(text.trim()).catch(() => []);
    if (search !== this.searches) return;
    this.targets = new Map(
      found.slice(0, SHOWN).map((f) => [`${f.key} ${f.title}`, f.key]),
    );
    this.items.set([...this.targets.keys()]);
  }
}
