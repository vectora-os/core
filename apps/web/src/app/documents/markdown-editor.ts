// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  type OnInit,
  effect,
  inject,
  input,
  model,
} from '@angular/core';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/** Markdown marks itself: weight and slant as it will read, the marks themselves quieter. */
const HIGHLIGHT = HighlightStyle.define([
  { tag: tags.heading, fontWeight: 'var(--font-weight-semibold)' },
  { tag: tags.strong, fontWeight: 'var(--font-weight-semibold)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--color-link)' },
  {
    tag: [tags.processingInstruction, tags.contentSeparator, tags.quote],
    color: 'var(--color-text-muted)',
  },
]);

const THEME = EditorView.theme({
  '&': {
    fontSize: 'var(--font-size-md)',
    color: 'var(--color-text)',
    backgroundColor: 'var(--color-surface)',
    border: '1px solid var(--color-border-strong)',
    borderRadius: 'var(--radius-md)',
  },
  '&.cm-focused': {
    outline: 'var(--focus-outline)',
    outlineOffset: '-1px',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: 'var(--line-height-normal)',
    minHeight: '20rem',
    maxHeight: '70vh',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: 'var(--space-3) 0',
    caretColor: 'var(--color-text)',
  },
  '.cm-line': { padding: '0 var(--space-3)' },
});

/** Line ends as CodeMirror keeps them. */
const normal = (text: string) => text.replace(/\r\n?/g, '\n');

/**
 * Markdown editor (VX-16, VX-ADR-10): CodeMirror 6. Tab moves focus on, as in any field, so the
 * keyboard is never trapped; Ctrl/Cmd+Enter is left to the form around it.
 */
@Component({
  selector: 'vec-markdown-editor',
  template: '',
  styles: ':host { display: block; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownEditor implements OnInit {
  readonly value = model('');
  /** The name of the field, for screen readers. */
  readonly label = input.required<string>();

  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly name = new Compartment();
  private view: EditorView | null = null;

  constructor() {
    effect(() => {
      const value = normal(this.value());
      const view = this.view;
      // What was typed here comes back as the value: only a change from outside is put in.
      if (view && value !== view.state.doc.toString()) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: value },
        });
      }
    });
    effect(() => {
      const label = this.label();
      this.view?.dispatch({ effects: this.name.reconfigure(named(label)) });
    });
    inject(DestroyRef).onDestroy(() => this.view?.destroy());
  }

  ngOnInit(): void {
    this.view = new EditorView({
      parent: this.host,
      state: EditorState.create({
        doc: this.value(),
        extensions: [
          history(),
          keymap.of([
            // The form's; the default would add a line as well.
            { key: 'Mod-Enter', run: () => true },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          markdown(),
          syntaxHighlighting(HIGHLIGHT),
          EditorView.lineWrapping,
          THEME,
          this.name.of(named(this.label())),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.value.set(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
  }

  focus(): void {
    this.view?.focus();
  }
}

const named = (label: string) =>
  EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true' });
