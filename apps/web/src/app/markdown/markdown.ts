// SPDX-License-Identifier: AGPL-3.0-only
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

/** Images would make the browser fetch from any host and reveal who reads (VX-ADR-36). */
const NO_IMAGES = { disable: { null: ['labelStartImage'] } };

/** GFM task list boxes: the sanitizer drops `<input>`, so they become a mark with a name. */
const TASK_BOX = /<input type="checkbox" disabled=""( checked="")? \/>/g;

/**
 * Markdown to HTML (VX-ADR-36): micromark with GFM, no raw HTML, no dangerous link protocols, no
 * images. The result still goes through Angular's sanitizer before it reaches the page.
 */
export function renderMarkdown(source: string): string {
  return micromark(source, {
    extensions: [gfm(), NO_IMAGES],
    htmlExtensions: [gfmHtml()],
  }).replace(TASK_BOX, (_, checked: string | undefined) =>
    checked
      ? '<span class="task task_done" role="img" aria-label="Done">✓</span>'
      : '<span class="task" role="img" aria-label="Not done">○</span>',
  );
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
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly sanitizer = inject(DomSanitizer);

  readonly source = input.required<string>();

  constructor() {
    effect(() => {
      const html =
        this.sanitizer.sanitize(
          SecurityContext.HTML,
          renderMarkdown(this.source()),
        ) ?? '';
      this.host.innerHTML = html;
      for (const link of this.host.querySelectorAll('a')) {
        const href = link.getAttribute('href') ?? '';
        link.rel = 'noopener noreferrer nofollow';
        link.target = '_blank';
        link.title = href;
      }
    });
  }
}
