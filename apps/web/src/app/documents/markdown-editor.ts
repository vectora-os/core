// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  type OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { Editor, Extension, Node, mergeAttributes } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { StarterKit } from '@tiptap/starter-kit';
import { TuiButton } from '@taiga-ui/core';
import { I18n } from '../i18n/i18n';

/** Where a link may lead: the web, mail, or a page of this instance (VX-ADR-36). */
export function isAllowedLink(url: string): boolean {
  const href = url.trim();
  if (/^\/(?!\/)/.test(href) || href.startsWith('#')) return true;
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

/** The editor's Markdown, without the blank lines it may put around blocks at the ends. */
export function markdownOf(editor: Editor): string {
  return editor.getMarkdown().replace(/^\n+|\n+$/g, '');
}

/** Whether pasted text is written in Markdown: a heading, a list, a quote, a fence, a table, a link or emphasis. */
export function looksLikeMarkdown(text: string): boolean {
  return (
    /^(#{1,6} |[-*+] |\d+\. |> |```|\|.*\|)/m.test(text) ||
    /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`/.test(text)
  );
}

/** Line ends as the editor keeps them. */
const normal = (text: string) => text.replace(/\r\n?/g, '\n');

type HtmlToken = { raw?: string; text?: string; block?: boolean };

/**
 * Raw HTML in the Markdown stays text, as the view shows it (VX-ADR-36): nothing of it becomes
 * formatting, and nothing runs. Text is written back as it was typed, `<` and `&` included, with
 * Markdown's own characters escaped. `@tiptap/markdown` has no option for either, so its manager is
 * told here, once.
 */
const manager = MarkdownManager.prototype as unknown as {
  parseHTMLToken(token: HtmlToken): unknown;
  htmlAsLiteralText(html: string, block: boolean): unknown;
  encodeTextForMarkdown(text: string, node: unknown, parent: unknown): string;
  escapeMarkdownSyntax(text: string): string;
  codeTypes: Set<string>;
};
manager.parseHTMLToken = function (this: typeof manager, token) {
  return this.htmlAsLiteralText(token.raw ?? token.text ?? '', !!token.block);
};
manager.encodeTextForMarkdown = function (
  this: typeof manager,
  text,
  node,
  parent,
) {
  const inCode =
    this.codeTypes.has((parent as { type?: string } | null)?.type ?? '') ||
    ((node as { marks?: ({ type: string } | string)[] }).marks ?? []).some(
      (m) => this.codeTypes.has(typeof m === 'string' ? m : m.type),
    );
  return inCode ? text : this.escapeMarkdownSyntax(text);
};

/**
 * An image of the Markdown, kept as written and shown as a link to it: the editor never loads it,
 * so nobody's address goes to another host (VX-ADR-36).
 */
const ImageAsLink = Node.create({
  name: 'image',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      title: { default: null },
    };
  },
  parseHTML() {
    return [];
  },
  renderHTML({ node, HTMLAttributes }) {
    const src = String(node.attrs['src'] ?? '');
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        class: 'image-link',
        href: isAllowedLink(src) ? src : null,
        title: src,
        rel: 'noopener noreferrer nofollow',
        target: '_blank',
      }),
      String(node.attrs['alt'] || src),
    ];
  },
  markdownTokenName: 'image',
  parseMarkdown: (token: {
    href?: string;
    text?: string;
    title?: string | null;
  }) => ({
    type: 'image',
    attrs: {
      src: token.href ?? '',
      alt: token.text ?? '',
      title: token.title ?? null,
    },
  }),
  renderMarkdown: (node: { attrs?: Record<string, unknown> }) => {
    const { src = '', alt = '', title } = node.attrs ?? {};
    return `![${String(alt)}](${String(src)}${title ? ` "${String(title)}"` : ''})`;
  },
});

/**
 * Keys as in Linear (docs/ux.md §1): ⇧⌘8 bullets, ⇧⌘9 numbers, ⇧⌘7 a checklist, ⇧⌘\ code. Ctrl/⌘+Enter
 * ticks a checklist item or leaves a code block; anywhere else it is the form's, which saves.
 */
const LinearKeys = Extension.create({
  name: 'linearKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-8': () => this.editor.commands.toggleBulletList(),
      'Mod-Shift-9': () => this.editor.commands.toggleOrderedList(),
      'Mod-Shift-7': () => this.editor.commands.toggleTaskList(),
      'Mod-Shift-\\': () => this.editor.commands.toggleCodeBlock(),
      'Mod-Enter': () => {
        const { editor } = this;
        if (editor.isActive('codeBlock')) {
          return editor.chain().exitCode().run();
        }
        if (editor.isActive('taskItem')) {
          const checked = Boolean(editor.getAttributes('taskItem')['checked']);
          return editor.commands.updateAttributes('taskItem', {
            checked: !checked,
          });
        }
        // The form's, which saves: no line break as well.
        return true;
      },
    };
  },
});

/** Everything the editor knows how to write, and how it reads and writes Markdown. */
export function editorExtensions(placeholder: () => string = () => '') {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      // Markdown has no underline.
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        protocols: ['mailto'],
        isAllowedUri: (url) => isAllowedLink(url),
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    ImageAsLink,
    LinearKeys,
    Placeholder.configure({ placeholder }),
    Markdown,
  ];
}

/** What the formatting bar can do to the selection. */
type Mark = 'bold' | 'italic' | 'strike' | 'code';

/**
 * Markdown editor (VX-ADR-45): Tiptap 3. What it shows is formatted; what it gives back is Markdown.
 * Markdown typed or pasted turns into formatting. A bar over a selection formats it (`Alt+F10` goes
 * there from the keyboard); `Ctrl/⌘+K` links it. Tab leaves the editor outside a list, so the
 * keyboard is never trapped.
 */
@Component({
  selector: 'vec-markdown-editor',
  imports: [TuiButton],
  template: `
    <div #surface class="surface"></div>
    @if (bar(); as at) {
      <div
        #toolbar
        class="toolbar"
        role="toolbar"
        tabindex="-1"
        [attr.aria-label]="t('editor.format')"
        [style.inset-block-start.px]="at.top"
        [style.inset-inline-start.px]="at.left"
        (focusin)="focusedBar.set(true)"
        (focusout)="onToolbarLeave($event)"
        (keydown)="onToolbarKey($event)"
        (mousedown)="$event.preventDefault()"
      >
        @if (linking()) {
          <input
            #linkInput
            class="link-input"
            type="url"
            [attr.aria-label]="t('editor.linkAddress')"
            [value]="linkValue()"
            (keydown.enter)="applyLink($any($event.target).value, $event)"
            (keydown.escape)="stopLinking($event)"
          />
          @if (linkRefused()) {
            <span class="link-error" role="alert">{{
              t('editor.linkRefused')
            }}</span>
          }
        } @else {
          @for (b of buttons; track b.mark) {
            <button
              appearance="flat-grayscale"
              size="xs"
              tuiIconButton
              type="button"
              [attr.aria-label]="t(b.label)"
              [attr.aria-pressed]="active()[b.mark]"
              [attr.title]="t(b.label) + ' (' + b.keys + ')'"
              [iconStart]="b.icon"
              (click)="toggle(b.mark)"
            ></button>
          }
          <button
            appearance="flat-grayscale"
            size="xs"
            tuiIconButton
            type="button"
            [attr.aria-label]="t('editor.link')"
            [attr.aria-pressed]="active().link"
            [attr.title]="t('editor.link') + ' (' + linkKeys + ')'"
            iconStart="@tui.link"
            (click)="startLinking()"
          ></button>
        }
      </div>
    }
  `,
  styleUrls: ['../markdown/markdown.less', './markdown-editor.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownEditor implements OnInit {
  protected readonly t = inject(I18n).t;
  readonly value = model('');
  /** The name of the field, for screen readers. */
  readonly label = input.required<string>();
  /** Shown while there is nothing written. */
  readonly placeholder = input('');

  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly surface =
    viewChild.required<ElementRef<HTMLElement>>('surface');
  private readonly toolbar = viewChild<ElementRef<HTMLElement>>('toolbar');
  private readonly linkInput =
    viewChild<ElementRef<HTMLInputElement>>('linkInput');
  private readonly injector = inject(Injector);
  private editor: Editor | null = null;
  private wantsFocus = false;
  /** The Markdown the editor last gave or took, to tell its own changes from outside ones. */
  private written = '';

  protected readonly buttons: readonly {
    mark: Mark;
    icon: string;
    label: 'editor.bold' | 'editor.italic' | 'editor.strike' | 'editor.code';
    keys: string;
  }[] = [
    { mark: 'bold', icon: '@tui.bold', label: 'editor.bold', keys: 'Ctrl B' },
    {
      mark: 'italic',
      icon: '@tui.italic',
      label: 'editor.italic',
      keys: 'Ctrl I',
    },
    {
      mark: 'strike',
      icon: '@tui.strikethrough',
      label: 'editor.strike',
      keys: 'Ctrl Shift X',
    },
    { mark: 'code', icon: '@tui.code', label: 'editor.code', keys: 'Ctrl E' },
  ];

  protected readonly linkKeys = 'Ctrl K';

  /** Where the formatting bar stands, over the selection; none without one. */
  protected readonly bar = signal<{ top: number; left: number } | null>(null);
  protected readonly active = signal<Record<Mark | 'link', boolean>>({
    bold: false,
    italic: false,
    strike: false,
    code: false,
    link: false,
  });
  protected readonly linking = signal(false);
  protected readonly linkValue = signal('');
  protected readonly linkRefused = signal(false);
  protected readonly focusedBar = signal(false);
  protected readonly empty = computed(() => this.value().trim() === '');

  constructor() {
    effect(() => {
      const value = normal(this.value());
      const editor = this.editor;
      // What was typed here comes back as the value: only a change from outside is put in.
      if (editor && value !== this.written) {
        this.written = value;
        editor.commands.setContent(value, {
          contentType: 'markdown',
          emitUpdate: false,
        });
      }
    });
    effect(() => {
      const label = this.label();
      this.editor?.view.dom.setAttribute('aria-label', label);
    });
    inject(DestroyRef).onDestroy(() => this.editor?.destroy());
  }

  ngOnInit(): void {
    this.written = normal(this.value());
    this.editor = new Editor({
      element: this.surface().nativeElement,
      extensions: editorExtensions(() => this.placeholder()),
      content: this.written,
      contentType: 'markdown',
      editorProps: {
        attributes: {
          'aria-label': this.label(),
          'aria-multiline': 'true',
          role: 'textbox',
          spellcheck: 'true',
          class: 'prose',
        },
        handleKeyDown: (_, event) => this.onKey(event),
        // Markdown pasted as text turns into formatting; HTML goes through the schema, which keeps
        // only what the editor can write.
        handlePaste: (_, event) => {
          const data = event.clipboardData;
          const text = data?.getData('text/plain') ?? '';
          if (
            !text ||
            data?.types.includes('text/html') ||
            !looksLikeMarkdown(text)
          ) {
            return false;
          }
          // Not into code: there it stays text.
          if (this.editor?.isActive('codeBlock')) return false;
          event.preventDefault();
          this.editor?.commands.insertContent(normal(text), {
            contentType: 'markdown',
          });
          return true;
        },
      },
      onUpdate: ({ editor }) => {
        this.written = markdownOf(editor);
        this.value.set(this.written);
      },
      // After every change, a format from the keyboard included: the bar shows what is on.
      onTransaction: () => this.placeBar(),
      onFocus: () => this.placeBar(),
      onBlur: ({ event }) => {
        // Into the bar is not away.
        const next = event.relatedTarget as globalThis.Node | null;
        if (!next || !this.host.contains(next)) this.hideBar();
      },
    });
    if (this.wantsFocus) this.focus();
  }

  /** Focus at the end; asked before the editor exists, it is focused as it comes. */
  focus(): void {
    if (this.editor) this.editor.commands.focus('end');
    else this.wantsFocus = true;
  }

  /** Ctrl/⌘+K links the selection; Alt+F10 goes to the formatting bar. */
  private onKey(event: KeyboardEvent): boolean {
    const mod = event.ctrlKey || event.metaKey;
    // Ctrl/⌘+Enter in a checklist or code is the editor's: the form around must not save then.
    if (
      mod &&
      event.key === 'Enter' &&
      (this.editor?.isActive('codeBlock') || this.editor?.isActive('taskItem'))
    ) {
      event.stopPropagation();
      return false;
    }
    if (mod && !event.shiftKey && !event.altKey && event.code === 'KeyK') {
      if (this.editor?.state.selection.empty) return false;
      event.preventDefault();
      // The command palette would open too.
      event.stopPropagation();
      this.startLinking();
      return true;
    }
    if (event.altKey && event.key === 'F10' && this.bar()) {
      event.preventDefault();
      // Before the editor's blur, which would put the bar away.
      this.focusedBar.set(true);
      this.toolbar()
        ?.nativeElement.querySelector<HTMLElement>('button')
        ?.focus();
      return true;
    }
    return false;
  }

  private placeBar(): void {
    const editor = this.editor;
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty || !editor.isFocused) {
      if (!this.focusedBar()) this.hideBar();
      return;
    }
    const start = editor.view.coordsAtPos(from);
    const end = editor.view.coordsAtPos(to);
    const box = this.host.getBoundingClientRect();
    this.active.set({
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      strike: editor.isActive('strike'),
      code: editor.isActive('code'),
      link: editor.isActive('link'),
    });
    this.bar.set({
      top: Math.max(0, start.top - box.top - 40),
      left: Math.max(
        0,
        Math.min((start.left + end.left) / 2 - box.left - 80, box.width - 200),
      ),
    });
  }

  private hideBar(): void {
    this.bar.set(null);
    this.linking.set(false);
    this.linkRefused.set(false);
  }

  protected toggle(mark: Mark): void {
    const chain = this.editor?.chain().focus();
    if (!chain) return;
    ({
      bold: () => chain.toggleBold(),
      italic: () => chain.toggleItalic(),
      strike: () => chain.toggleStrike(),
      code: () => chain.toggleCode(),
    })
      [mark]()
      .run();
    this.placeBar();
  }

  protected startLinking(): void {
    const editor = this.editor;
    if (!editor || editor.state.selection.empty) return;
    if (!this.bar()) this.placeBar();
    this.linkValue.set(String(editor.getAttributes('link')['href'] ?? ''));
    this.linkRefused.set(false);
    this.linking.set(true);
    this.focusedBar.set(true);
    afterNextRender(() => this.linkInput()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }

  protected applyLink(address: string, event: Event): void {
    event.preventDefault();
    const href = address.trim();
    const chain = this.editor?.chain().focus().extendMarkRange('link');
    if (!chain) return;
    if (!href) {
      chain.unsetLink().run();
    } else if (isAllowedLink(href)) {
      chain.setLink({ href }).run();
    } else {
      this.linkRefused.set(true);
      return;
    }
    this.linking.set(false);
    this.placeBar();
  }

  protected stopLinking(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.linking.set(false);
    this.editor?.commands.focus();
  }

  /** Out of the bar and the editor both: the bar goes. */
  protected onToolbarLeave(event: FocusEvent): void {
    const next = event.relatedTarget as globalThis.Node | null;
    if (next && this.host.contains(next)) return;
    this.focusedBar.set(false);
    if (!this.editor?.isFocused) this.hideBar();
  }

  /** Arrows move along the bar; Escape goes back to the text. */
  protected onToolbarKey(event: KeyboardEvent): void {
    const buttons = [
      ...(this.toolbar()?.nativeElement.querySelectorAll<HTMLButtonElement>(
        'button',
      ) ?? []),
    ];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.editor?.commands.focus();
    } else if (
      at >= 0 &&
      (event.key === 'ArrowRight' || event.key === 'ArrowLeft')
    ) {
      event.preventDefault();
      const next =
        (at + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) %
        buttons.length;
      buttons[next]?.focus();
    }
  }
}
