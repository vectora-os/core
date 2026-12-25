// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import {
  FilterFinder,
  type FilterGroup,
  type FilterToggle,
} from './filter-finder';

const GROUPS: FilterGroup[] = [
  {
    id: 'status',
    name: 'Status',
    options: [
      { id: 's1', label: 'Todo', icon: '@tui.circle', count: 7 },
      { id: 's2', label: 'Done', icon: '@tui.circle', count: 0 },
    ],
  },
  {
    id: 'priority',
    name: 'Priority',
    options: [
      { id: 'urgent', label: 'Urgent', priority: 'urgent', count: 2 },
      { id: 'low', label: 'Low', priority: 'low', count: 0 },
    ],
  },
  // Counts are not known everywhere.
  { id: 'creator', name: 'Created by', options: [{ id: 'me', label: 'Me' }] },
];

@Component({
  imports: [FilterFinder, TuiRoot],
  template: `<tui-root
    ><vec-filter-finder
      [groups]="groups"
      [selected]="selected()"
      (toggled)="toggled.push($event)"
  /></tui-root>`,
})
class Host {
  readonly groups = GROUPS;
  readonly selected = signal<Record<string, readonly string[]>>({});
  readonly toggled: FilterToggle[] = [];
  readonly finder = viewChild.required(FilterFinder);
}

async function setup(selected: Record<string, readonly string[]> = {}) {
  TestBed.configureTestingModule({ providers: [provideTaiga()] });
  const fixture = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  host.selected.set(selected);
  await fixture.whenStable();
  host.finder().openMenu();
  await fixture.whenStable();
  const field = () =>
    document.querySelector<HTMLInputElement>('tui-dropdown [role="combobox"]');
  const press = async (key: string) => {
    field()?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
    await fixture.whenStable();
  };
  const type = async (text: string) => {
    const input = field();
    if (!input) throw new Error('the list is closed');
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  const options = () => [
    ...document.querySelectorAll<HTMLElement>('tui-dropdown [role="option"]'),
  ];
  const labels = () =>
    options().map((o) => o.textContent?.replace(/\s+/g, ' ').trim());
  return { fixture, host, field, press, type, options, labels };
}

describe('FilterFinder', () => {
  it('opens with its field focused and the values that would show something', async () => {
    const { field, labels, type } = await setup({ priority: ['low'] });
    expect(document.activeElement).toBe(field());
    // "Low" shows nothing now, but it is chosen: it has to be there to give it up.
    expect(labels()).toEqual([
      'Status›Todo7',
      'Priority›Urgent2',
      'Priority›Low0',
      'Created by›Me',
    ]);
    await type('done');
    expect(labels()).toEqual(['Status›Done0']);
    await type('prio ur');
    expect(labels()).toEqual(['Priority›Urgent2']);
    await type('zzz');
    expect(labels()).toEqual([]);
    expect(document.querySelector('tui-dropdown')?.textContent).toContain(
      'Nothing found',
    );
  });

  it('chooses with the arrows and Enter, or a press, and stays open', async () => {
    const { host, field, press, options } = await setup({ status: ['s1'] });
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    await press('ArrowDown');
    expect(field()?.getAttribute('aria-activedescendant')).toBe(
      options()[1]?.id,
    );
    await press('Enter');
    await press('ArrowUp');
    await press('ArrowUp');
    await press('Enter');
    options()[0]?.click();
    expect(host.toggled).toEqual([
      { filter: 'priority', value: 'urgent' },
      { filter: 'creator', value: 'me' },
      { filter: 'status', value: 's1' },
    ]);
    expect(field()).not.toBeNull();
  });
});
