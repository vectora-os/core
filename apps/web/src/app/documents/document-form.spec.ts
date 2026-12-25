// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import type { Editor } from '@tiptap/core';
import { DOCUMENT_BODY_MAX_LENGTH } from '@vectora-os/contracts';
import { DocumentForm } from './document-form';
import type { DocumentText } from './documents.api';

@Component({
  imports: [DocumentForm],
  template: `<vec-document-form
    submitLabel="Save"
    [saving]="saving()"
    [start]="start()"
    (cancelled)="cancelled.set(true)"
    (submitted)="submitted.push($event)"
  />`,
})
class Host {
  readonly start = signal<DocumentText>({ title: 'Plan', body: 'one\r\ntwo' });
  readonly saving = signal(false);
  readonly cancelled = signal(false);
  readonly submitted: DocumentText[] = [];
  readonly form = viewChild.required(DocumentForm);
}

async function setup(start?: DocumentText) {
  TestBed.configureTestingModule({ providers: [provideTaiga()] });
  const fixture = TestBed.createComponent(Host);
  if (start) fixture.componentInstance.start.set(start);
  document.body.append(fixture.nativeElement);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  // Tiptap puts the editor on its element.
  const editor = (
    root.querySelector('.ProseMirror') as HTMLElement & { editor: Editor }
  ).editor;
  const button = (label: string) =>
    [...root.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(label),
    ) as HTMLButtonElement;
  return {
    fixture,
    host: fixture.componentInstance,
    root,
    editor,
    button,
    async write(text: string) {
      editor.commands.setContent(text, { contentType: 'markdown' });
      await fixture.whenStable();
    },
    async title(text: string) {
      const input = root.querySelector('input') as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    },
  };
}

describe('DocumentForm', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('starts with what is there, in a named editor, and submits what is written', async () => {
    const { host, root, editor, write, title, button } = await setup();
    expect(editor.getText()).toBe('one\ntwo');
    expect(
      root.querySelector('[role="textbox"]')?.getAttribute('aria-label'),
    ).toBe('Text');
    await write('# New');
    await title('  Better  ');
    button('Save').click();
    expect(host.submitted).toEqual([{ title: 'Better', body: '# New' }]);
  });

  it('submits a text nobody touched exactly as it was', async () => {
    const { host, button } = await setup();
    button('Save').click();
    expect(host.submitted).toEqual([{ title: 'Plan', body: 'one\r\ntwo' }]);
  });

  it('submits once with Ctrl+Enter from the editor, adding no line', async () => {
    const { host, root, write } = await setup();
    await write('text');
    root.querySelector('.ProseMirror')?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(host.submitted).toEqual([{ title: 'Plan', body: 'text' }]);
  });

  it('refuses an empty title and a text that is too long', async () => {
    const { host, root, title, write, button } = await setup();
    await title('   ');
    button('Save').click();
    expect(host.submitted).toEqual([]);
    expect(document.activeElement).toBe(root.querySelector('input'));
    await title('Plan');
    await write('x'.repeat(DOCUMENT_BODY_MAX_LENGTH + 1));
    button('Save').click();
    expect(host.submitted).toEqual([]);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'At most',
    );
  });

  it('shows the text formatted while it is written, and raw HTML as text', async () => {
    const { root, write } = await setup();
    await write('# Head\n\n**bold** <script>alert(1)</script>');
    const surface = root.querySelector('.ProseMirror');
    expect(surface?.querySelector('h1')?.textContent).toBe('Head');
    expect(surface?.querySelector('strong')?.textContent).toBe('bold');
    expect(surface?.querySelector('script')).toBeNull();
    expect(surface?.textContent).toContain('<script>');
  });

  it('keeps Ctrl+Enter in a checklist for the checklist, and saves nothing then', async () => {
    const { host, root, editor, write } = await setup();
    await write('- [ ] open');
    // Inside "open".
    editor.chain().focus().setTextSelection(4).run();
    root.querySelector('.ProseMirror')?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(host.submitted).toEqual([]);
    expect(editor.getMarkdown()).toContain('- [x] open');
  });

  it('asks before what is written is lost, and only then', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { host, root, write } = await setup();
    expect(host.form().mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(false);

    await write('new');
    expect(unload()).toBe(true);
    const escape = () =>
      root
        .querySelector('input')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
    escape();
    expect(confirm).toHaveBeenCalledOnce();
    expect(host.cancelled()).toBe(false);
    confirm.mockReturnValue(true);
    escape();
    expect(host.cancelled()).toBe(true);
  });
});
