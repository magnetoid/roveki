import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Ship a self-contained server bundle with only the node_modules actually
  // reached at runtime. Without this a container image has to carry the whole
  // dependency tree — hundreds of megabytes of build-time packages that never
  // run — and `next start` needs the full install present to boot.
  output: "standalone",
  // PGlite ships a wasm + data file and must be loaded from node_modules at
  // runtime rather than bundled by the server compiler.
  serverExternalPackages: ["@electric-sql/pglite"],
  // NOTE: the "Back up code" feature used to force the whole source tree into the
  // /api/backups/code function via `outputFileTracingIncludes`. That dragged the
  // transitive node_modules of every included source file into one serverless
  // function, blowing past the host's function-size limit (the deploy failed with
  // a multi-GB function). It's removed. Code backup runs where the source is on
  // disk (local / self-hosted) and is graceful-off in a serverless bundle — see
  // isCodeBackupAvailable() in src/lib/backup/code.ts.
  experimental: {
    // Tree-shake barrel imports (date-fns helpers + the FontAwesome icon set
    // the Ri* shim pulls from) so only what's used ships in each bundle.
    optimizePackageImports: ["date-fns", "@fortawesome/free-solid-svg-icons"],
  },
  async redirects() {
    return [
      // The Customers page became Contacts; keep old links and bookmarks alive.
      // API routes live under /api/customers and are unaffected.
      { source: "/customers/:path*", destination: "/contacts/:path*", permanent: true },
      // The Copilot was renamed Kaisha; keep old links working.
      { source: "/copilot", destination: "/kaisha", permanent: true },
    ];
  },
};

export default nextConfig;
