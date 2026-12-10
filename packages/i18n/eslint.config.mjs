// SPDX-License-Identifier: AGPL-3.0-only
import baseConfig from '../../eslint.config.mjs';

const eslintConfig = [
  ...baseConfig,
  {
    ignores: ['**/out-tsc'],
  },
];

export default eslintConfig;
