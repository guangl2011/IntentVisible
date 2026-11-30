import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The hosted preview proxy serves the app from a different public origin;
  // allow its dev-mode cross-origin asset and RSC requests.
  allowedDevOrigins: ["1ebcqaukxp-3000.hosted.obvious.ai"],
  // Lint runs as a dedicated CI job (`pnpm lint` from the repo root);
  // the production build must not depend on the ESLint toolchain.
  eslint: { ignoreDuringBuilds: true },
  // packages/client (and core-schema beneath it) ship TypeScript source;
  // webpack must transpile them rather than treating them as built JS.
  transpilePackages: ["@intentvisible/client", "@intentvisible/core-schema"],
  webpack(config) {
    // Those packages use NodeNext-style "./x.js" import specifiers
    // (the API consumes them as source). Map the specifier to the TS
    // file for the bundler.
    config.resolve.extensionAlias = { ".js": [".ts", ".js"] };
    return config;
  },
  async rewrites() {
    // The Shopify merchant pages call /shopify-api/*; in dev that proxies
    // to the API server (default port 4310, or SHOPIFY_API_PROXY).
    // Production sets NEXT_PUBLIC_SHOPIFY_API_BASE instead and no rewrite
    // is needed.
    // The Pipeline v2 pages do the same for /pipeline-api/*, driven by
    // NEXT_PUBLIC_PIPELINE_API_BASE / PIPELINE_API_PROXY.
    const rewrites: { source: string; destination: string }[] = [];
    if (process.env.NEXT_PUBLIC_SHOPIFY_API_BASE === undefined) {
      rewrites.push({
        source: "/shopify-api/:path*",
        destination: `${process.env.SHOPIFY_API_PROXY ?? "http://127.0.0.1:4310"}/:path*`,
      });
    }
    if (process.env.NEXT_PUBLIC_PIPELINE_API_BASE === undefined) {
      rewrites.push({
        source: "/pipeline-api/:path*",
        destination: `${process.env.PIPELINE_API_PROXY ?? "http://127.0.0.1:4310"}/:path*`,
      });
    }
    // The plugin Phase I pages call /plugin-api/*; same dev proxy default
    // (the fixture server serves the plugin read surface on the API port).
    if (process.env.NEXT_PUBLIC_PLUGIN_API_BASE === undefined) {
      rewrites.push({
        source: "/plugin-api/:path*",
        destination: `${process.env.PLUGIN_API_PROXY ?? "http://127.0.0.1:4310"}/:path*`,
      });
    }
    return rewrites;
  },
  async redirects() {
    // The Site Research page became Brand Knowledge (the real KB surface);
    // the old route redirects so bookmarks and skill links keep working.
    return [
      {
        source: "/plugin/site-research",
        destination: "/plugin/brand-knowledge",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
