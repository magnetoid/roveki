import { test } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTarGz, collectSourceFiles } from "./code";

/** Minimal ustar reader — enough to assert names + contents round-trip. */
function readTar(buf: Buffer): { name: string; content: Buffer }[] {
  const out: { name: string; content: Buffer }[] = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const block = buf.subarray(off, off + 512);
    if (block.every((b) => b === 0)) break; // end-of-archive marker
    const nameRaw = block.subarray(0, 100);
    const nameEnd = nameRaw.indexOf(0);
    const name = nameRaw.subarray(0, nameEnd === -1 ? 100 : nameEnd).toString("utf8");
    const prefixRaw = block.subarray(345, 500);
    const pEnd = prefixRaw.indexOf(0);
    const prefix = prefixRaw.subarray(0, pEnd === -1 ? 155 : pEnd).toString("utf8");
    const size = parseInt(block.subarray(124, 136).toString("ascii").split("\0")[0].trim(), 8) || 0;
    off += 512;
    out.push({ name: prefix ? `${prefix}/${name}` : name, content: Buffer.from(buf.subarray(off, off + size)) });
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}

test("buildTarGz produces a valid gzip whose entries round-trip", () => {
  const files = [
    { path: "src/app/page.tsx", content: Buffer.from("export default 1;\n"), mtime: 1000 },
    { path: "package.json", content: Buffer.from('{"name":"x"}'), mtime: 2000 },
  ];
  const gz = buildTarGz(files);
  assert.equal(gz[0], 0x1f, "gzip magic byte 0");
  assert.equal(gz[1], 0x8b, "gzip magic byte 1");
  const tar = gunzipSync(gz);
  assert.equal(tar.length % 512, 0, "tar is 512-block aligned");
  const entries = readTar(tar);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, "src/app/page.tsx");
  assert.equal(entries[0].content.toString(), "export default 1;\n");
  assert.equal(entries[1].name, "package.json");
  assert.equal(entries[1].content.toString(), '{"name":"x"}');
});

test("buildTarGz represents a long path via the ustar prefix/name split", () => {
  const longPath = "src/" + "a/".repeat(60) + "file.ts"; // well over 100 bytes
  const entries = readTar(gunzipSync(buildTarGz([{ path: longPath, content: Buffer.from("x"), mtime: 0 }])));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, longPath);
});

test("collectSourceFiles excludes secrets / node_modules / .git and keeps src + root config", () => {
  const root = mkdtempSync(join(tmpdir(), "codebk-"));
  try {
    mkdirSync(join(root, "src", "app"), { recursive: true });
    mkdirSync(join(root, "node_modules", "x"), { recursive: true });
    mkdirSync(join(root, ".git"), { recursive: true });
    writeFileSync(join(root, "src", "app", "page.tsx"), "ok");
    writeFileSync(join(root, ".env"), "SECRET=1");
    writeFileSync(join(root, ".env.local"), "SECRET=2");
    writeFileSync(join(root, "package.json"), "{}");
    writeFileSync(join(root, "node_modules", "x", "index.js"), "junk");
    writeFileSync(join(root, ".git", "config"), "junk");

    const paths = collectSourceFiles(root).files.map((f) => f.path);
    assert.ok(paths.includes("src/app/page.tsx"), "includes src");
    assert.ok(paths.includes("package.json"), "includes root config");
    assert.ok(!paths.some((p) => p.startsWith(".env")), "excludes .env* secrets");
    assert.ok(!paths.some((p) => p.includes("node_modules")), "excludes node_modules");
    assert.ok(!paths.some((p) => p.includes(".git")), "excludes .git");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
