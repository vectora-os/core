// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { highlightCode } from './code-highlight';
import { VecMarkdown, renderMarkdown as renderWith } from './markdown';

const renderMarkdown = (source: string) =>
  renderWith(source, { done: 'Done', notDone: 'Not done' });

@Component({
  imports: [VecMarkdown],
  template: `<vec-markdown [source]="source()" />`,
})
class Host {
  readonly source = signal('');
}

async function render(source: string): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.source.set(source);
  await fixture.whenStable();
  return fixture.nativeElement.querySelector('vec-markdown') as HTMLElement;
}

describe('renderMarkdown', () => {
  it('renders CommonMark and GFM: emphasis, lists, code, tables, strikethrough', () => {
    const html = renderMarkdown(
      '**bold** `code` ~~gone~~\n\n- one\n- two\n\n| a |\n|---|\n| b |',
    );
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<del>gone</del>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<td>b</td>');
  });

  it('shows task list boxes as named marks', () => {
    const html = renderMarkdown('- [x] done\n- [ ] open');
    expect(html).toContain('aria-label="Done"');
    expect(html).toContain('aria-label="Not done"');
    expect(html).not.toContain('<input');
  });
});

describe('VecMarkdown', () => {
  it('strikes through a ticked item, not the open ones below it', async () => {
    const root = await render(
      '- [x] done **now**\n  - [ ] still open\n- [ ] open\n\n1. [x] loose\n\n   more\n',
    );
    expect(
      [...root.querySelectorAll('.task-text')].map((e) =>
        e.textContent?.trim(),
      ),
    ).toEqual(['done now', 'loose']);
    const [done, open] = root.querySelectorAll('.task');
    expect(done?.getAttribute('aria-label')).toBe('Done');
    expect(open?.getAttribute('aria-label')).toBe('Not done');
    // An open box is drawn: there is nothing in it to read.
    expect(open?.textContent).toBe('');
  });

  it('turns raw HTML into text, so nothing in it runs', async () => {
    const root = await render(
      '<script>window.pwned = 1</script>\n\n<img src=x onerror="window.pwned = 1">\n\n<b onclick="x()">b</b>',
    );
    expect(
      root.querySelector('script, img, b, [onerror], [onclick]'),
    ).toBeNull();
    expect(root.textContent).toContain('<script>');
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it('drops dangerous link protocols', async () => {
    const root = await render(
      '[a](javascript:alert(1)) [b](data:text/html,<b>x</b>) [c](vbscript:x) [d](JaVaScRiPt:alert(1))',
    );
    for (const link of root.querySelectorAll('a')) {
      expect(link.getAttribute('href') ?? '').not.toMatch(
        /^(javascript|data|vbscript):/i,
      );
    }
  });

  it('leaves only links to the web, mail and this instance, as the editor does', async () => {
    const root = await render(
      [
        '[irc](irc://chat.example)',
        '[ircs](ircs://chat.example)',
        '[xmpp](xmpp:a@b.example)',
        '[host](//evil.example)',
        '[file](docs/a.md)',
        '[web](https://a.example)',
        '[mail](mailto:a@b.example)',
        '[page](/issues/VX-1)',
        '[top](#top)',
      ].join(' '),
    );
    const links = [...root.querySelectorAll('a')];
    // The text of the others stays, but leads nowhere.
    expect(root.textContent).toContain('irc ircs xmpp host file');
    expect(
      links.filter((l) => l.hasAttribute('href')).map((l) => l.textContent),
    ).toEqual(['web', 'mail', 'page', 'top']);
  });

  it('loads no images: an image is shown as a link to it', async () => {
    const root = await render('![logo](https://tracker.example/pixel.png)');
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('a')?.getAttribute('href')).toBe(
      'https://tracker.example/pixel.png',
    );
  });

  it('opens links in a new tab without a referrer and shows where they lead', async () => {
    const root = await render('[docs](https://example.com/docs)');
    const link = root.querySelector('a');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('title')).toBe('https://example.com/docs');
  });

  it('follows the source when it changes', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.source.set('first');
    await fixture.whenStable();
    fixture.componentInstance.source.set('*second*');
    await fixture.whenStable();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('em')?.textContent,
    ).toBe('second');
  });
});

describe('highlightCode', () => {
  it('colours code of a known language, with spans made in the DOM, and leaves the rest', () => {
    const root = document.createElement('div');
    root.innerHTML = renderMarkdown(
      '```ts\nconst a = "<img src=x onerror=1>";\n```\n\n```nosuch\nplain\n```',
    );
    highlightCode(root);
    const [ts, other] = root.querySelectorAll('code');
    expect(ts?.querySelector('.hljs-keyword')?.textContent).toBe('const');
    expect(ts?.querySelector('img')).toBeNull();
    expect(ts?.textContent).toContain('<img src=x onerror=1>');
    expect(other?.children).toHaveLength(0);
  });
});
