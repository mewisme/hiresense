import path from 'node:path';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

function resolveApiUpstream(): string {
  const raw = process.env.WEB_API_INTERNAL_URL?.trim();
  const isVercel = Boolean(process.env.VERCEL);

  if (isVercel) {
    if (!raw) {
      throw new Error('WEB_API_INTERNAL_URL is required when deploying to Vercel');
    }
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(`WEB_API_INTERNAL_URL must be a valid URL (received: ${raw})`);
    }
    if (parsed.protocol !== 'https:') {
      throw new Error(`WEB_API_INTERNAL_URL must use https: on Vercel (received: ${raw})`);
    }
    return parsed.origin;
  }

  if (raw) {
    try {
      const parsed = new URL(raw);
      if (['http:', 'https:'].includes(parsed.protocol)) {
        return parsed.origin;
      }
    } catch {
      throw new Error(`Invalid WEB_API_INTERNAL_URL: ${raw}`);
    }
  }

  return 'http://localhost:4000';
}

function resolveRealtimeOrigin(): string | undefined {
  const raw = process.env.NEXT_PUBLIC_REALTIME_URL?.trim();
  if (!raw) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`NEXT_PUBLIC_REALTIME_URL must be a valid URL (received: ${raw})`);
  }
  if (!['ws:', 'wss:'].includes(parsed.protocol)) {
    throw new Error('NEXT_PUBLIC_REALTIME_URL must use ws: or wss:');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('NEXT_PUBLIC_REALTIME_URL must not contain credentials, query or fragment');
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'wss:') {
    throw new Error('NEXT_PUBLIC_REALTIME_URL must use wss: in production');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

const realtimeOrigin = resolveRealtimeOrigin();
const isProduction = process.env.NODE_ENV === 'production';
// Next dev (React refresh, callstack tracing) needs eval; production must not.
const scriptSrc = isProduction
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const localApiOrigins = isProduction
  ? ''
  : ' http://localhost:4000 http://127.0.0.1:4000 http://localhost:8000 http://127.0.0.1:8000';

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  allowedDevOrigins: ['127.0.0.1', 'hiresense.life'],
  devIndicators: false,
  output: process.env.WEB_BUILD_STANDALONE === 'true' ? 'standalone' : undefined,
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  reactCompiler: true,
  transpilePackages: ['@hiresense/ui'],
  async rewrites() {
    const upstream = resolveApiUpstream();
    return {
      beforeFiles: [
        {
          // `/api/metrics` is an internal scrape path; never forward it from the
          // public web origin (the API's bearer guard stays the real boundary).
          source: '/api/:path((?!metrics(?:/|$)).*)?',
          destination: `${upstream}/api/:path*`,
        },
      ],
    };
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'" },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'x-vercel-enable-rewrite-caching', value: '0' },
          { key: 'CDN-Cache-Control', value: 'no-store' },
        ],
      },
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              scriptSrc,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              `connect-src 'self' blob: https:${localApiOrigins}${realtimeOrigin ? ` ${realtimeOrigin}` : ''}`,
              "frame-src 'self' blob: https:",
              "worker-src 'self' blob: https:",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'none'",
            ].join('; '),
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
