// Flat config (ESLint 9/10). typescript-eslint provides the TS parser + rules;
// eslint-config-prettier disables stylistic rules that would fight Prettier.
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: ['cdk.out/**', 'node_modules/**', 'dist/**', '**/*.js', '**/*.d.ts'],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      // Producers/consumers intentionally use console only via Powertools Logger;
      // flag stray console usage so structured logging is the single path.
      'no-console': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
    },
  },
  prettier,
);
