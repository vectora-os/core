// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { VecBulkBar } from './bulk-bar';
import { VecList, VecListPrimary, VecListRow } from './list';

@Component({
  imports: [VecList, VecListRow, VecListPrimary, VecBulkBar],
  template: `
    <input class="search" />
    <ul vecList #list="vecList">
      @for (id of ids(); track id) {
        <li [vecListRow]="id">
          <input
            type="checkbox"
            tabindex="-1"
            [checked]="list.isSelected(id)"
            (click)="list.toggle(id, $event.shiftKey)"
          />
          <a vecListPrimary href="#">{{ id }}</a>
        </li>
      }
    </ul>
    <vec-bulk-bar
      clearLabel="Clear"
      label="Selection"
      [count]="list.selected().length"
      [countLabel]="list.selected().length + ' selected'"
      (cleared)="list.clear()"
    >
      <button type="button">Act</button>
    </vec-bulk-bar>
  `,
})
class Host {
  readonly ids = signal(['a', 'b', 'c']);
  readonly list = viewChild.required(VecList);
}

async function render() {
  const fixture = TestBed.createComponent(Host);
  document.body.append(fixture.nativeElement);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const link = (id: string) =>
    [...root.querySelectorAll<HTMLAnchorElement>('a')].find(
      (a) => a.textContent === id,
    )!;
  const press = async (code: string, init: KeyboardEventInit = {}) => {
    const target = (document.activeElement ?? root) as HTMLElement;
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        code,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
    await fixture.whenStable();
  };
  return { fixture, root, link, press, host: fixture.componentInstance };
}

describe('VecList', () => {
  afterEach(() => document.body.replaceChildren());

  it('keeps exactly one row in the tab order', async () => {
    const { link } = await render();
    expect([link('a'), link('b'), link('c')].map((a) => a.tabIndex)).toEqual([
      0, -1, -1,
    ]);
  });

  it('moves with j/k, the arrows, Home and End, and stops at the ends', async () => {
    const { link, press } = await render();
    link('a').focus();
    await press('KeyJ');
    expect(document.activeElement).toBe(link('b'));
    await press('ArrowDown');
    await press('ArrowDown');
    expect(document.activeElement).toBe(link('c'));
    await press('KeyK');
    expect(document.activeElement).toBe(link('b'));
    await press('Home');
    expect(document.activeElement).toBe(link('a'));
    await press('End');
    expect(document.activeElement).toBe(link('c'));
    expect(link('c').tabIndex).toBe(0);
    expect(link('a').tabIndex).toBe(-1);
  });

  it('selects with x, extends with Shift and clears with Escape', async () => {
    const { link, press, host, root } = await render();
    link('a').focus();
    await press('KeyX');
    expect(host.list().selected()).toEqual(['a']);
    await press('ArrowDown', { shiftKey: true });
    await press('ArrowDown', { shiftKey: true });
    expect(host.list().selected()).toEqual(['a', 'b', 'c']);
    expect(root.querySelector('[role="region"]')?.textContent).toContain(
      '3 selected',
    );
    await press('Escape', { key: 'Escape' });
    expect(host.list().selected()).toEqual([]);
    expect(root.querySelector('[role="region"]')).toBeNull();
  });

  it('selects a range with Shift+click on the boxes', async () => {
    const { root, host, fixture } = await render();
    const boxes = root.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    boxes[0].click();
    boxes[2].dispatchEvent(
      new MouseEvent('click', { shiftKey: true, bubbles: true }),
    );
    await fixture.whenStable();
    expect(host.list().selected()).toEqual(['a', 'b', 'c']);
    expect([...boxes].map((b) => b.checked)).toEqual([true, true, true]);
  });

  it('ignores its keys while the user types and with modifiers', async () => {
    const { root, link, press, host } = await render();
    link('a').focus();
    await press('KeyJ', { ctrlKey: true });
    expect(document.activeElement).toBe(link('a'));
    root.querySelector<HTMLInputElement>('.search')?.focus();
    await press('KeyX');
    expect(host.list().selected()).toEqual([]);
  });

  it('clears from the selection bar with Escape', async () => {
    const { link, press, host, root } = await render();
    link('a').focus();
    await press('KeyX');
    root.querySelector<HTMLButtonElement>('[role="region"] button')?.focus();
    await press('Escape', { key: 'Escape' });
    expect(host.list().selected()).toEqual([]);
  });

  it('forgets rows that leave the list', async () => {
    const { link, press, host, fixture } = await render();
    link('b').focus();
    await press('KeyX');
    host.ids.set(['a', 'c']);
    await fixture.whenStable();
    expect(host.list().selected()).toEqual([]);
    expect(host.list().active()).toBe('a');
  });
});
