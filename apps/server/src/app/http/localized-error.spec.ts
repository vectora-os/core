// SPDX-License-Identifier: AGPL-3.0-only
import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import {
  ERROR_CODES,
  SetupRequest,
  UpdateProjectRequest,
  VALIDATION_CODES,
} from '@vectora-os/contracts';
import { hasMessage } from '@vectora-os/i18n';
import { apiError } from './api-error.js';
import { localizeError } from './localized-error.filter.js';
import { parseRequest, type Schema } from './parse-request.js';

function refusal(schema: Schema<unknown>, input: unknown): HttpException {
  try {
    parseRequest(schema, input);
  } catch (error) {
    if (error instanceof HttpException) return error;
  }
  throw new Error('not refused');
}

describe('API errors in the language of the request', () => {
  it('every code has a text', () => {
    for (const code of ERROR_CODES)
      expect(hasMessage(`error.${code}`)).toBe(true);
    for (const code of VALIDATION_CODES) {
      expect(hasMessage(`validation.${code}`)).toBe(true);
    }
  });

  it('keep the status, the code and the rest of the body', () => {
    const error = apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
      extra: { currentVersion: 4 },
    });
    expect(error.getResponse()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'VERSION_CONFLICT',
      message: 'Someone changed this meanwhile. Reload and try again.',
      currentVersion: 4,
    });
    const ru = localizeError(error, 'ru');
    expect(ru.getStatus()).toBe(409);
    expect(ru.getResponse()).toEqual({
      ...(error.getResponse() as object),
      message: 'Кто-то тем временем это изменил. Обновите и попробуйте снова.',
    });
    expect(localizeError(error, 'en')).toBe(error);
  });

  it('put parameters in place', () => {
    const error = apiError(HttpStatus.CONFLICT, 'PROJECT_KEY_TAKEN', {
      params: { key: 'VX' },
    });
    expect(error.message).toBe('Key VX is taken');
    expect(localizeError(error, 'uk').getResponse()).toMatchObject({
      message: 'Ключ VX уже зайнято',
      params: { key: 'VX' },
    });
  });

  it('without a code stay as they are', () => {
    for (const error of [
      new NotFoundException('Cannot GET /nope'),
      new HttpException({ code: 'toString', message: 'x' }, 400),
      new HttpException('text', 400),
    ]) {
      expect(localizeError(error, 'ru')).toBe(error);
    }
  });

  it('name each invalid field, never the value sent', () => {
    const error = refusal(SetupRequest, {
      setupCode: ' ',
      email: 'not-an-email',
      password: 'secret-pw',
    });
    const issues = (e: HttpException) =>
      (e.getResponse() as { issues: object[] }).issues;
    expect(issues(error)).toEqual([
      { path: 'setupCode', code: 'REQUIRED', message: 'Required' },
      {
        path: 'email',
        code: 'INVALID_EMAIL',
        message: 'Enter a valid email',
      },
      {
        path: 'password',
        code: 'TOO_SHORT',
        message: 'At least 12 characters',
        params: { count: 12 },
      },
    ]);
    expect(issues(localizeError(error, 'uk'))[2]).toMatchObject({
      path: 'password',
      message: 'Щонайменше 12 символів',
    });
    expect(JSON.stringify(error.getResponse())).not.toContain('secret-pw');
  });

  it("use the codes of the schemas' own checks", () => {
    expect(
      refusal(UpdateProjectRequest, { expectedVersion: 1 }).getResponse(),
    ).toMatchObject({
      issues: [{ code: 'NOTHING_TO_CHANGE', message: 'Nothing to change' }],
    });
  });

  it('say only that a value is wrong when there is no better reason', () => {
    expect(refusal(SetupRequest, 'nonsense').getResponse()).toMatchObject({
      issues: [{ path: '', code: 'INVALID' }],
    });
  });
});
