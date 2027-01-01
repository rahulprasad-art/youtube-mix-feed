'use strict';
const js = require('@eslint/js');
const globals = require('globals');

// Finds likely mistakes only. Formatting is left to Prettier.
const rules = {
  ...js.configs.recommended.rules,
  // Failures that are handled by doing nothing explain themselves in a comment.
  'no-empty': ['error', {allowEmptyCatch: true}],
  'no-unused-vars': ['error', {caughtErrors: 'none', ignoreRestSiblings: true, argsIgnorePattern: '^_'}],
  eqeqeq: ['error', 'always', {null: 'ignore'}],
  'no-var': 'error',
  // Names typed by the user are checked for control characters on purpose.
  'no-control-regex': 'off',
  // The extension never builds code or markup from text.
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
};

module.exports = [
  {ignores: ['node_modules/', 'web-ext-artifacts/']},
  {
    files: ['extension/**/*.js'],
    // Plain scripts that also work with require() in the tests.
    languageOptions: {ecmaVersion: 2024, sourceType: 'script', globals: {...globals.browser, ...globals.webextensions, module: 'readonly', require: 'readonly'}},
    rules,
  },
  {
    files: ['tests/**/*.js', '*.js'],
    languageOptions: {ecmaVersion: 2024, sourceType: 'commonjs', globals: globals.node},
    rules,
  },
];
