// SPDX-License-Identifier: AGPL-3.0-only
import { Editor } from '@tiptap/core';
import { renderMarkdown } from '../markdown/markdown';
import {
  editorExtensions,
  looksLikeMarkdown,
  SLASH_ITEMS,
  slashPlacement,
  tableFromTsv,
  markdownOf,
} from './markdown-editor';
import { codeLanguage, isAllowedLink } from '../markdown/links';

/** Markdown through the editor and back, as a save without a change would write it. */
function roundTrip(markdown: string): string {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions(),
    content: markdown,
    contentType: 'markdown',
  });
  const back = markdownOf(editor);
  editor.destroy();
  return back;
}

const html = (markdown: string) => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions(),
    content: markdown,
    contentType: 'markdown',
  });
  const out = editor.view.dom.innerHTML;
  editor.destroy();
  return out;
};

/** Documents as people and agents write them: each must come back as it went in. */
const SAMPLES: Record<string, string> = {
  paragraphs:
    'One paragraph.\n\nAnother, with **bold**, *italic*, ~~gone~~ and `code`.',
  headings: '# One\n\n## Two\n\n### Three\n\n#### Four',
  bullets: '- one\n- two\n  - nested\n- three',
  numbers: '1. first\n2. second\n3. third',
  tasks: '- [ ] open\n- [x] done',
  quote: '> quoted\n> lines',
  code: '```ts\nconst a = 1;\n```',
  rule: 'above\n\n---\n\nbelow',
  links: 'See [the docs](https://example.com/docs).',
  autolink: 'Plain <https://example.com>.',
  local: 'Read [VX-12](/issues/VX-12).',
  table: '| a | b |\n| --- | --- |\n| 1 | 2 |',
  image: '![a diagram](https://example.com/d.png)',
  html: 'Text with <b>raw</b> HTML.',
  angle: 'Is a < b? And 3 > 2.',
  escapes: String.raw`A \*star\* and an \_underscore\_, [not a link\].`,
  breaks: 'Line one  \nline two',
  unicode: 'Українська, русский, emoji 🚀.',
};

const view = (markdown: string) =>
  renderMarkdown(markdown, { done: 'Done', notDone: 'Not done' });

/** Where the editor writes the same thing another way: only the form changes, never what it reads as. */
const RESHAPED = new Set(['autolink', 'table', 'escapes']);

describe('the Markdown editor keeps what is written', () => {
  for (const [name, markdown] of Object.entries(SAMPLES)) {
    it(name, () => {
      const back = roundTrip(markdown);
      // What it reads as never changes, and a second pass changes nothing more.
      expect(view(back)).toBe(view(markdown));
      expect(roundTrip(back)).toBe(back);
      if (!RESHAPED.has(name)) expect(back).toBe(markdown);
    });
  }
});

