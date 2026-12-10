// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import angular from 'angular-eslint';
import { RuleTester } from 'eslint';
import { noHardcodedText } from './no-hardcoded-text.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const valid = [
  `<h1>{{ t('issues.title') }}</h1>`,
  `<p>{{ t('issues.created', { key: 'VX-1' }) }}</p>`,
  `<button [attr.aria-label]="t('common.save')">{{ t(open ? 'a.b' : 'c.d') }}</button>`,
  `<kbd>Ctrl</kbd> <kbd>Enter</kbd> <code>docker compose up</code>`,
  `<span>{{ key }}-1, …</span> <b>C</b> → ·`,
  `<span role="img" aria-label="Vectora OS">Vectora</span>`,
  `<input type="email" autocomplete="username" formControlName="title" />`,
  `<p [class]="'status_' + color">{{ kind === 'note' ? t('a.b') : name }}</p>`,
  `<ng-template [tuiDialogOptions]="{ label: t('issues.new'), size: 'm' }" />`,
].map((code) => ({ code, filename: 'page.html' }));

const invalid = [
  `<h1>Issues</h1>`,
  `@if (empty) { <p>Задач пока нет</p> }`,
  `<button aria-label="Close"></button>`,
  `<input placeholder="Search issues" />`,
  `<p>Created by {{ name }}</p>`,
  `<p>{{ open ? 'Close' : t('a.b') }}</p>`,
  `<p>{{ name ?? 'Nobody' }}</p>`,
  `<button [attr.aria-label]="'Select ' + key"></button>`,
  `<a [title]="busy ? ('Please wait') : ''"></a>`,
  `<ng-template [tuiDialogOptions]="{ label: 'New issue', size: 'm' }" />`,
].map((code) => ({
  code,
  filename: 'page.html',
  errors: [{ messageId: 'text' }],
}));

new RuleTester({
  languageOptions: { parser: angular.templateParser },
}).run('no-hardcoded-text', noHardcodedText, { valid, invalid });
