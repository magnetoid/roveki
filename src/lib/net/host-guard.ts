/**
 * SSRF guard for user-supplied network targets (§security). A self-service
 * mailbox lets any authenticated user name an IMAP/SMTP host:port the server
 * then connects to — without this, a low-privilege user could point it at
 * `169.254.169.254`, `localhost:6379`, or an internal host and use the
 * connect result as a blind port scanner. We reject literal private/loopback/
 * link-local addresses and resolve DNS names to reject those that point inward.
 *
 * Residual caveat: a name that resolves publicly here but privately at connect
 * time (DNS rebinding / round-robin) isn't fully closed by a pre-flight lookup;
 * it raises the bar substantially without a custom socket agent. For local dev
 * (e.g. MailHog on localhost) set ALLOW_PRIVATE_MAIL_HOSTS=1.
 */
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

function isPrivateV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return false;
  if (p[0] === 0) return true; // "this" network
  if (p[0] === 10) return true; // private
  if (p[0] === 127) return true; // loopback
  if (p[0] === 169 && p[1] === 254) return true; // link-local (incl. cloud metadata)
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true; // private
  if (p[0] === 192 && p[1] === 168) return true; // private
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT
  return false;
}

function isPrivateAddr(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateV4(ip);
  const l = ip.toLowerCase();
  if (l === "::1" || l === "::") return true; // loopback / unspecified
  if (l.startsWith("fe80")) return true; // link-local
  if (l.startsWith("fc") || l.startsWith("fd")) return true; // unique-local
  const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateV4(mapped[1]);
  return false;
}

/** Throw if `host` is (or resolves to) a private/internal address. */
export async function assertPublicHost(host: string): Promise<void> {
  if (process.env.ALLOW_PRIVATE_MAIL_HOSTS === "1") return;
  const h = (host || "").trim().toLowerCase().replace(/\.$/, "");
  if (!h) throw new Error("A host is required.");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) {
    throw new Error(`Refusing to connect to a private host (${host}).`);
  }
  if (isIP(h)) {
    if (isPrivateAddr(h)) throw new Error(`Refusing to connect to a private address (${host}).`);
    return;
  }
  let addrs: { address: string }[];
  try {
    addrs = await lookup(h, { all: true });
  } catch {
    throw new Error(`Could not resolve host (${host}).`);
  }
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddr(a.address))) {
    throw new Error(`Refusing to connect to a host that resolves to a private address (${host}).`);
  }
}
