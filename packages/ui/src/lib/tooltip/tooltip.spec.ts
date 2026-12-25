// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { VecTooltip } from './tooltip';

@Component({
  imports: [VecTooltip],
  template: `<button
    aria-label="Sidebar"
    [attr.aria-expanded]="expanded()"
    [attr.aria-haspopup]="popup() ? 'menu' : null"
    [vecTooltip]="text()"
    vecTooltipKey="["
  ></button>`,
})
class Host {
  readonly text = signal('Show or hide');
  readonly expanded = signal(false);
  readonly popup = signal(false);
}

describe('VecTooltip', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const fixture = TestBed.createComponent(Host);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector(
      'button',
    ) as HTMLButtonElement;
    const settle = (ms = 0) => {
      vi.advanceTimersByTime(ms);
      fixture.detectChanges();
    };
    return {
      fixture,
      host: fixture.componentInstance,
      button,
      settle,
      pointer: (type: string, pointerType = 'mouse', on: Element = button) => {
        const event = new MouseEvent(type) as MouseEvent & {
          pointerType: string;
        };
        Object.defineProperty(event, 'pointerType', { value: pointerType });
        on.dispatchEvent(event);
        fixture.detectChanges();
      },
      keyboardFocus: (visible: boolean) => {
        const matches = Element.prototype.matches;
        vi.spyOn(button, 'matches').mockImplementation(function (
          this: Element,
          selector: string,
        ) {
          return selector === ':focus-visible'
            ? visible
            : matches.call(button, selector);
        });
        button.focus();
        fixture.detectChanges();
      },
      tooltip: () =>
        fixture.nativeElement.querySelector(
          '[role="tooltip"]',
        ) as HTMLElement | null,
    };
  }

  it('shows after the pointer rests, with the key, and describes the button', async () => {
    const { button, pointer, settle, tooltip, host } = await setup();
    pointer('pointerenter');
    settle(200);
    expect(tooltip()).toBeNull();
    settle(300);
    expect(tooltip()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Show or hide [',
    );
    expect(button.getAttribute('aria-describedby')).toBe(tooltip()?.id);
    host.text.set('Other');
    settle();
    expect(tooltip()?.textContent).toContain('Other');
  });

  it('stays while the pointer is on it, and goes when it leaves', async () => {
    const { button, pointer, settle, tooltip } = await setup();
    pointer('pointerenter');
    settle(500);
    pointer('pointerleave');
    pointer('pointerenter', 'mouse', tooltip() as Element);
    settle(1000);
    expect(tooltip()).not.toBeNull();
    pointer('pointerleave', 'mouse', tooltip() as Element);
    settle(200);
    expect(tooltip()).toBeNull();
    expect(button.hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows at once on keyboard focus; Escape puts it away', async () => {
    const { keyboardFocus, settle, tooltip, button } = await setup();
    keyboardFocus(true);
    expect(tooltip()).not.toBeNull();
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    settle();
    expect(tooltip()).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('keeps out of the way: focus by a click, a finger, a press, an open menu', async () => {
    const { host, keyboardFocus, pointer, settle, tooltip, button } =
      await setup();
    keyboardFocus(false);
    expect(tooltip()).toBeNull();
    pointer('pointerenter', 'touch');
    settle(500);
    expect(tooltip()).toBeNull();
    pointer('pointerenter');
    settle(500);
    expect(tooltip()).not.toBeNull();
    button.click();
    settle();
    expect(tooltip()).toBeNull();
    // A button that is expanded without a menu, as the one of the sidebar, still has it.
    host.expanded.set(true);
    settle();
    pointer('pointerenter');
    settle(500);
    expect(tooltip()).not.toBeNull();
    button.click();
    host.popup.set(true);
    settle();
    pointer('pointerenter');
    settle(500);
    expect(tooltip()).toBeNull();
  });
});
