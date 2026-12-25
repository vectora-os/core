// SPDX-License-Identifier: AGPL-3.0-only
// jsdom has no matchMedia; Taiga UI reads it (dark mode, media queries) when providers are created.
// Only the modern MediaQueryList surface is stubbed: the deprecated addListener/removeListener are left out.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

// jsdom lays nothing out, so ranges and text have no boxes; the editor (ProseMirror) measures them to
// scroll the selection into view. An empty box is what an unlaid page has.
const noBox = () => new DOMRect(0, 0, 0, 0);
const noRects = () =>
  Object.assign([], { item: () => null }) as unknown as DOMRectList;
for (const proto of [Range.prototype, Text.prototype] as object[]) {
  const target = proto as {
    getBoundingClientRect?: () => DOMRect;
    getClientRects?: () => DOMRectList;
  };
  target.getBoundingClientRect ??= noBox;
  target.getClientRects ??= noRects;
}

// jsdom 31.1 drives animation frames with the global setTimeout, which a spec's fake timers replace:
// Angular's zoneless scheduler then waits for a frame that never comes, and whenStable() hangs.
// Frames run on the real timer, captured here before any spec fakes it, at about 60 per second.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
window.requestAnimationFrame = (callback) =>
  realSetTimeout(
    () => callback(performance.now()),
    1000 / 60,
  ) as unknown as number;
window.cancelAnimationFrame = (handle) => realClearTimeout(handle);
