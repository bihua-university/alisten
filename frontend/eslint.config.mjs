import antfu from '@antfu/eslint-config'

export default antfu({
  vue: false,
  react: false,
  jsx: true,
  ignores: ['dist/**', 'public/**', 'node_modules/**'],
  rules: {
    'no-console': 'off',
    'no-alert': 'off',
  },
})
