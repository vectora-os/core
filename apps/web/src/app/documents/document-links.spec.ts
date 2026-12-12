// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTaiga, TuiRoot } from '@taiga-ui/core';
import type { DocumentLink } from '@vectora-os/contracts';
import { IssuesApi } from '../issues/issues.api';
import { ref } from '../issues/statuses.testing';
import { DocumentLinks } from './document-links';
import { DocumentsApi } from './documents.api';

const LINK: DocumentLink = {
  id: '0b6f3c1e-7a52-4d8e-9f1a-000000000001',
  document: { id: 'doc', key: 'VX-DOC-7', title: 'Plan' },
  issue: { id: 'iss', key: 'VX-3', title: 'Login', status: ref('done') },
  version: 1,
  createdBy: null,
  createdAt: '2026-12-04T09:00:00.000Z',
};

@Component({
  imports: [DocumentLinks, TuiRoot],
  // The list of the picker opens in the portal of tui-root.
  template: `<tui-root
    ><vec-document-links
      projectKey="VX"
      [canEdit]="canEdit()"
      [on]="on()"
      [subjectId]="on() === 'document' ? 'doc' : 'iss'"
  /></tui-root>`,
})
class Host {
  readonly on = signal<'document' | 'issue'>('document');
  readonly canEdit = signal(true);
}

const text = (el: Element | null) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

async function setup(
  on: 'document' | 'issue',
  links: DocumentLink[] = [],
  canEdit = true,
) {
  const api = {
    listAll: vi.fn(async () => ({
      documents: [LINK.document],
      nextBefore: null,
      people: [],
    })),
    issuesOf: vi.fn(async () => links),
    documentsOf: vi.fn(async () => links),
    link: vi.fn(async () => LINK),
    unlink: vi.fn(async () => undefined),
  };
  const issues = {
    listAll: vi.fn(async () => ({
      issues: [LINK.issue],
      nextBefore: null,
      people: [],
    })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([]),
      { provide: DocumentsApi, useValue: api },
      { provide: IssuesApi, useValue: issues },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.on.set(on);
  fixture.componentInstance.canEdit.set(canEdit);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  return {
    api,
    issues,
    root,
    async open() {
      root.querySelector<HTMLButtonElement>('.add-toggle')?.click();
      await fixture.whenStable();
    },
    async add(key: string) {
      if (!field()) await this.open();
      const input = field() as HTMLInputElement;
      input.value = key;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      await fixture.whenStable();
    },
    async unlink(key: string) {
      root
        .querySelector<HTMLButtonElement>(`[aria-label="Unlink ${key}"]`)
        ?.click();
      await fixture.whenStable();
    },
  };
}

/** The popover's search field, in Taiga's portal. */
const field = () =>
  document.querySelector<HTMLInputElement>('.popover input[role="combobox"]');

describe('DocumentLinks', () => {
  it('shows the issues of a document with their status, and the documents of an issue', async () => {
    const onDocument = await setup('document', [LINK]);
    expect(onDocument.api.issuesOf).toHaveBeenCalledWith('doc');
    const linked = onDocument.root.querySelector('.relation');
    expect(text(linked)).toContain('Done');
    expect(text(linked)).toContain('VX-3 Login');
    expect(onDocument.root.querySelector('a')?.getAttribute('href')).toBe(
      '/issues/VX-3',
    );

    TestBed.resetTestingModule();
    const onIssue = await setup('issue', [LINK]);
    expect(onIssue.api.documentsOf).toHaveBeenCalledWith('iss');
    expect(text(onIssue.root.querySelector('a'))).toBe('VX-DOC-7 Plan');
    expect(onIssue.root.querySelector('a')?.getAttribute('href')).toBe(
      '/documents/VX-DOC-7',
    );
  });

  it('links by key from either side', async () => {
    const onDocument = await setup('document');
    // A key the list shows links that one, under its key as listed.
    await onDocument.add(' vx-3 ');
    expect(onDocument.api.link).toHaveBeenCalledWith(
      'doc',
      { issue: 'VX-3' },
      expect.any(String),
    );
    expect(text(onDocument.root)).toContain('VX-3 linked');

    TestBed.resetTestingModule();
    const onIssue = await setup('issue');
    await onIssue.add('vx-doc-7');
    expect(onIssue.api.link).toHaveBeenCalledWith(
      'VX-DOC-7',
      { issue: 'iss' },
      expect.any(String),
    );
    expect(text(onIssue.root)).toContain('VX-DOC-7 linked');
  });

  it('says in the field why it could not', async () => {
    const page = await setup('issue');
    const { api } = page;
    const error = () => text(document.querySelector('.popover .error'));
    // Nothing to choose and nothing typed: Enter says what to enter.
    api.listAll.mockResolvedValue({
      documents: [],
      nextBefore: null,
      people: [],
    });
    await page.add('  ');
    expect(error()).toContain('Enter the key of a document');
    for (const [status, code, message] of [
      [404, 'DOCUMENT_NOT_FOUND', 'No document VX-DOC-9 in this project.'],
      [409, 'LINK_EXISTS', 'already linked'],
      [422, 'LINK_OTHER_PROJECT', 'of one project'],
    ] as const) {
      api.link.mockRejectedValueOnce(
        new HttpErrorResponse({ status, error: { code } }),
      );
      await page.add('vx-doc-9');
      await vi.waitFor(() => expect(error()).toContain(message));
    }
  });

  it('opens one search from "+", and has no kinds of link', async () => {
    const page = await setup('issue');
    const toggle = page.root.querySelector('.add-toggle');
    expect(toggle?.getAttribute('aria-label')).toBe('Link a document');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(field()).toBeNull();
    await page.open();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    expect(document.querySelector('.kind-button')).toBeNull();
    expect(page.api.listAll).toHaveBeenCalledWith(
      { project: ['VX'], deleted: false },
      undefined,
      '',
    );
    await page.open();
    await vi.waitFor(() => expect(field()).toBeNull());
  });

  it('looks for issues by words on a document', async () => {
    const page = await setup('document');
    await page.open();
    const input = field() as HTMLInputElement;
    input.value = 'log';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() =>
      expect(page.issues.listAll).toHaveBeenLastCalledWith(
        { project: ['VX'] },
        { text: 'log' },
      ),
    );
  });

  it('unlinks at the version seen; one already gone only refreshes the list', async () => {
    const { api, root, unlink } = await setup('issue', [LINK]);
    await unlink('VX-DOC-7');
    expect(api.unlink).toHaveBeenCalledWith(
      'doc',
      LINK.id,
      1,
      expect.any(String),
    );
    expect(text(root)).toContain('VX-DOC-7 unlinked');
    api.unlink.mockRejectedValueOnce(new HttpErrorResponse({ status: 404 }));
    await unlink('VX-DOC-7');
    expect(text(root)).toContain('The links changed meanwhile');
    expect(api.documentsOf).toHaveBeenCalledTimes(3);
  });

  it('lets a viewer only read', async () => {
    const { root } = await setup('document', [LINK], false);
    expect(root.querySelector('form, button')).toBeNull();
    TestBed.resetTestingModule();
    const empty = await setup('issue', [], false);
    expect(text(empty.root)).toContain('No documents are linked.');
  });
});