describe('the Markdown editor shows nothing that runs', () => {
  it('keeps raw HTML as text and never makes it formatting', () => {
    const out = html(
      '<script>window.pwned = 1</script>\n\n<img src=x onerror="window.pwned = 1">\n\n<b onclick="x()">b</b>',
    );
    expect(out).not.toMatch(/<(script|img|b)[\s>]/);
    expect(out).toContain('&lt;script&gt;');
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it('drops dangerous link protocols', () => {
    const out = html(
      '[a](javascript:alert(1)) [b](data:text/html,x) [c](JaVaScRiPt:alert(1))',
    );
    expect(out).not.toMatch(/href="(javascript|data):/i);
  });

  it('never loads an image', () => {
    expect(html('![x](https://tracker.example/p.png)')).not.toContain('<img');
  });

  it('allows the web, mail and pages of this instance', () => {
    for (const ok of [
      'https://a.example',
      'http://a.example',
      'mailto:a@b.example',
      '/issues/VX-1',
      '#top',
    ]) {
      expect(isAllowedLink(ok), ok).toBe(true);
    }
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,x',
      '//evil.example',
      'vbscript:x',
      'file:///etc/passwd',
      // The browser reads these as another host.
      '/\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      '\\\\evil.example',
      'irc://chat.example',
      'xmpp:a@b.example',
      '',
    ]) {
      expect(isAllowedLink(bad), bad).toBe(false);
    }
  });
});

describe('code in the Markdown editor', () => {
  it('has one word for its language, or none', () => {
    expect(codeLanguage('ts')).toBe('ts');
    expect(codeLanguage(' c++  title="x"')).toBe('c++');
    expect(codeLanguage('c#')).toBe('c#');
    for (const none of ['', null, '"><img', 'x'.repeat(33), '{.js}']) {
      expect(codeLanguage(none), String(none)).toBeNull();
    }
    expect(roundTrip('```ts title="a.ts"\nconst a = 1;\n```')).toBe(
      '```ts\nconst a = 1;\n```',
    );
    expect(roundTrip('```"><img\nx\n```')).toBe('```\nx\n```');
  });

  it('is coloured only in a known language; nothing is guessed', () => {
    const colours = (markdown: string) => {
      const element = document.createElement('div');
      const editor = new Editor({
        element,
        extensions: editorExtensions(),
        content: markdown,
        contentType: 'markdown',
      });
      const count = element.querySelectorAll('[class*="hljs-"]').length;
      editor.destroy();
      return count;
    };
    const code = 'const a = "text"; // note';
    expect(colours('```ts\n' + code + '\n```')).toBeGreaterThan(0);
    expect(colours('```nosuch\n' + code + '\n```')).toBe(0);
    expect(colours('```\n' + code + '\n```')).toBe(0);
  });
});

describe('pasted text', () => {
  it('is taken for Markdown when it is written in it', () => {
    for (const md of [
      '# Title',
      '- one\n- two',
      '1. first',
      '> quote',
      '```\ncode\n```',
      '| a | b |',
      'a **bold** word',
      'see [x](https://a.example)',
      'run `npm i`',
    ]) {
      expect(looksLikeMarkdown(md), md).toBe(true);
    }
    for (const plain of [
      'Just a sentence.',
      'Price: 5 * 3 = 15',
      'C# is a language',
      '-no space after the dash',
    ]) {
      expect(looksLikeMarkdown(plain), plain).toBe(false);
    }
  });
});

describe('rows from a spreadsheet', () => {
  it('become a Markdown table, the first row its header', () => {
    expect(tableFromTsv('Step\tOwner\nBuild\tAna\nShip | it\t\n')).toBe(
      String.raw`| Step | Owner |
| --- | --- |
| Build | Ana |
| Ship \| it |   |`,
    );
  });

  it('are left alone when they are not a table', () => {
    for (const text of ['one line\twith a tab', 'a\tb\nc', 'no tabs\nat all']) {
      expect(tableFromTsv(text), text).toBeNull();
    }
  });

  it('come through the editor as a table', () => {
    const table = tableFromTsv('a\tb\n1\t2') ?? '';
    expect(view(roundTrip(table))).toBe(view(table));
  });
});

describe('the / menu', () => {
  const run = (id: string, start = 'text') => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions(),
      content: start,
      contentType: 'markdown',
    });
    editor.commands.setTextSelection(2);
    SLASH_ITEMS.find((item) => item.id === id)?.run(editor);
    const out = markdownOf(editor);
    editor.destroy();
    return out;
  };

  it('turns the line into the block chosen', () => {
    expect(run('h2')).toBe('## text');
    expect(run('bullets')).toBe('- text');
    expect(run('numbers')).toBe('1. text');
    expect(run('checklist')).toBe('- [ ] text');
    expect(run('quote')).toBe('> text');
    expect(run('code')).toBe('```\ntext\n```');
  });

  it('puts a table and a divider in', () => {
    expect(run('table')).toContain('| --- | --- | --- |');
    expect(run('divider')).toContain('---');
  });

  it('has every item named in every language', () => {
    expect(new Set(SLASH_ITEMS.map((item) => item.label)).size).toBe(
      SLASH_ITEMS.length,
    );
  });
});

describe('where the / menu opens', () => {
  it('opens below the / when it fits there', () => {
    expect(
      slashPlacement({ top: 100, bottom: 120 }, { top: 0, bottom: 900 }),
    ).toEqual({ above: false, maxHeight: 288 });
  });

  it('opens above the / when the edge that clips it is close below', () => {
    // A short text near the bottom of a card that hides overflow.
    expect(
      slashPlacement({ top: 480, bottom: 500 }, { top: 180, bottom: 720 }),
    ).toEqual({ above: true, maxHeight: 288 });
  });

  it('stays below and gets shorter when there is even less room above', () => {
    expect(
      slashPlacement({ top: 200, bottom: 220 }, { top: 180, bottom: 450 }),
    ).toEqual({ above: false, maxHeight: 222 });
  });

  it('is never shorter than a few items', () => {
    expect(
      slashPlacement({ top: 100, bottom: 120 }, { top: 90, bottom: 150 }),
    ).toEqual({ above: false, maxHeight: 120 });
  });
});
