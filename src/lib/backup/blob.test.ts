import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { packBlobArchive, unpackBlobArchive, listBackupDocuments } from "./blob";

/**
 * Blob (document file) backup. The DB archive holds document ROWS but not the
 * FILES (they're in a private Vercel Blob store) — this subsystem tars the file
 * bytes to Drive and re-uploads them on restore. The network edges (Vercel Blob
 * get/put, Google Drive) can't run in CI, so these pin the pure, load-bearing
 * bits: the tar container round-trips byte-for-byte, and the document listing
 * derives a restore pathname for every file (incl. rows that saved only a URL).
 */

type DocMeta = { id: number; url: string; pathname: string; filename: string; contentType: string | null };

test("packBlobArchive → unpackBlobArchive round-trips manifest + bytes exactly", () => {
  const a: DocMeta = { id: 1, url: "u1", pathname: "customers/x/cert-abc.pdf", filename: "cert.pdf", contentType: "application/pdf" };
  const b: DocMeta = { id: 42, url: "u2", pathname: "customers/y/scan-def.png", filename: "scan.png", contentType: "image/png" };
  // Binary content incl. NULs and high bytes — must survive the tar/gzip round-trip.
  const bytesA = Buffer.from([0, 1, 2, 255, 254, 0, 10, 13, 137, 80, 78, 71]);
  const bytesB = Buffer.from("hello \u0000 world ￿ binary", "utf8");

  const { archive, manifest } = packBlobArchive([
    { doc: a, bytes: bytesA },
    { doc: b, bytes: bytesB },
  ]);
  assert.equal(manifest.length, 2);
  assert.equal(manifest[0].pathname, "customers/x/cert-abc.pdf");
  assert.equal(manifest[0].size, bytesA.length);

  const { manifest: m2, files } = unpackBlobArchive(archive);
  assert.equal(m2.length, 2);
  const byId = Object.fromEntries(m2.map((e) => [e.documentId, e]));
  assert.equal(byId[1].filename, "cert.pdf");
  assert.equal(byId[1].pathname, "customers/x/cert-abc.pdf");
  assert.equal(byId[42].contentType, "image/png");
  assert.ok(files.get(1)!.equals(bytesA), "doc 1 bytes preserved byte-for-byte");
  assert.ok(files.get(42)!.equals(bytesB), "doc 42 bytes preserved byte-for-byte");
});

test("packBlobArchive handles an empty set", () => {
  const { archive, manifest } = packBlobArchive([]);
  assert.equal(manifest.length, 0);
  const { manifest: m2, files } = unpackBlobArchive(archive);
  assert.equal(m2.length, 0);
  assert.equal(files.size, 0);
});

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("listBackupDocuments derives a restore pathname for every file (stored or URL-derived)", async () => {
  await db.insert(schema.documents).values([
    { id: 1, customerKey: "a@x.com", filename: "cert.pdf", url: "https://store.blob.vercel-storage.com/customers/a/cert-abc.pdf", pathname: "customers/a/cert-abc.pdf" },
    // Older row: only a URL, no explicit pathname → must derive from the URL.
    { id: 2, customerKey: "b@x.com", filename: "scan.png", url: "https://store.blob.vercel-storage.com/customers/b/scan-def.png", pathname: null },
  ]);

  const docs = await listBackupDocuments();
  const byId = Object.fromEntries(docs.map((d) => [d.id, d]));
  assert.equal(byId[1].pathname, "customers/a/cert-abc.pdf", "uses the stored pathname");
  assert.equal(byId[2].pathname, "customers/b/scan-def.png", "derives pathname from the URL when none stored");
});
