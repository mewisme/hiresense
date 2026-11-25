import config from '@hiresense/eslint-config/next';

export default [
  ...config,
  // Vendored ReUI registry code (not rewritten for React Compiler lint rules).
  { ignores: ['src/components/reui/event-calendar/**'] },
];
