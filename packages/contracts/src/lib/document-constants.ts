// SPDX-License-Identifier: Apache-2.0
/** Limits of documents (VX-16), kept free of zod so the web app can use them without the schemas. */
export const DOCUMENT_TITLE_MAX_LENGTH = 300;
/** Characters of Markdown in one version. */
export const DOCUMENT_BODY_MAX_LENGTH = 100_000;
/** Page size of lists of documents and of versions: the default and the most a request may ask for. */
export const DOCUMENT_PAGE_SIZE = 50;
export const DOCUMENT_PAGE_SIZE_MAX = 200;
