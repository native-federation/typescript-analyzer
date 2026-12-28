import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const CORE_FOR_TYPES_ONLY = 'Import only types from core, so this package never loads it.';

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'all', argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
      'no-unused-expressions': 'error',
      'no-duplicate-imports': 'error',
      'prefer-const': 'error',
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.spec.ts', 'src/**/__test-helpers__/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@softarc/native-federation(/|$)',
              allowTypeImports: true,
              message: CORE_FOR_TYPES_ONLY,
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'ImportExpression:matches([source.value=/^@softarc.native-federation/], [source.type!="Literal"])',
          message: CORE_FOR_TYPES_ONLY,
        },
      ],
    },
  },
];
