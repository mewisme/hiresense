import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  reactCompiler: true,
  transpilePackages: ['@hiresense/ui'],
};

export default nextConfig;
