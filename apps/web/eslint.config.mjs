// SPDX-License-Identifier: AGPL-3.0-only
import i18n from '../../tools/i18n/no-hardcoded-text.mjs';
import nx from '@nx/eslint-plugin';
import playwright from 'eslint-plugin-playwright';
import baseConfig from '../../eslint.config.mjs';

const eslintConfig = [
  ...nx.configs['flat/angular'],
  ...nx.configs['flat/angular-template'],
  ...baseConfig,
  {
    files: ['**/*.ts'],
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        {
          type: 'attribute',
          prefix: 'vec',
          style: 'camelCase',
        },
      ],
      '@angular-eslint/component-selector': [
        'error',
        {
          type: 'element',
          prefix: 'vec',
          style: 'kebab-case',
        },
      ],
    },
  },
  {
    // Templates, inline ones too: every text comes from packages/i18n (VX-152).
    files: ['**/*.html'],
    plugins: { i18n },
    rules: { 'i18n/no-hardcoded-text': 'error' },
  },
  {
    // E2E smoke (Playwright) against the compose stack.
    ...playwright.configs['flat/recommended'],
    files: ['e2e/**/*.ts'],
  },
];

export default eslintConfig;
