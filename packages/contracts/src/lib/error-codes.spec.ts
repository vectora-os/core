// SPDX-License-Identifier: Apache-2.0
import { ERROR_CODES, VALIDATION_CODES } from './error-codes.js';
import { MUTATION_ERROR_CODES } from './projects.js';

describe('error codes', () => {
  it('are unique and cover the refusals of mutations', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    expect(new Set(VALIDATION_CODES).size).toBe(VALIDATION_CODES.length);
    expect(ERROR_CODES).toEqual(
      expect.arrayContaining([...MUTATION_ERROR_CODES]),
    );
  });
});
