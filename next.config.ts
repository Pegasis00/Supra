import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pdf-img-convert', '@napi-rs/canvas'],
  devIndicators: false,
};

export default (phase: string): NextConfig => ({
  ...nextConfig,
  // Keep production builds from replacing chunks used by a running dev server.
  distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
});
