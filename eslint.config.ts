import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fixupPluginRules } from '@eslint/compat';
import eslint from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

import {
  dependencyDirectories,
  generatedDirectories,
  generatedFiles,
} from './tests/scripts/lint-ignores.mjs';

const tsconfigRootDir = path.dirname(fileURLToPath(import.meta.url));

export default tseslint.config(
  {
    ignores: [
      ...[...dependencyDirectories, ...generatedDirectories].map(
        (directory) => `**/${directory}/**`
      ),
      ...generatedFiles,
      '**/*.tsbuildinfo',
    ],
  },
  // Base ESLint recommended rules
  eslint.configs.recommended,
  // TypeScript ESLint recommended rules
  ...tseslint.configs.recommended,
  {
    plugins: { 'simple-import-sort': simpleImportSort },
    rules: {
      'prefer-const': 'error',
      'no-var': 'error',
      'simple-import-sort/imports': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'TSInterfaceDeclaration:not(TSModuleDeclaration TSInterfaceDeclaration)',
          message: 'Use a type alias unless augmenting a module.',
        },
        {
          selector: 'FunctionDeclaration[generator=false]',
          message:
            'Use a const arrow function instead of a function declaration.',
        },
        {
          // Methods and accessors also contain FunctionExpression nodes.
          selector:
            'FunctionExpression[generator=false]:not(MethodDefinition > FunctionExpression, Property[method=true] > FunctionExpression, Property[kind!="init"] > FunctionExpression)',
          message: 'Use an arrow function instead of a function expression.',
        },
      ],
    },
  },
  // Configuration for CommonJS files
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        module: 'readonly',
        console: 'readonly',
        require: 'readonly',
        process: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  // Configuration for ES Module files
  {
    files: ['**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
      },
    },
  },
  {
    files: ['gcalservice/**/*.mjs'],
    languageOptions: {
      globals: {
        Headers: 'readonly',
        AbortSignal: 'readonly',
        Buffer: 'readonly',
        Response: 'readonly',
        URL: 'readonly',
      },
    },
  },
  // Next.js config files need special handling
  {
    files: ['next.config.mjs'],
    rules: {
      '@typescript-eslint/no-unused-expressions': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
    },
  },
  // Configuration for JavaScript files
  {
    files: ['**/*.js', '**/*.jsx'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
      },
    },
  },
  // React plugin configuration for JSX/TSX files
  {
    files: ['**/*.jsx', '**/*.tsx'],
    plugins: {
      react: fixupPluginRules(react),
      'react-hooks': reactHooks,
      'jsx-a11y': fixupPluginRules(jsxA11y),
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      // Next.js uses React 17+ automatic JSX runtime, so React doesn't need to be in scope
      'react/react-in-jsx-scope': 'off',
      // TypeScript handles prop types validation
      'react/prop-types': 'off',
    },
  },
  // Custom configuration for TypeScript files
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir,
      },
      globals: {
        process: 'readonly',
        console: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/prefer-nullish-coalescing': [
        'error',
        { ignorePrimitives: { string: true } },
      ],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/prefer-optional-chain': 'error',

      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'all',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'separate-type-imports',
        },
      ],
      '@typescript-eslint/no-unused-expressions': 'off',
    },
  },
  {
    files: [
      'src/**/*.{js,jsx,ts,tsx}',
      'gcalservice/**/*.{js,mjs,ts,tsx}',
      'tests/**/*.{js,mjs,ts,tsx}',
      'prisma/**/*.ts',
    ],
    ignores: [
      'src/pages/**',
      'src/middleware.*',
      'tests/unit/__mocks__/**',
      'tests/scripts/lint-summary.mjs',
    ],
    rules: {
      'no-restricted-exports': [
        'error',
        {
          restrictDefaultExports: {
            direct: true,
            named: true,
            defaultFrom: true,
            namedFrom: true,
            namespaceFrom: true,
          },
        },
      ],
    },
  },
  {
    files: ['gcalservice/**/*.ts'],
    languageOptions: {
      parserOptions: { project: './gcalservice/tsconfig.check.json' },
    },
  }
);
