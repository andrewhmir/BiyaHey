import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.wrangler/**',
      '**/*.tsbuildinfo',
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      // Route registrars are wired before their bodies land; an underscore-prefixed
      // parameter also marks an intentionally unused callback argument.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
