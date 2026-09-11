/**
 * Pre-deploy environment validation.
 *
 * Asserts the env vars the app cannot run without are present BEFORE the build
 * proceeds, so a missing secret fails the deploy with a clear message instead of
 * booting a server that throws on every request (the AUTH_SECRET-missing outage
 * class — see the auth/crypto `secret()` guards, which fail closed by design).
 *
 * Wired into `vercel-build` on production, and worth running as a Coolify
 * pre-deploy command. Run locally with `pnpm validate-env`.
 * Dependency-free on purpose — importing app modules could itself throw on a
 * missing setting and mask the real diagnosis.
 */

// Hard requirements: the app is non-functional without these in production.
const REQUIRED: { name: string; why: string }[] = [
  { name: "DATABASE_URL", why: "Postgres connection (a container on the compose network, Supabase, Neon, or any server) — without it the app falls back to an embedded database that a redeploy destroys." },
  { name: "AUTH_SECRET", why: "signs/verifies session cookies + encrypts stored secrets; auth & mailbox crypto fail closed without it." },
];

// Strongly recommended: features degrade or a security control is weaker without these.
// `skipIf` marks a variable the PLATFORM supplies, so we don't nag about a value
// that is about to be injected anyway — a warning that is always wrong is a
// warning people learn to scroll past.
const RECOMMENDED: { name: string; why: string; skipIf?: () => boolean }[] = [
  { name: "CRON_SECRET", why: "authenticates the scheduled /api/cron pipeline; without it the cron auth check can't run." },
  {
    name: "APP_URL",
    why: "the public origin every absolute URL is built from (email links, Twilio callbacks, WordPress plugin embeds). On a container nothing supplies it, so unset means those URLs are built from an empty string.",
    // publicAppUrl() falls back to VERCEL_PROJECT_PRODUCTION_URL, so on Vercel
    // this is already answered. Nothing injects an equivalent in a container.
    skipIf: () => Boolean(process.env.VERCEL_PROJECT_PRODUCTION_URL),
  },
];

function present(name: string): boolean {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0;
}

const missingRequired = REQUIRED.filter((r) => !present(r.name));
const missingRecommended = RECOMMENDED.filter((r) => !present(r.name) && !r.skipIf?.());

for (const r of missingRecommended) {
  console.warn(`⚠ ${r.name} is not set — ${r.why}`);
}

if (missingRequired.length > 0) {
  console.error("\n✗ Missing required environment variables:");
  for (const r of missingRequired) console.error(`   • ${r.name} — ${r.why}`);
  console.error("\nSet them where this deploys from — the Coolify environment, the\nVercel project, or .env.local for a local run — then redeploy.\n");
  process.exit(1);
}

console.log(`✓ Environment OK — all ${REQUIRED.length} required vars present.`);
