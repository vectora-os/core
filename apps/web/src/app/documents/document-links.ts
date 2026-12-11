// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  PendingTasks,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import type { DocumentLink } from '@vectora-os/contracts';
import { errorCode, errorMessage } from '../auth/error-message';
import { I18n } from '../i18n/i18n';
import { STATUS_ICON } from '../issues/issue-display';
import { IssuesApi } from '../issues/issues.api';
import { LinkPicker } from '../issues/link-picker';
import { IdempotentAttempt } from '../projects/projects.api';
import { DocumentsApi } from './documents.api';

/**
 * What a document and issues have to do with each other (VX-16): on a document, the issues it is
 * linked to; on an issue, its documents. Members link by words of the
 * title or the key (`L` on the page) and unlink.
 */
@Component({
  selector: 'vec-document-links',
  imports: [LinkPicker, RouterLink, TuiButton, TuiIcon],
  template: `
    <section class="block" aria-labelledby="links-title">
      <div class="block-head">
        <h2 class="block-title" id="links-title">
          {{ onDocument() ? t('issues.title') : t('nav.documents') }}
        </h2>
        @if (canEdit()) {
          <button
            appearance="flat-grayscale"
            aria-keyshortcuts="l"
            class="add-toggle"
            iconStart="@tui.plus"
            size="xs"
            tuiIconButton
            type="button"
            [attr.aria-expanded]="open()"
            [attr.aria-label]="addLabel()"
            [attr.title]="t('links.shortcut', { name: addLabel(), key: 'L' })"
            (click)="toggle()"
          ></button>
        }
      </div>
      @if (loadError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      } @else if (links().length === 0) {
        <p class="text">
          {{ onDocument() ? t('links.noIssues') : t('links.noDocuments') }}
        </p>
      } @else {
        <ul class="relations">
          @for (link of links(); track link.id) {
            <li class="relation">
              @if (onDocument()) {
                <tui-icon
                  class="status-icon"
                  [class]="'status_' + link.issue.status.color"
                  [icon]="statusIcon[link.issue.status.type]"
                />
                <span class="visually-hidden">{{
                  link.issue.status.name
                }}</span>
              }
              <a class="relation-link" [routerLink]="path(link)"
                ><span class="key">{{ other(link).key }}</span
                >&ngsp;<span class="relation-title">{{
                  other(link).title
                }}</span></a
              >
              @if (canEdit()) {
                <button
                  appearance="flat-grayscale"
                  class="remove"
                  iconStart="@tui.x"
                  size="xs"
                  tuiIconButton
                  type="button"
                  [attr.aria-label]="
                    t('links.unlink', { key: other(link).key })
                  "
                  [disabled]="removing() === link.id"
                  (click)="remove(link)"
                ></button>
              }
            </li>
          }
        </ul>
      }
      @if (canEdit() && open()) {
        <vec-link-picker
          errorId="link-error"
          [busy]="adding()"
          [label]="onDocument() ? t('relations.issue') : t('document.page')"
          [placeholder]="
            t(onDocument() ? 'links.findIssue' : 'links.findDocument', {
              key: sampleKey(),
            })
          "
          [search]="search"
          [submitLabel]="t('links.link')"
          (chosen)="add($event)"
          (closed)="close()"
        />
      }
      <span class="visually-hidden" aria-live="polite">{{
        announcement()
      }}</span>
    </section>
  `,
  styleUrls: [
    '../projects/projects.less',
    '../issues/issues.less',
    '../issues/issue-relations.less',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentLinks {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(DocumentsApi);
  private readonly issues = inject(IssuesApi);
  private readonly injector = inject(Injector);
  private readonly picker = viewChild(LinkPicker);
  private readonly pending = inject(PendingTasks);
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly addAttempt = new IdempotentAttempt();
  private readonly removeAttempt = new IdempotentAttempt();

  /** What the page is about. */
  readonly on = input.required<'document' | 'issue'>();
  /** Its id, stable across changes of its key. */
  readonly subjectId = input.required<string>();
  readonly projectKey = input.required<string>();
  readonly canEdit = input(false);

  protected readonly onDocument = computed(() => this.on() === 'document');
  protected readonly sampleKey = computed(
    () => `${this.projectKey()}-${this.onDocument() ? '12' : 'DOC-7'}`,
  );
  protected readonly statusIcon = STATUS_ICON;
  protected readonly links = signal<DocumentLink[]>([]);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly removing = signal<string | null>(null);
  protected readonly announcement = signal('');
  protected readonly open = signal(false);
  protected readonly addLabel = computed(() =>
    this.t(this.onDocument() ? 'links.addIssue' : 'links.addDocument'),
  );

  /** What can be linked: in this project, and not linked yet. */
  protected readonly search = async (text: string) => {
    const project = [this.projectKey()];
    const found = this.onDocument()
      ? (await this.issues.listAll({ project }, undefined, text)).issues
      : (await this.api.listAll({ project, deleted: false }, undefined, text))
          .documents;
    const linked = new Set(this.links().map((link) => this.other(link).key));
    return found.filter((f) => !linked.has(f.key));
  };

  constructor() {
    effect(() => {
      const id = this.subjectId();
      untracked(() => {
        this.links.set([]);
        this.pending.run(() => this.load(id));
      });
    });
  }

  protected other(link: DocumentLink): { key: string; title: string } {
    return this.onDocument() ? link.issue : link.document;
  }

  protected path(link: DocumentLink): string[] {
    return [this.onDocument() ? '/issues' : '/documents', this.other(link).key];
  }

  /** `L` on the page: opens the form, at its field. */
  focusAdd(): void {
    this.open.set(true);
    afterNextRender(() => this.picker()?.focus(), { injector: this.injector });
  }

  protected toggle(): void {
    if (this.open()) this.close();
    else this.focusAdd();
  }

  protected close(): void {
    this.open.set(false);
    this.focusToggle();
  }

  private focusToggle(): void {
    this.host.querySelector<HTMLButtonElement>('.add-toggle')?.focus();
  }

  private async load(id = this.subjectId()): Promise<void> {
    try {
      const links = await (this.onDocument()
        ? this.api.issuesOf(id)
        : this.api.documentsOf(id));
      if (id !== this.subjectId()) return;
      this.links.set(links);
      this.loadError.set(null);
    } catch (error) {
      if (id !== this.subjectId()) return;
      this.loadError.set(
        errorMessage(this.t, error, this.t('links.loadFailed')),
      );
    }
  }

  protected add(typed: string): void {
    this.pending.run(() => this.runAdd(typed));
  }

  private async runAdd(typed: string): Promise<void> {
    if (this.adding()) return;
    const onDocument = this.onDocument();
    if (!typed) {
      this.picker()?.refuse(
        this.t(onDocument ? 'relations.enterKey' : 'links.enterDocument'),
      );
      return;
    }
    const [document, issue] = onDocument
      ? [this.subjectId(), typed]
      : [typed, this.subjectId()];
    this.adding.set(true);
    try {
      const added = await this.api.link(
        document,
        { issue },
        this.addAttempt.keyFor({ document, issue }),
      );
      this.addAttempt.done();
      this.announcement.set(
        this.t('links.linked', { key: this.other(added).key }),
      );
      await this.load();
      this.picker()?.clear();
    } catch (error) {
      const key = typed.toUpperCase();
      this.picker()?.refuse(
        error instanceof HttpErrorResponse && error.status === 404
          ? onDocument
            ? this.t('relations.noIssue', { key })
            : this.t('links.noDocument', { key })
          : errorMessage(this.t, error, this.t('links.addFailed')),
      );
    } finally {
      this.adding.set(false);
    }
  }

  protected remove(link: DocumentLink): void {
    this.pending.run(() => this.runRemove(link));
  }

  private async runRemove(link: DocumentLink): Promise<void> {
    if (this.removing()) return;
    const { id, version } = link;
    this.removing.set(id);
    try {
      await this.api.unlink(
        link.document.id,
        id,
        version,
        this.removeAttempt.keyFor({ id, version }),
      );
      this.removeAttempt.done();
      this.announcement.set(
        this.t('links.unlinked', { key: this.other(link).key }),
      );
    } catch (error) {
      // Someone unlinked it meanwhile: the reload shows what is true now.
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      this.announcement.set(
        status === 404 || errorCode(error) === 'VERSION_CONFLICT'
          ? this.t('links.changed')
          : errorMessage(this.t, error, this.t('links.removeFailed')),
      );
    } finally {
      this.removing.set(null);
      await this.load();
      this.focusToggle();
    }
  }
}
