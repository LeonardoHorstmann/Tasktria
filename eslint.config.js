import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', 'apps/android/android/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['tests/**/*.mjs'], languageOptions: { globals: { process: 'readonly' } } },
];
