// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // Un écran affiche et demande ; les échanges avec le serveur vivent dans src/services ou dans le « store » du domaine.
    files: ['src/app/**/*.{ts,tsx}', 'src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['**/lib/supabase', '@supabase/*'], message: 'Passez par src/services ou par le store du domaine.' }] }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
]);
