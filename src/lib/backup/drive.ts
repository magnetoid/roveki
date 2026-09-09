/**
 * Google Drive client for backups — service-account auth (JWT → OAuth token),
 * no SDK dependency. Scope is drive.file: the service account can only see
 * files it created plus folders explicitly shared with its email, so the CRM
 * can never touch the rest of the Drive. The backup folder must be shared
 * with the service-account email (Editor).
 */
import { createSign } from "node:crypto";
import { getCredentials } from "@/lib/settings";
import { backgroundOp } from "@/lib/observability/background-error";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/drive.file";

export class DriveError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "DriveError";
    this.status = status;
  }
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export interface DriveConfig {
  account: ServiceAccount;
  folderId: string;
}

export async function getDriveConfig(): Promise<DriveConfig | null> {
  const c = await getCredentials();
  if (!c.googleServiceAccountJson || !c.googleDriveFolderId) return null;
  try {
    const account = JSON.parse(c.googleServiceAccountJson) as ServiceAccount;
    if (!account.client_email || !account.private_key) return null;
    return { account, folderId: c.googleDriveFolderId };
  } catch {
    return null;
  }
}

export async function driveConfigured(): Promise<boolean> {
  return (await getDriveConfig()) !== null;
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** Mint a short-lived access token from the service-account key (RS256 JWT). */
async function accessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(account.private_key).toString("base64url");

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new DriveError(`Google token exchange failed (${res.status}): ${body.slice(0, 200)}`, 502);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new DriveError("Google returned no access token.", 502);
  return data.access_token;
}

async function api<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new DriveError(`Drive API ${res.status}: ${body.slice(0, 300)}`, res.status === 404 ? 404 : 502);
  }
  return (await res.json()) as T;
}

export interface DriveFile {
  id: string;
  name: string;
  size?: string;
  createdTime?: string;
}

/** Upload a (gzipped) archive into the backup folder. Multipart is fine for
 * our sizes — CRM-core dumps are a few MB gzipped. */
export async function uploadFile(cfg: DriveConfig, name: string, content: Buffer, mimeType: string): Promise<DriveFile> {
  const token = await accessToken(cfg.account);
  const meta = JSON.stringify({ name, parents: [cfg.folderId] });
  const boundary = "roveki-backup-" + Date.now().toString(36);
  const head = Buffer.from(
    `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--`);
  return api<DriveFile>(
    token,
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime&supportsAllDrives=true",
    {
      method: "POST",
      headers: { "content-type": `multipart/related; boundary=${boundary}` },
      body: Buffer.concat([head, content, tail]),
    },
  );
}

/** List backup archives in the folder, newest first. */
export async function listFiles(cfg: DriveConfig): Promise<DriveFile[]> {
  const token = await accessToken(cfg.account);
  const q = encodeURIComponent(`'${cfg.folderId}' in parents and trashed = false`);
  const data = await api<{ files: DriveFile[] }>(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=200&fields=files(id,name,size,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
  );
  return data.files ?? [];
}

/** Download an archive's raw bytes. */
export async function downloadFile(cfg: DriveConfig, fileId: string): Promise<Buffer> {
  const token = await accessToken(cfg.account);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new DriveError(`Drive download ${res.status}: ${body.slice(0, 200)}`, res.status === 404 ? 404 : 502);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteFile(cfg: DriveConfig, fileId: string): Promise<void> {
  const token = await accessToken(cfg.account);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    { method: "DELETE", headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok && res.status !== 404) throw new DriveError(`Drive delete failed (${res.status}).`, 502);
}

/** Connection test: a real upload+delete round-trip. A metadata read alone
 * passes even when a service account with no storage quota of its own can't
 * actually upload (the documented My-Drive failure), so the probe writes and
 * deletes a tiny file to prove auth + scope + folder + write + quota at once. */
export async function testDrive(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = Date.now();
  const cfg = await getDriveConfig();
  if (!cfg) return { ok: false, latencyMs: 0, message: "Add the service-account JSON and folder ID first." };
  try {
    const probe = await uploadFile(cfg, `.roveki-probe-${Date.now().toString(36)}.txt`, Buffer.from("ok"), "text/plain");
    await backgroundOp(`drive probe cleanup ${probe.id}`, () => deleteFile(cfg, probe.id));
    return { ok: true, latencyMs: Date.now() - start, message: "Connected — upload verified." };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Drive test failed.";
    const hint = /quota|storage/i.test(msg)
      ? " — a service account has no Drive storage of its own; back up into a Shared Drive folder (or use domain-wide delegation)."
      : "";
    return { ok: false, latencyMs: Date.now() - start, message: msg + hint };
  }
}
