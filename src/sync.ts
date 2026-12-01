import { AppData } from "./types";

const SYNC_KEY = "masrofy-sync-v1";

export interface SyncSettings {
  endpoint: string;
  secret: string;
}

export interface SyncStatus {
  state: "idle" | "busy" | "error" | "ok";
  message: string; // Arabic, shown in the UI
  lastSyncAt: number | null;
  rev: number | null;
}

export function loadSyncSettings(): SyncSettings {
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    if (!raw) return { endpoint: "", secret: "" };
    const p = JSON.parse(raw);
    return {
      endpoint: typeof p.endpoint === "string" ? p.endpoint : "",
      secret: typeof p.secret === "string" ? p.secret : "",
    };
  } catch {
    return { endpoint: "", secret: "" };
  }
}

export function saveSyncSettings(s: SyncSettings) {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify(s));
  } catch {
    /* best effort */
  }
}

export function loadLastStatus(): SyncStatus {
  try {
    const raw = localStorage.getItem(SYNC_KEY + ":status");
    if (raw) return { ...emptyStatus(), ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return emptyStatus();
}

export function emptyStatus(): SyncStatus {
  return { state: "idle", message: "", lastSyncAt: null, rev: null };
}

function remember(s: SyncStatus) {
  try {
    localStorage.setItem(SYNC_KEY + ":status", JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function headers(s: SyncSettings): HeadersInit {
  return {
    authorization: "Bearer " + s.secret,
    "content-type": "application/json",
  };
}

const base = (s: SyncSettings) => s.endpoint.replace(/\/+$/, "");

/** Push the local full snapshot to the Worker (one-way, id-safe). */
export async function pushToWorker(s: SyncSettings, data: AppData): Promise<SyncStatus> {
  const started = { ...emptyStatus(), state: "busy" as const, message: "جارٍ المزامنة…" };
  remember(started);
  try {
    const r = await fetch(base(s) + "/api/v1/sync", {
      method: "POST",
      headers: headers(s),
      body: JSON.stringify(data),
    });
    if (!r.ok) {
      const st: SyncStatus = { ...emptyStatus(), state: "error", message: "فشل الحفظ: " + r.status };
      remember(st);
      return st;
    }
    const j = await r.json().catch(() => null);
    const st: SyncStatus = {
      ...emptyStatus(),
      state: "ok",
      message: "تمت المزامنة",
      rev: typeof j?.rev === "number" ? j.rev : null,
      lastSyncAt: Date.now(),
    };
    remember(st);
    return st;
  } catch {
    const st: SyncStatus = { ...emptyStatus(), state: "error", message: "لا يوجد اتصال بالخادم" };
    remember(st);
    return st;
  }
}

interface WorkerData {
  rev: number;
  data: AppData;
}

/** Pull the shared store; `seen` are ids this device already knows. Returns null when nothing changed. */
export async function pullFromWorker(
  s: SyncSettings,
  seen: Set<string>
): Promise<{ data: AppData; fresh: boolean; rev: number | null }> {
  const r = await fetch(base(s) + "/api/v1/data", { headers: headers(s) });
  if (!r.ok) throw new Error("pull failed: " + r.status);
  const j = (await r.json()) as { rev: number; data: AppData };
  const d = j.data;
  const hasFresh =
    (d.expenses || []).some((e) => e.id && !seen.has(e.id)) ||
    (d.budgetExtras || []).some((x) => x.id && !seen.has(x.id));
  return { data: d, fresh: hasFresh, rev: j.rev };
}

export function knownExpenseIds(d: AppData): Set<string> {
  const ids = new Set<string>();
  for (const e of d.expenses || []) if (e.id) ids.add(e.id);
  for (const x of d.budgetExtras || []) if (x.id) ids.add(x.id);
  return ids;
}
