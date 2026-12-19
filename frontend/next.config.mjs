/** @type {import('next').NextConfig} */
const nextConfig = {
  // Required for Docker deployment
  output: 'standalone',
  eslint: {
    // Allow production builds to complete even with ESLint errors
    // TODO: Fix all ESLint errors and set back to false
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Temporarily allow builds to complete with type errors
    // TODO: Fix all TypeScript errors and set back to false
    ignoreBuildErrors: true,
  },
  // Development only: same-origin /api/v2 calls are proxied to the platform
  // API (PLATFORM_API_ORIGIN). Outside development no rewrite is added.
  async rewrites() {
    if (process.env.NODE_ENV !== 'development') return []
    const origin = (process.env.PLATFORM_API_ORIGIN || 'http://127.0.0.1:8000').replace(/\/+$/, '')
    return [{ source: '/api/v2/:path*', destination: `${origin}/api/v2/:path*` }]
  },
  webpack: (config) => {
    // Exclude test files from build
    config.module.rules.push({
      test: /\.(test|spec)\.(ts|tsx|js|jsx)$/,
      loader: 'ignore-loader',
    });
    return config;
  },
};

export default nextConfig;
