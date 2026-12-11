// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  type OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {
  TuiButton,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import {
  DOCUMENT_BODY_MAX_LENGTH,
  DOCUMENT_TITLE_MAX_LENGTH,
} from '@vectora-os/contracts';
import { revealErrors } from '../auth/form-a11y';
import { I18n } from '../i18n/i18n';
import { VecMarkdown } from '../markdown/markdown';
import type { DocumentText } from './documents.api';
import { MarkdownEditor } from './markdown-editor';

/**
 * The title and text of a document, being written (VX-16): an editor and a preview of what it will
 * look like. Ctrl/Cmd+Enter saves.
 */
@Component({
  selector: 'vec-document-form',
  imports: [
    MarkdownEditor,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiTextfield,
    VecMarkdown,
  ],
  host: { '(window:beforeunload)': 'onUnload($event)' },
  template: `
    <form
      class="document-form"
      novalidate
      [formGroup]="form"
      (keydown.control.enter)="submit()"
      (keydown.meta.enter)="submit()"
      (ngSubmit)="submit()"
    >
      <ng-content />
      <label class="field" tuiLabel>
        {{ t('issue.titleField') }}
        <tui-textfield>
          <input
            aria-describedby="document-title-error"
            autocomplete="off"
            formControlName="title"
            tuiInput
          />
        </tui-textfield>
      </label>
      <tui-error formControlName="title" id="document-title-error" />

      <div class="text-header">
        <span class="text-label">{{ t('document.text') }}</span>
        <div
          class="view-switch"
          role="group"
          [attr.aria-label]="t('issues.view')"
        >
          <button
            class="chip"
            type="button"
            [attr.aria-pressed]="!preview()"
            (click)="preview.set(false)"
          >
            {{ t('document.write') }}
          </button>
          <button
            class="chip"
            type="button"
            [attr.aria-pressed]="preview()"
            (click)="preview.set(true)"
          >
            {{ t('document.preview') }}
          </button>
        </div>
      </div>
      <!-- Hidden, not removed: what can be undone in the editor stays so. -->
      <vec-markdown-editor
        [(value)]="body"
        [class.away]="preview()"
        [label]="t('document.text')"
      />
      @if (preview()) {
        <div
          class="preview"
          role="region"
          tabindex="0"
          [attr.aria-label]="t('document.preview')"
        >
          @if (body()) {
            <vec-markdown [source]="body()" />
          } @else {
            <p class="nothing">{{ t('document.noText') }}</p>
          }
        </div>
      }
      @if (tooLong()) {
        <p class="too-long" role="alert">
          {{ t('validation.TOO_LONG', { count: max }) }}
        </p>
      }

      <div class="actions">
        <button size="m" tuiButton type="submit" [loading]="saving()">
          {{ submitLabel() }}
        </button>
        <button
          appearance="secondary"
          size="m"
          tuiButton
          type="button"
          (click)="cancel()"
        >
          {{ t('common.cancel') }}
        </button>
        <span class="hint" aria-hidden="true"
          ><kbd>Ctrl</kbd><kbd>Enter</kbd>{{ t('hint.save') }}</span
        >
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

  /** What is there to begin with. */
  readonly start = input<DocumentText>({ title: '', body: '' });
  readonly submitLabel = input.required<string>();
  readonly saving = input(false);
  readonly submitted = output<DocumentText>();
  readonly cancelled = output();

  protected readonly max = DOCUMENT_BODY_MAX_LENGTH;
  protected readonly preview = signal(false);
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

  /** Something was written here that is not saved. */
  readonly dirty = computed(
    () =>
      this.title() !== this.from().title || this.body() !== this.from().body,
  );

  ngOnInit(): void {
    const start = this.start();
    this.from.set(start);
    this.form.setValue({ title: start.title });
    this.body.set(start.body);
    this.host
      .querySelector<HTMLInputElement>('input[formcontrolname="title"]')
      ?.focus();
  }

  /** Whether leaving loses nothing, or the person agrees to lose it. */
  mayLeave(): boolean {
    return (
      !this.dirty() || (this.view?.confirm(this.t('document.leave')) ?? true)
    );
  }

  protected cancel(): void {
    if (this.mayLeave()) this.cancelled.emit();
  }

  protected submit(): void {
    if (this.saving()) return;
    const title = this.form.controls.title.value.trim();
    this.form.setValue({ title });
    if (this.form.invalid) {
      revealErrors(this.form, this.host);
      return;
    }
    if (!this.tooLong()) this.submitted.emit({ title, body: this.body() });
  }

  /** The browser asks before it closes or reloads the page. */
  protected onUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }
}
