// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Where a link in a description or a document may lead: the web, mail, or a page of this instance
 * (VX-ADR-36). One rule for the editor and the view. An address from `/` is ours only when it still
 * is once the browser has read it: `/\evil.example` and `/<tab>/evil.example` lead to another host.
 */
export function isAllowedLink(
  url: string,
  origin: string = globalThis.location.origin,
): boolean {
  const href = url.trim();
  if (href.startsWith('#')) return true;
  try {
    if (href.startsWith('/')) return new URL(href, origin).origin === origin;
    return ['http:', 'https:', 'mailto:'].includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

/** The language of a code block: the first word after the fence, when it can be the name of one. */
export function codeLanguage(info: string | null | undefined): string | null {
  const word = (info ?? '').trim().split(/\s+/, 1)[0] ?? '';
  return /^[\w+#-]{1,32}$/.test(word) ? word : null;
}
