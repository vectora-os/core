// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  type OnInit,
  afterNextRender,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { TuiButton, TuiError } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import {
  DOCUMENT_BODY_MAX_LENGTH,
  DOCUMENT_TITLE_MAX_LENGTH,
} from '@vectora-os/contracts';
import { revealErrors } from '../auth/form-a11y';
import { writeDraft } from '../drafts';
import { I18n } from '../i18n/i18n';
import type { DocumentText } from './documents.api';
import { MarkdownEditor } from './markdown-editor';

/** What a document's draft keeps: the text and the version it was written on. */
export interface DocumentDraft extends DocumentText {
  /** The version the text was written on; `0` for a document not created yet. */
  readonly version: number;
}

/** A stored draft as written by this form, or `null` for anything else. */
export function asDocumentDraft(value: unknown): DocumentDraft | null {
  const d = value as Partial<DocumentDraft> | null;
  return typeof d?.title === 'string' &&
    typeof d.body === 'string' &&
    Number.isInteger(d.version)
    ? { title: d.title, body: d.body, version: d.version as number }
    : null;
}

/**
 * A document being written where it is read (VX-16, the create-and-edit plan, step 6): the title
 * large and without a frame, the text below it in the editor that formats as it is written
 * (VX-ADR-45), with no card around. Ctrl/Cmd+Enter or the button saves; Escape gives up, asking
 * first when something was written (or, with `escapeKeeps`, leaves and keeps the draft). While something is written it is kept as a draft in this tab
 * (`draft`), so leaving the page or reloading it loses nothing.
 */
@Component({
  selector: 'vec-document-form',
  imports: [
    MarkdownEditor,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
  ],
  host: { '(window:beforeunload)': 'onUnload($event)' },
  template: `
    <form
      class="document-form"
      novalidate
      [formGroup]="form"
      (keydown.control.enter)="submit()"
      (keydown.meta.enter)="submit()"
      (keydown.escape)="cancel()"
      (ngSubmit)="submit()"
    >
      <ng-content />
      <input
        aria-describedby="document-title-error"
        autocomplete="off"
        class="title-field"
        data-title
        formControlName="title"
        [attr.aria-invalid]="
          form.controls.title.invalid && form.controls.title.touched
        "
        [attr.aria-label]="t('issue.titleField')"
        [placeholder]="t('document.titlePlaceholder')"
        (keydown.enter)="$event.preventDefault(); editor()?.focus()"
      />
      <tui-error formControlName="title" id="document-title-error" />

      <vec-markdown-editor
        bare
        [(value)]="body"
        [label]="t('document.text')"
        [placeholder]="t('editor.placeholder')"
      />
      @if (tooLong()) {
        <p class="too-long" role="alert">
          {{ t('validation.TOO_LONG', { count: max }) }}
        </p>
      }

      <div class="actions">
        <span class="hint" aria-hidden="true"
          ><kbd>Ctrl</kbd><kbd>Enter</kbd>{{ t('hint.save') }} <kbd>Esc</kbd
          >{{ t('hint.cancel') }}</span
        >
        <button size="s" tuiButton type="submit" [loading]="saving()">
          {{ submitLabel() }}
        </button>
      </div>
    </form>
  `,
  styleUrls: ['../issues/issues.less', './document-form.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentForm implements OnInit {
  protected readonly t = inject(I18n).t;
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly view = inject(DOCUMENT).defaultView;
  protected readonly editor = viewChild(MarkdownEditor);

  /** What is there to begin with. */
  readonly start = input<DocumentText>({ title: '', body: '' });
  /** What is saved, when `start` is a draft written on it; `start` otherwise. */
  readonly saved = input<DocumentText | null>(null);
  readonly submitLabel = input.required<string>();
  readonly saving = input(false);
  /** Where the draft is kept in this tab, and the version it is written on; none without a name. */
  readonly draft = input<{ name: string; version: number } | null>(null);
  /** Escape leaves at once and keeps the draft (a new document), instead of giving it up. */
  readonly escapeKeeps = input(false, { transform: booleanAttribute });
  /** What takes focus once the form is on screen. */
  readonly focusOn = input<'title' | 'text'>('title');
  readonly submitted = output<DocumentText>();
  readonly cancelled = output();

  protected readonly max = DOCUMENT_BODY_MAX_LENGTH;
  protected readonly body = signal('');
  protected readonly tooLong = computed(
    () => this.body().length > DOCUMENT_BODY_MAX_LENGTH,
  );
  protected readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(DOCUMENT_TITLE_MAX_LENGTH),
      ],
    }),
  });
  private readonly title = toSignal(this.form.controls.title.valueChanges, {
    initialValue: '',
  });
  private readonly from = signal<DocumentText>({ title: '', body: '' });
  private started = false;

  /** Something was written here that is not saved. */
  readonly dirty = computed(
    () =>
      this.title() !== this.from().title || this.body() !== this.from().body,
  );

  constructor() {
    // Every change is the draft; back to what is saved, there is none.
    effect(() => {
      const draft = this.draft();
      const text = { title: this.title(), body: this.body() };
      if (!this.started || !draft) return;
      writeDraft(
        this.view,
        draft.name,
        this.dirty() ? { ...text, version: draft.version } : null,
      );
    });
    afterNextRender(() => {
      if (this.focusOn() === 'text') this.editor()?.focus();
      else
        this.host.querySelector<HTMLInputElement>('input[data-title]')?.focus();
    });
  }

  ngOnInit(): void {
    const start = this.start();
    this.from.set(this.saved() ?? start);
    this.form.setValue({ title: start.title });
    this.body.set(start.body);
    this.started = true;
  }

  /** What is written now. */
  value(): DocumentText {
    return { title: this.form.controls.title.value.trim(), body: this.body() };
  }

  /** Whether leaving loses nothing, or the person agrees to lose it. */
  mayLeave(): boolean {
    return (
      !this.dirty() || (this.view?.confirm(this.t('document.leave')) ?? true)
    );
  }

  /** Gives up what was written, the draft too; or, with `escapeKeeps`, leaves it for later. */
  protected cancel(): void {
    if (this.escapeKeeps()) {
      this.cancelled.emit();
      return;
    }
    if (!this.mayLeave()) return;
    this.forget();
    this.cancelled.emit();
  }

  /** The draft is no longer needed: saved, or given up. */
  forget(): void {
    const draft = this.draft();
    if (draft) writeDraft(this.view, draft.name, null);
  }

  protected submit(): void {
    if (this.saving() || !this.valid()) return;
    this.submitted.emit(this.value());
  }

  /** Says what is wrong, and where; `true` when it can be saved. */
  valid(): boolean {
    const title = this.form.controls.title.value.trim();
    this.form.setValue({ title });
    if (this.form.invalid) {
      revealErrors(this.form, this.host);
      this.host.querySelector<HTMLInputElement>('input[data-title]')?.focus();
      return false;
    }
    return !this.tooLong();
  }

  /** The browser asks before it closes or reloads the page. */
  protected onUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }
}
