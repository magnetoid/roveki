import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";
import {
  isProxyableAssetPath,
  proxiedAssetUrl,
  rewriteBlobAssetUrls,
  ASSET_PROXY_BASE,
} from "./asset-proxy";

/**
 * White-label asset proxy (#19 follow-up): landing images must serve from the
 * page's own (brand) domain, never the vendor Blob CDN — and the proxy must
 * never expose anything outside `landing/` (documents and backups share the
 * same Blob store).
 */

let stub: FetchStub;

before(() => {
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_ABC123xyz_fakeSecret";
});
after(() => {
  restoreFetch();
  delete process.env.BLOB_READ_WRITE_TOKEN;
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

test("rewriteBlobAssetUrls: swaps Blob-CDN landing URLs, leaves everything else", () => {
  const html = [
    `<img src="https://abc123.public.blob.vercel-storage.com/landing/x1.png">`,
    `<div style="background:url(https://abc123.public.blob.vercel-storage.com/landing/bg-2.jpg)">`,
    `<a href="https://abc123.public.blob.vercel-storage.com/documents/private.pdf">doc</a>`,
    `<img src="https://example.com/landing/other.png">`,
  ].join("\n");
  const out = rewriteBlobAssetUrls(html);

  assert.match(out, new RegExp(`src="${ASSET_PROXY_BASE}landing/x1.png"`), "img src rewritten");
  assert.match(out, new RegExp(`url\\(${ASSET_PROXY_BASE}landing/bg-2.jpg\\)`), "css url rewritten");
  assert.match(out, /blob\.vercel-storage\.com\/documents\/private\.pdf/, "documents URL untouched (never proxied)");
  assert.match(out, /https:\/\/example\.com\/landing\/other\.png/, "unrelated hosts untouched");
  assert.equal(proxiedAssetUrl("landing/x1.png"), "/api/public/asset/landing/x1.png");
});

/* ---------------- proxy route ---------------- */

async function callProxy(pathSegs: string[]): Promise<Response> {
  const route = await import("@/app/api/public/asset/[...path]/route");
  return route.GET(new Request("https://crm.test/api/public/asset/" + pathSegs.join("/")), {
    params: Promise.resolve({ path: pathSegs }),
  });
}

test("proxy route: non-landing paths 404 before any storage call", async () => {
  stub = installFetchStub([]); // any fetch would throw "unmatched" — none may happen
  assert.equal((await callProxy(["documents", "secret.pdf"])).status, 404);
  assert.equal((await callProxy(["backups", "db.json.gz"])).status, 404);
  assert.equal((await callProxy(["landing", "..", "documents", "x.pdf"])).status, 404);
  assert.equal(stub.calls.length, 0, "storage was never consulted");
});

test("proxy route: serves a landing asset with immutable cache headers", async () => {
  // The CDN base derives from the RW token's store id (abc123xyz) — the origin
  // fetch is a plain public-CDN GET, so the stub intercepts it directly.
  stub = installFetchStub([
    { match: /abc123xyz\.public\.blob\.vercel-storage\.com\/landing\/x1\.png/, reply: { text: "PNG" } },
  ]);

  const res = await callProxy(["landing", "x1.png"]);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /immutable/, "edge-cacheable forever");
  assert.equal(await res.text(), "PNG", "streams the blob bytes");
  assert.equal(stub.calls.length, 1, "exactly one origin fetch");
});

test("proxy route: serves untrusted assets with script-neutralising headers (SVG stored-XSS defense)", async () => {
  // Landing uploads accept image/svg+xml, and these assets are now SAME-ORIGIN
  // as the CRM. Without a sandbox, a scripted SVG navigated to directly would
  // run its <script> in the app origin. The proxy must sandbox every asset.
  stub = installFetchStub([
    {
      match: /abc123xyz\.public\.blob\.vercel-storage\.com\/landing\/evil\.svg/,
      reply: { text: "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>" },
    },
  ]);

  const res = await callProxy(["landing", "evil.svg"]);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/, "CSP sandbox blocks script execution");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff", "declared type is pinned");
});
