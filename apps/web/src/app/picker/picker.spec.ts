// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import { type PickerOption, VecPicker } from './picker';

const OPTIONS: PickerOption[] = [
  { id: 'none', label: 'No priority' },
  { id: 'urgent', label: 'Urgent' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium', keywords: 'normal' },
  { id: 'low', label: 'Low' },
];

@Component({
  imports: [TuiRoot, VecPicker],
  template: `<tui-root>
    <vec-picker
      shortcut="P"
      zeroId="none"
      [emptyText]="text.empty"
      [label]="text.label"
      [placeholder]="text.placeholder"
      [options]="options"
      [value]="value()"
      (picked)="picked.push($event); value.set($event)"
    />
  </tui-root>`,
})
class Host {
  /** Texts a page would take from packages/i18n. */
  readonly text = {
    empty: 'Nothing found',
    label: 'Priority',
    placeholder: 'Set priority…',
  };
  readonly options = OPTIONS;
  readonly value = signal('medium');
  readonly picked: string[] = [];
}

async function setup() {
  TestBed.configureTestingModule({ providers: [provideTaiga()] });
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const trigger = fixture.nativeElement.querySelector(
    'vec-picker button',
  ) as HTMLButtonElement;
  const field = () =>
    document.querySelector<HTMLInputElement>('input[role="combobox"]');
  const options = () =>
    [...document.querySelectorAll('[role="option"]')].map((o) =>
      [o.querySelector('.content'), o.querySelector('.digit')]
        .map((part) => part?.textContent?.trim())
        .filter(Boolean)
        .join(' '),
    );
  const open = async () => {
    trigger.click();
    await fixture.whenStable();
    await vi.waitFor(() => expect(field()).not.toBeNull());
  };
  const key = async (k: string) => {
    field()?.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
    );
    await fixture.whenStable();
  };
  const type = async (text: string) => {
    const input = field();
    if (!input) throw new Error('no field');
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  return { fixture, trigger, field, options, open, key, type };
}

describe('VecPicker', () => {
  it('names the button by the property and its value, and says its key', async () => {
    const { trigger } = await setup();
    expect(trigger.getAttribute('aria-label')).toBe('Priority: Medium');
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('p');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens a combobox over a listbox, numbers the options and marks the chosen one', async () => {
    const { open, field, options, trigger } = await setup();
    await open();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    // The portal is a dialog named after the property, holding the combobox and the listbox.
    await vi.waitFor(() =>
      expect(
        document
          .querySelector('tui-dropdown[role="dialog"]')
          ?.getAttribute('aria-label'),
      ).toBe('Priority'),
    );
    expect(document.querySelectorAll('[role="listbox"]')).toHaveLength(1);
    expect(field()?.getAttribute('aria-label')).toBe('Set priority…');
    expect(options()).toEqual([
      'No priority 0',
      'Urgent 1',
      'High 2',
      'Medium 3',
      'Low 4',
    ]);
    expect(
      document
        .querySelector('[role="option"][aria-selected="true"]')
        ?.textContent?.trim(),
    ).toContain('Medium');
    // The active option starts on the chosen one.
    expect(field()?.getAttribute('aria-activedescendant')).toMatch(/-3$/);
  });

  it('takes an option by its digit', async () => {
    const { open, key, fixture } = await setup();
    await open();
    await key('1');
    expect(fixture.componentInstance.picked).toEqual(['urgent']);
    await open();
    await key('0');
    expect(fixture.componentInstance.picked).toEqual(['urgent', 'none']);
  });

  it('narrows by words and keywords; arrows move, Enter takes it', async () => {
    const { open, type, options, key, fixture } = await setup();
    await open();
    await type('norm');
    // While searching, digits are off: they are typed into the field.
    expect(options()).toEqual(['Medium']);
    await type('xyz');
    expect(document.querySelector('.empty')?.textContent?.trim()).toBe(
      'Nothing found',
    );
    // Cleared, the list starts again from the top: ↓ goes from "No priority" to "Urgent".
    await type('');
    await key('ArrowDown');
    await key('Enter');
    expect(fixture.componentInstance.picked).toEqual(['urgent']);
  });

  it('closes on Escape without choosing, and gives focus back to the button', async () => {
    const { open, key, trigger, fixture } = await setup();
    await open();
    await key('Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.componentInstance.picked).toEqual([]);
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('does not report the value already chosen', async () => {
    const { open, key, fixture } = await setup();
    await open();
    await key('3');
    expect(fixture.componentInstance.picked).toEqual([]);
  });

  it('shows the property name while nothing is chosen', async () => {
    const { trigger, fixture } = await setup();
    fixture.componentInstance.value.set('');
    await fixture.whenStable();
    expect(trigger.querySelector('.label_empty')?.textContent?.trim()).toBe(
      'Priority',
    );
    expect(trigger.getAttribute('aria-label')).toBe('Priority');
  });
});
