import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'release/**', 'temp_test*/**', 'server/config/**', 'bin/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,jsx}'],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^React$' }]
    }
  },
  {
    files: ['server/**/*.{js,mjs}', 'scripts/**/*.{js,mjs}', 'packaging/**/*.mjs', '*.config.js'],
    languageOptions: { globals: globals.nodeBuiltin }
  },
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } }
    }
  }
];
