// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import { EditorView } from '@codemirror/view';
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
  const editor = EditorView.findFromDOM(
    root.querySelector('.cm-editor') as HTMLElement,
  ) as EditorView;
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
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: text },
      });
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
    expect(editor.state.doc.toString()).toBe('one\ntwo');
    expect(
      root.querySelector('[role="textbox"]')?.getAttribute('aria-label'),
    ).toBe('Text (Markdown)');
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
    root.querySelector('.cm-content')?.dispatchEvent(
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

  it('previews the Markdown as data, and goes back to the same editor', async () => {
    const { fixture, root, editor, write, button } = await setup();
    await write('# Head\n\n<script>alert(1)</script>');
    button('Preview').click();
    await fixture.whenStable();
    const preview = root.querySelector('[role="region"]');
    expect(preview?.querySelector('h1')?.textContent).toBe('Head');
    expect(preview?.querySelector('script')).toBeNull();
    button('Write').click();
    await fixture.whenStable();
    expect(root.querySelector('[role="region"]')).toBeNull();
    expect(editor.dom.isConnected).toBe(true);
  });

  it('asks before what is written is lost, and only then', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { host, write, button } = await setup();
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
    button('Cancel').click();
    expect(confirm).toHaveBeenCalledOnce();
    expect(host.cancelled()).toBe(false);
    confirm.mockReturnValue(true);
    button('Cancel').click();
    expect(host.cancelled()).toBe(true);
  });
});
