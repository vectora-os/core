// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PendingTasks,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TuiValidationError } from '@taiga-ui/cdk';
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { DocumentLink } from '@vectora-os/contracts';
import { errorCode, errorMessage } from '../auth/error-message';
import { I18n } from '../i18n/i18n';
import { STATUS_ICON } from '../issues/issue-display';
import { IdempotentAttempt } from '../projects/projects.api';
import { DocumentsApi } from './documents.api';

/**
 * What a document and issues have to do with each other (VX-16): on a document, the issues it is
 * linked to; on an issue, its documents. Members link by key (`L` on the page goes there) and unlink.
 */
@Component({
  selector: 'vec-document-links',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiTextfield,
  ],
  template: `
    <section class="panel panel_padded" aria-labelledby="links-title">
      <h2 class="section-title" id="links-title">
        {{ onDocument() ? t('issues.title') : t('nav.documents') }}
      </h2>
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
      @if (canEdit()) {
        <form class="add" novalidate [formGroup]="form" (ngSubmit)="add()">
          <label class="field add-field add-field_key" tuiLabel>
            <span class="picker-label"
              >{{ onDocument() ? t('relations.issue') : t('document.page') }}
              <kbd aria-hidden="true">L</kbd></span
            >
            <tui-textfield>
              <input
                aria-describedby="link-error"
                aria-keyshortcuts="l"
                autocomplete="off"
                formControlName="link"
                tuiInput
                [placeholder]="placeholder()"
              />
            </tui-textfield>
            <tui-error formControlName="link" id="link-error" />
          </label>
          <button
            appearance="secondary"
            class="add-button"
            size="m"
            tuiButton
            type="submit"
            [loading]="adding()"
          >
            {{ t('links.link') }}
          </button>
        </form>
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
  protected readonly placeholder = computed(
    () => `${this.projectKey()}-${this.onDocument() ? '12' : 'DOC-7'}`,
  );
  protected readonly statusIcon = STATUS_ICON;
  protected readonly links = signal<DocumentLink[]>([]);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly removing = signal<string | null>(null);
  protected readonly announcement = signal('');
  protected readonly form = new FormGroup({
    link: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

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

  /** `L` on the page: straight to the key field. */
  focusAdd(): void {
    this.host
      .querySelector<HTMLInputElement>('input[formcontrolname="link"]')
      ?.focus();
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

  protected add(): void {
    this.pending.run(() => this.runAdd());
  }

  private async runAdd(): Promise<void> {
    if (this.adding()) return;
    const typed = this.form.controls.link.value.trim();
    const onDocument = this.onDocument();
    if (!typed) {
      this.refuse(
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
      this.form.controls.link.setValue('');
      this.announcement.set(
        this.t('links.linked', { key: this.other(added).key }),
      );
      await this.load();
      this.focusAdd();
    } catch (error) {
      const key = typed.toUpperCase();
      this.refuse(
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

  /** The field is marked invalid until the next edit, and its message is read with it. */
  private refuse(message: string): void {
    const field = this.form.controls.link;
    // tui-error shows the message of a TuiValidationError as it is.
    field.setErrors({ refused: new TuiValidationError(message) });
    field.markAsTouched();
    this.focusAdd();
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
      this.focusAdd();
    }
  }
}
