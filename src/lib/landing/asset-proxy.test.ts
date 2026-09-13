import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isProxyableAssetPath, proxiedAssetUrl, ASSET_PROXY_BASE } from "./asset-proxy";

/**
 * White-label asset route (#19 follow-up): landing images serve from the page's
 * own (brand) domain, and the route must never expose anything outside
 * `landing/` — customer documents and backup archives share the same store.
 *
 * The store used to be Vercel Blob and the route proxied its CDN, so these
 * tests stubbed `fetch`. It reads the volume now, so they write real files into
 * a temp directory: closer to what runs, and it exercises the path guard for
 * real rather than against a regex.
 */

let dir: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "roveki-assets-"));
  process.env.FILE_STORAGE_DIR = dir;
  await mkdir(join(dir, "landing"), { recursive: true });
  await mkdir(join(dir, "documents"), { recursive: true });
  await writeFile(join(dir, "landing", "x1.png"), "PNG");
  await writeFile(join(dir, "landing", "evil.svg"), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
  await writeFile(join(dir, "documents", "secret.pdf"), "PRIVATE");
});

after(async () => {
  delete process.env.FILE_STORAGE_DIR;
  await rm(dir, { recursive: true, force: true });
});

/* ---------------- pure helpers ---------------- */

test("isProxyableAssetPath: landing files only — documents/backups can never resolve", () => {
  assert.equal(isProxyableAssetPath("landing/ab12-cd34.png"), true);
  assert.equal(isProxyableAssetPath("documents/secret.pdf"), false, "customer documents locked out");
  assert.equal(isProxyableAssetPath("backups/db.json.gz"), false, "backups locked out");
  assert.equal(isProxyableAssetPath("landing/../documents/secret.pdf"), false, "traversal locked out");
  assert.equal(isProxyableAssetPath("landing/a/b.png"), false, "nested paths locked out");
  assert.equal(isProxyableAssetPath("landing/"), false);
});

test("proxiedAssetUrl: a relative path, so the brand domain is whatever serves the page", () => {
  assert.equal(proxiedAssetUrl("landing/x1.png"), `${ASSET_PROXY_BASE}landing/x1.png`);
  assert.equal(proxiedAssetUrl("landing/x1.png"), "/api/public/asset/landing/x1.png");
});

/* ---------------- the route ---------------- */

async function callProxy(pathSegs: string[], headers?: HeadersInit): Promise<Response> {
  const route = await import("@/app/api/public/asset/[...path]/route");
  return route.GET(new Request("https://crm.test/api/public/asset/" + pathSegs.join("/"), { headers }), {
    params: Promise.resolve({ path: pathSegs }),
  });
}

test("non-landing paths 404 — and the file really is there to be leaked", async () => {
  // The document exists on disk, so a pass here means the prefix lock did the
  // work, not an accidentally-empty fixture.
  assert.equal((await callProxy(["documents", "secret.pdf"])).status, 404);
  assert.equal((await callProxy(["backups", "db.json.gz"])).status, 404);
  assert.equal((await callProxy(["landing", "..", "documents", "secret.pdf"])).status, 404);
});

test("serves a landing asset with immutable cache headers", async () => {
  const res = await callProxy(["landing", "x1.png"]);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /immutable/, "cacheable forever");
  assert.equal(res.headers.get("content-type"), "image/png", "type from the extension");
  assert.equal(await res.text(), "PNG", "the stored bytes");
});

test("a matching ETag gets a 304 instead of the bytes", async () => {
  const first = await callProxy(["landing", "x1.png"]);
  const etag = first.headers.get("etag");
  assert.ok(etag, "an ETag is issued");
  const second = await callProxy(["landing", "x1.png"], { "if-none-match": etag });
  assert.equal(second.status, 304);
});

test("serves untrusted assets with script-neutralising headers (SVG stored-XSS defense)", async () => {
  // Landing uploads accept image/svg+xml, and these assets are SAME-ORIGIN as
  // the CRM. Without a sandbox, a scripted SVG navigated to directly would run
  // its <script> in the app's origin. Every asset is sandboxed.
  const res = await callProxy(["landing", "evil.svg"]);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/, "CSP sandbox blocks script execution");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff", "declared type is pinned");
});

test("storage off → 404, never a stack trace", async () => {
  const had = process.env.FILE_STORAGE_DIR;
  delete process.env.FILE_STORAGE_DIR;
  const env = process.env as Record<string, string | undefined>;
  const hadNode = env.NODE_ENV;
  env.NODE_ENV = "production"; // production + no dir = storage deliberately off
  try {
    assert.equal((await callProxy(["landing", "x1.png"])).status, 404);
  } finally {
    env.NODE_ENV = hadNode;
    process.env.FILE_STORAGE_DIR = had;
  }
});
