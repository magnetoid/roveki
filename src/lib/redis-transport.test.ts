import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { restConfig, tcpUrl, transportKind, tcpEndpoint } from "./redis-transport";

/**
 * Which Redis transport a given environment selects.
 *
 * This is worth pinning because getting it wrong is silent: the app keeps
 * working from per-instance memory and simply never has a shared cache, which
 * is exactly the state that made every cached() call site decorative.
 */

const VARS = [
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "REDIS_URL",
  "REDIS_TLS_URL",
  "REDISCLOUD_URL",
  "REDIS_CONNECTION_STRING",
];
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
  for (const v of VARS) delete process.env[v];
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test("nothing configured means no transport", () => {
  assert.equal(transportKind(), "none");
  assert.equal(restConfig(), null);
  assert.equal(tcpUrl(), null);
});

test("a REST pair selects REST", () => {
  process.env.KV_REST_API_URL = "https://x.upstash.io";
  process.env.KV_REST_API_TOKEN = "tok";
  assert.equal(transportKind(), "rest");
});

test("a REST url with no token is not configured", () => {
  // Half-configured is the likeliest mistake when copying values by hand, and
  // it must not read as "configured" — the breaker would then report a healthy
  // cache that never answers.
  process.env.KV_REST_API_URL = "https://x.upstash.io";
  assert.equal(restConfig(), null);
  assert.equal(transportKind(), "none");
});

test("a redis:// url selects the wire protocol", () => {
  process.env.REDIS_URL = "redis://default:pw@host.example:6379";
  assert.equal(transportKind(), "tcp");
  assert.equal(tcpEndpoint(), "host.example:6379");
});

test("rediss:// (TLS) is accepted too", () => {
  process.env.REDIS_URL = "rediss://default:pw@secure.example:6380";
  assert.equal(transportKind(), "tcp");
  assert.equal(tcpEndpoint(), "secure.example:6380");
});

test("an https:// url in REDIS_URL is REFUSED", () => {
  // A REST endpoint pasted into the wrong variable. Connecting a RESP client to
  // it would not fail fast — it would hang until the timeout on every single
  // call, which is far worse than having no cache.
  process.env.REDIS_URL = "https://x.upstash.io";
  assert.equal(tcpUrl(), null);
  assert.equal(transportKind(), "none");
});

test("junk in REDIS_URL is refused, not thrown", () => {
  process.env.REDIS_URL = "not a url at all";
  assert.equal(tcpUrl(), null);
  assert.equal(transportKind(), "none");
});

test("REST wins when both are configured", () => {
  // REST holds no socket, so it is the better fit for serverless. This also
  // means adding a REST pair later transparently upgrades a TCP deployment.
  process.env.KV_REST_API_URL = "https://x.upstash.io";
  process.env.KV_REST_API_TOKEN = "tok";
  process.env.REDIS_URL = "redis://default:pw@host.example:6379";
  assert.equal(transportKind(), "rest");
});

test("the provider-specific url names are all honoured", () => {
  for (const name of ["REDIS_TLS_URL", "REDISCLOUD_URL", "REDIS_CONNECTION_STRING"]) {
    for (const v of VARS) delete process.env[v];
    process.env[name] = "redis://default:pw@host.example:6379";
    assert.equal(transportKind(), "tcp", `${name} should be recognised`);
  }
});

test("the endpoint never exposes the password", () => {
  process.env.REDIS_URL = "redis://default:sup3rs3cret@host.example:6379";
  const ep = tcpEndpoint() ?? "";
  assert.ok(!ep.includes("sup3rs3cret"), "credentials must not reach the admin page");
  assert.equal(ep, "host.example:6379");
});
