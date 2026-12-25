// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  SecurityContext,
  effect,
  inject,
  input,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { isAllowedLink } from './links';

/** Images would make the browser fetch from any host and reveal who reads (VX-ADR-36). */
const NO_IMAGES = { disable: { null: ['labelStartImage'] } };

/** GFM task list boxes: the sanitizer drops `<input>`, so they become a mark with a name. The names are our own texts (packages/i18n), never user input. */
const TASK_BOX = /<input type="checkbox" disabled=""( checked="")? \/>/g;

/**
 * Markdown to HTML (VX-ADR-36): micromark with GFM, no raw HTML, no dangerous link protocols, no
 * images. The result still goes through Angular's sanitizer before it reaches the page.
 */
export function renderMarkdown(
  source: string,
  labels: { done: string; notDone: string },
): string {
  return micromark(source, {
    extensions: [gfm(), NO_IMAGES],
    htmlExtensions: [gfmHtml()],
  }).replace(TASK_BOX, (_, checked: string | undefined) =>
    checked
      ? `<span class="task task_done" role="img" aria-label="${labels.done}">✓</span>`
      : `<span class="task" role="img" aria-label="${labels.notDone}"></span>`,
  );
}

/**
 * The text of each ticked item in an element of its own, to strike through: the item itself also holds
 * the list below it, whose items may still be open.
 */
function wrapDone(root: ParentNode): void {
  for (const box of root.querySelectorAll('li .task_done')) {
    const text = document.createElement('span');
    text.className = 'task-text';
    let next = box.nextSibling;
    while (next && !(next instanceof Element && next.matches('ul, ol'))) {
      const node = next;
      next = node.nextSibling;
      text.append(node);
    }
    box.after(text);
  }
}

/**
 * Renders Markdown written by people or agents as data (docs/ux.md §6): sanitised, links open in a
 * new tab without a referrer and show where they lead.
 */
@Component({
  selector: 'vec-markdown',
  template: '',
  styleUrl: './markdown.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VecMarkdown {
  private readonly t = inject(I18n).t;
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly sanitizer = inject(DomSanitizer);

  readonly source = input.required<string>();
  /** Each render's number: a highlighter that loads late colours only the latest. */
  private renders = 0;

  constructor() {
    effect(() => {
      const html =
        this.sanitizer.sanitize(
          SecurityContext.HTML,
          renderMarkdown(this.source(), {
            done: this.t('markdown.done'),
            notDone: this.t('markdown.notDone'),
          }),
        ) ?? '';
      this.host.innerHTML = html;
      wrapDone(this.host);
      const seen = ++this.renders;
      if (this.host.querySelector('pre > code[class*="language-"]')) {
        void import('./code-highlight').then(({ highlightCode }) => {
          // Only what is still on screen.
          if (seen === this.renders) highlightCode(this.host);
        });
      }
      for (const link of this.host.querySelectorAll('a')) {
        const href = link.getAttribute('href') ?? '';
        // Text only: not the web, mail or a page of this instance (`irc:`, `//host`).
        if (!isAllowedLink(href)) {
          link.removeAttribute('href');
          continue;
        }
        link.rel = 'noopener noreferrer nofollow';
        link.target = '_blank';
        link.title = href;
      }
    });
  }
}
