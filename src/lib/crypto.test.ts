import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gzipSync, gunzipSync } from "node:zlib";
import { encryptSecret, decryptSecret, encryptBytes, decryptBytes, isEncryptedArchive } from "./crypto";

describe("encryptSecret / decryptSecret", () => {
  it("round-trips arbitrary UTF-8 strings", () => {
    for (const plain of ["", "hunter2", "a very long mailbox app-password with spaces", "üñíçödé 🔐 秘密"]) {
      assert.equal(decryptSecret(encryptSecret(plain)), plain);
    }
  });

  it("produces a self-describing v2.iv.tag.cipher token", () => {
    const token = encryptSecret("x");
    const parts = token.split(".");
    assert.equal(parts.length, 4);
    assert.equal(parts[0], "v2");
  });

  it("refuses a v1 token by name rather than failing as a tamper", () => {
    // v1 used a different salt, so its key no longer derives. Left to reach the
    // cipher this would surface as "unable to authenticate data", which reads as
    // corruption and sends the reader looking for an attacker.
    const v1 = ["v1", "aaaa", "bbbb", "cccc"].join(".");
    assert.throws(() => decryptSecret(v1), /previous key salt/);
  });

  it("uses a fresh IV each time (same plaintext → different ciphertext)", () => {
    assert.notEqual(encryptSecret("same"), encryptSecret("same"));
  });

  it("rejects a tampered ciphertext (GCM auth tag fails)", () => {
    const parts = encryptSecret("secret").split(".");
    // Flip the last base64url char of the cipher segment.
    const last = parts[3];
    parts[3] = last.slice(0, -1) + (last.at(-1) === "A" ? "B" : "A");
    assert.throws(() => decryptSecret(parts.join(".")));
  });

  it("rejects a wrong tag", () => {
    const parts = encryptSecret("secret").split(".");
    parts[2] = Buffer.from("0".repeat(16)).toString("base64url");
    assert.throws(() => decryptSecret(parts.join(".")));
  });

  it("rejects malformed tokens", () => {
    assert.throws(() => decryptSecret("not-a-token"));
    assert.throws(() => decryptSecret("v1.only.three"), /bad ciphertext format/);
    assert.throws(() => decryptSecret("v3.a.b.c"), /bad ciphertext format/);
  });

  it("refuses to operate in production without AUTH_SECRET", () => {
    // cryptoSecret() runs on every key() call (before the cache check), so this is
    // testable regardless of prior encryptions warming the key cache.
    // NODE_ENV is typed readonly, so write through a mutable view.
    const env = process.env as Record<string, string | undefined>;
    const origEnv = env.NODE_ENV;
    const origSecret = env.AUTH_SECRET;
    try {
      delete env.AUTH_SECRET;
      env.NODE_ENV = "production";
      assert.throws(() => encryptSecret("x"), /AUTH_SECRET is not set/);
    } finally {
      env.NODE_ENV = origEnv;
      if (origSecret === undefined) delete env.AUTH_SECRET;
      else env.AUTH_SECRET = origSecret;
    }
  });
});

describe("encryptBytes / decryptBytes (backup archives)", () => {
  it("round-trips arbitrary binary (NULs, high bytes)", () => {
    const data = Buffer.from([0, 1, 2, 255, 254, 0, 10, 13, 137, 80, 78, 71, 0, 0]);
    const enc = encryptBytes(data);
    assert.ok(!enc.equals(data), "ciphertext differs from plaintext");
    assert.ok(decryptBytes(enc).equals(data), "decrypts byte-for-byte");
  });

  it("marks its output with a magic header; a plaintext gzip is NOT detected as encrypted", () => {
    const gz = gzipSync(Buffer.from("hello backup"));
    assert.equal(isEncryptedArchive(gz), false, "a gzip archive (0x1f 0x8b) is plaintext");
    assert.equal(isEncryptedArchive(encryptBytes(gz)), true, "encrypted archive is detected");
    // gzip magic must never collide with the encrypted magic.
    assert.notEqual(gz[0], encryptBytes(gz)[0]);
  });

  it("still recognises a pre-rename archive, and refuses it by name", () => {
    // It IS encrypted — just not with this key. Reporting it as plaintext would
    // send a restore straight into gunzip with a body of random bytes.
    const legacy = Buffer.concat([Buffer.from("DENC1\0"), Buffer.alloc(40, 7)]);
    assert.equal(isEncryptedArchive(legacy), true, "detected as encrypted, not as gzip");
    assert.throws(() => decryptBytes(legacy), /previous key salt/);
  });

  it("full backup pipeline round-trips: gzip → encrypt → decrypt → gunzip", () => {
    const original = Buffer.from(JSON.stringify({ tables: { users: [{ id: 1, email: "a@x.com" }] } }));
    const stored = encryptBytes(gzipSync(original)); // what lands on Drive
    // On restore: detect encrypted → decrypt → gunzip.
    const restored = gunzipSync(isEncryptedArchive(stored) ? decryptBytes(stored) : stored);
    assert.ok(restored.equals(original));
  });

  it("backward-compatible: a pre-encryption plaintext gzip still restores", () => {
    const original = Buffer.from("legacy archive");
    const stored = gzipSync(original); // old archive: plaintext gzip, no encryption
    const restored = gunzipSync(isEncryptedArchive(stored) ? decryptBytes(stored) : stored);
    assert.ok(restored.equals(original));
  });

  it("rejects a tampered encrypted archive (GCM auth)", () => {
    const enc = Buffer.from(encryptBytes(Buffer.from("secret payload")));
    enc[enc.length - 1] ^= 0xff; // flip a ciphertext byte
    assert.throws(() => decryptBytes(enc));
  });

  it("refuses to decrypt non-encrypted input", () => {
    assert.throws(() => decryptBytes(gzipSync(Buffer.from("x"))), /not an encrypted archive/);
  });
});
