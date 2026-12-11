// SPDX-License-Identifier: Apache-2.0
import { DOCUMENT_BODY_MAX_LENGTH } from './document-constants.js';
import {
  AllDocumentsQuery,
  CreateDocumentRequest,
  DocumentListQuery,
  RestoreDocumentRequest,
  UpdateDocumentRequest,
} from './documents.js';

describe('document contracts', () => {
  it('trims the title and keeps the Markdown as written', () => {
    expect(
      CreateDocumentRequest.parse({ title: '  Plan ', body: '  code\r\n\n' }),
    ).toEqual({ title: 'Plan', body: '  code\r\n\n' });
    expect(CreateDocumentRequest.parse({ title: 'Plan' }).body).toBe('');
  });

  it('refuses a blank title, a text that is too long and one that cannot be kept', () => {
    for (const body of [
      { title: '  ' },
      { title: 'x'.repeat(301) },
      { title: 'x', body: 'x'.repeat(DOCUMENT_BODY_MAX_LENGTH + 1) },
      { title: 'x', body: 'a\0b' },
    ]) {
      expect(CreateDocumentRequest.safeParse(body).success).toBe(false);
    }
  });

  it('a change needs something to change and the version seen', () => {
    expect(
      UpdateDocumentRequest.safeParse({ body: '', expectedVersion: 1 }).success,
    ).toBe(true);
    for (const body of [
      { expectedVersion: 1 },
      { title: 'x' },
      { title: 'x', expectedVersion: 0 },
    ]) {
      expect(UpdateDocumentRequest.safeParse(body).success).toBe(false);
    }
    expect(RestoreDocumentRequest.safeParse({ version: 1 }).success).toBe(
      false,
    );
  });

  it('reads the filters across projects', () => {
    expect(AllDocumentsQuery.parse({})).toEqual({
      project: [],
      deleted: false,
      limit: 50,
    });
    expect(
      AllDocumentsQuery.parse({ project: 'VX,core', deleted: 'true' }),
    ).toMatchObject({ project: ['VX', 'core'], deleted: true });
    for (const query of [
      { project: 'a b' },
      { deleted: 'yes' },
      { before: '3' },
    ]) {
      expect(AllDocumentsQuery.safeParse(query).success).toBe(false);
    }
  });

  it('reads pages', () => {
    expect(DocumentListQuery.parse({})).toEqual({ limit: 50 });
    expect(DocumentListQuery.parse({ limit: '5', before: '3' })).toEqual({
      limit: 5,
      before: 3,
    });
    expect(DocumentListQuery.safeParse({ limit: '500' }).success).toBe(false);
  });
});
