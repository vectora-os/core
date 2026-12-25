// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  type ComponentRef,
  DestroyRef,
  Directive,
  ElementRef,
  ViewContainerRef,
  afterRenderEffect,
  inject,
  input,
  inputBinding,
  signal,
} from '@angular/core';

/** The pointer rests this long before the tooltip shows. */
const SHOW_DELAY_MS = 400;
/** Long enough to move the pointer from the button onto the tooltip. */
const HIDE_DELAY_MS = 150;
/** Between the button and the tooltip, and between the tooltip and the edge of the window. */
const GAP_PX = 6;

let ids = 0;

/** The box of a {@link VecTooltip}: in the top layer, so nothing on the page cuts it off. */
@Component({
  selector: 'vec-tooltip-box',
  template: `{{ text() }}
    @if (shortcut(); as key) {
      <kbd class="key">{{ key }}</kbd>
    }`,
  styleUrl: './tooltip.css',
  host: {
    popover: 'manual',
    role: 'tooltip',
    '[id]': 'id',
    '[style.inset-block-start.px]': 'top()',
    '[style.inset-inline-start.px]': 'start()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VecTooltipBox {
  readonly id = `vec-tooltip-${ids++}`;
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly text = input.required<string>();
  readonly shortcut = input<string>();
  readonly anchor = input.required<HTMLElement>();
  protected readonly top = signal(0);
  protected readonly start = signal(0);

  constructor() {
    afterRenderEffect(() => {
      // Placed again when its text changes while it is open.
      this.text();
      this.shortcut();
      const { element } = this;
      if (!element.isConnected) return;
      // jsdom has no popovers.
      if (element.showPopover && !element.matches(':popover-open')) {
        element.showPopover();
      }
      const root = element.ownerDocument.documentElement;
      const at = this.anchor().getBoundingClientRect();
      const { width, height } = element.getBoundingClientRect();
      const below = at.bottom + GAP_PX;
      this.top.set(
        below + height + GAP_PX <= root.clientHeight
          ? below
          : Math.max(GAP_PX, at.top - GAP_PX - height),
      );
      const middle = at.left + (at.width - width) / 2;
      const last = root.clientWidth - width - GAP_PX;
      this.start.set(Math.max(GAP_PX, Math.min(middle, last)));
    });
  }
}

/**
 * Names a button that shows only an icon, with its key (docs/ux.md §1). Unlike `title` it also shows on
 * keyboard focus, stays while the pointer is on it, and Escape puts it away (WCAG 1.4.13). The button
 * keeps its own `aria-label`: this is a help for the eyes, and a description for screen readers.
 */
@Directive({
  selector: '[vecTooltip]',
  host: {
    '[attr.aria-describedby]': 'describedBy()',
    '(pointerenter)': 'onEnter($event)',
    '(pointerleave)': 'hideSoon()',
    '(pointerdown)': 'hide()',
    '(click)': 'hide()',
    '(focus)': 'onFocus()',
    '(blur)': 'hide()',
    '(document:keydown.escape)': 'hide()',
  },
})
export class VecTooltip {
  readonly vecTooltip = input.required<string>();
  readonly vecTooltipKey = input<string>();

  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly container = inject(ViewContainerRef);
  private readonly box = signal<ComponentRef<VecTooltipBox> | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected describedBy(): string | null {
    return this.box()?.instance.id ?? null;
  }

  protected onEnter(event: PointerEvent): void {
    // A finger presses; there is nothing to hover with.
    if (event.pointerType === 'touch') return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.show(), SHOW_DELAY_MS);
  }

  /** Only for the keyboard: after a click the pointer is there already. */
  protected onFocus(): void {
    if (this.host.matches(':focus-visible')) this.show();
  }

  protected hideSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), HIDE_DELAY_MS);
  }

  protected hide(): void {
    clearTimeout(this.timer);
    this.box()?.destroy();
    this.box.set(null);
  }

  private show(): void {
    clearTimeout(this.timer);
    // With the menu of the button open the tooltip would lie over it.
    const menuOpen =
      this.host.hasAttribute('aria-haspopup') &&
      this.host.getAttribute('aria-expanded') === 'true';
    if (this.box() || menuOpen) return;
    const box = this.container.createComponent(VecTooltipBox, {
      bindings: [
        inputBinding('text', this.vecTooltip),
        inputBinding('shortcut', this.vecTooltipKey),
        inputBinding('anchor', () => this.host),
      ],
    });
    const { element } = box.instance;
    element.addEventListener('pointerenter', () => clearTimeout(this.timer));
    element.addEventListener('pointerleave', () => this.hideSoon());
    this.box.set(box);
  }
}
