// src/lib/gtasks/client.ts
//
// Google Tasks API v1 client — raw fetch, no SDK (mirrors lib/gcal/client.ts).
// The OAuth flow (connect, refresh, token storage) is shared with Google Calendar
// via lib/gcal — the same connection grants both scopes. This file only wraps the
// Tasks REST endpoints used by the two-way sync.

const BASE = "https://tasks.googleapis.com/tasks/v1";

export class GTasksError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "GTasksError";
    this.status = status;
  }
}

export interface GTaskList {
  id: string;
  title: string;
}

export interface GTask {
  id: string;
  title?: string;
  notes?: string;
  status?: "needsAction" | "completed";
  due?: string; // RFC3339; Google only honours the date part
  completed?: string; // RFC3339 when completed
  updated?: string;
  deleted?: boolean;
  hidden?: boolean;
}

interface TasksListResponse {
  items?: GTask[];
  nextPageToken?: string;
}

async function req<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new GTasksError(`Google Tasks ${init?.method ?? "GET"} ${path} failed (${res.status}): ${body.slice(0, 200)}`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/* ------------------------------- task lists ----------------------------- */

export async function listTaskLists(token: string): Promise<GTaskList[]> {
  const d = await req<{ items?: GTaskList[] }>(token, "/users/@me/lists?maxResults=100");
  return d.items ?? [];
}

export function insertTaskList(token: string, title: string): Promise<GTaskList> {
  return req<GTaskList>(token, "/users/@me/lists", { method: "POST", body: JSON.stringify({ title }) });
}

/* --------------------------------- tasks -------------------------------- */

export function listTasks(
  token: string,
  listId: string,
  opts: { showCompleted?: boolean; showHidden?: boolean; pageToken?: string } = {},
): Promise<TasksListResponse> {
  const p = new URLSearchParams({ maxResults: "100" });
  if (opts.showCompleted) p.set("showCompleted", "true");
  if (opts.showHidden) p.set("showHidden", "true");
  if (opts.pageToken) p.set("pageToken", opts.pageToken);
  return req<TasksListResponse>(token, `/lists/${encodeURIComponent(listId)}/tasks?${p.toString()}`);
}

export function insertTask(token: string, listId: string, body: Partial<GTask>): Promise<GTask> {
  return req<GTask>(token, `/lists/${encodeURIComponent(listId)}/tasks`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function patchTask(token: string, listId: string, taskId: string, body: Partial<GTask>): Promise<GTask> {
  return req<GTask>(token, `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteTask(token: string, listId: string, taskId: string): Promise<void> {
  const res = await fetch(`${BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  // 404/410 = already gone — treat as success.
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new GTasksError(`Google Tasks delete failed (${res.status})`, res.status);
  }
}
