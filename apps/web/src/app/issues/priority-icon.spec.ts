// SPDX-License-Identifier: AGPL-3.0-only
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IssuePriority } from '@vectora-os/contracts';
import { PriorityIcon } from './priority-icon';

@Component({
  imports: [PriorityIcon],
  template: `<vec-priority-icon
    class="priority-icon"
    [priority]="priority()"
  />`,
})
class Host {
  readonly priority = signal<IssuePriority>('none');
}

function render(priority: IssuePriority) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.priority.set(priority);
  fixture.detectChanges();
  return fixture.nativeElement.querySelector(
    'vec-priority-icon',
  ) as HTMLElement;
}

describe('PriorityIcon', () => {
  it('fills as many of the three bars as the priority is high', () => {
    for (const [priority, filled] of [
      ['high', 3],
      ['medium', 2],
      ['low', 1],
    ] as const) {
      const icon = render(priority);
      expect(icon.querySelectorAll('rect')).toHaveLength(3);
      expect(icon.querySelectorAll('rect:not(.off)')).toHaveLength(filled);
    }
  });

  it('draws urgent as a square with "!", and none as faint dashes', () => {
    expect(render('urgent').querySelectorAll('path')).toHaveLength(1);
    const none = render('none');
    expect(none.querySelectorAll('rect.off')).toHaveLength(3);
  });

  it('takes its colour from the priority, keeps the classes it is given, and hides from readers', () => {
    const icon = render('high');
    expect(icon.classList).toContain('priority_high');
    expect(icon.classList).toContain('priority-icon');
    expect(icon.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
