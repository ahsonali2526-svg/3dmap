// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/.vitest/**',
      '**/playwright-report/**',
      '**/test-results/**',
      'packages/db/migrations/**',
      'data/**',
    ],
  },

  js.configs.recommended,

  // Type-aware rules for every TypeScript file in the repo.
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
      // Escape hatches are not allowed: fix the type instead.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true, 'ts-nocheck': true },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },

  // Node programs.
  {
    files: [
      'apps/api/**/*.ts',
      'apps/worker/**/*.ts',
      'packages/db/**/*.ts',
      'e2e/**/*.ts',
      '**/*.config.{ts,mts,mjs,js}',
    ],
    languageOptions: { globals: { ...globals.node } },
  },

  // Command-line entry points report to the terminal.
  {
    files: ['packages/db/src/cli/**/*.ts'],
    rules: { 'no-console': 'off' },
  },

  // Browser code.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: { ...globals.browser } },
  },

  // The map engine. CesiumJS's typings declare interchangeable classes
  // (terrain providers, imagery providers, lights) as unrelated to the base
  // class their properties are typed with, so assigning one is always
  // reported as "not created by its constructor". The assignments are the
  // documented way to use the library; TypeScript still checks their shape.
  {
    files: ['apps/web/src/engine/**/*.ts'],
    rules: { '@typescript-eslint/no-unsafe-class-instance-assignment': 'off' },
  },

  // Plain JS config files are not part of a TS project.
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },

  prettier,
);
