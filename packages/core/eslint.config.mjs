import tseslint from '@typescript-eslint/eslint-plugin';

export default [
  ...tseslint.configs['flat/recommended'],
  {
    files: ['src/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Les montants et les poids se calculent avec `dec` : un nombre à virgule lu dans un texte perd de la précision.
      'no-restricted-globals': ['error', { name: 'parseFloat', message: 'Utilisez dec() ou sumDecimals().' }],
    },
  },
];
