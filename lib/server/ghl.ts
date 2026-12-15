/**
 * GoHighLevel: the few calls outreach needs, on a Private Integration token the workspace saves in
 * Settings (sealed like every other key, never sent back to the browser).
 */
import type { D1 } from "./d1";
import { seal, unseal, usableSecret } from "./secrets";

export const GHL_ROW = "ghl";
const BASE = "https://services.leadconnectorhq.com";

export interface GhlConfig {
  locationId: string;
  locationName: string;
  /** Postal address for the email footer. */
  address: string;
  senderName: string;
  bookingUrl: string | null;
  pipelineId: string | null;
  pipelineName: string | null;
  /** Where a new prospect goes, and where it moves once emailed. */
  stageNew: string | null;
  stageSent: string | null;
  /** Contact field ids by key, for the heatmap_* fields that exist. */
  fields: Record<string, string>;
}

/** `sent`: the request may have reached GoHighLevel even though no usable answer came back. */
export class GhlError extends Error {
  readonly maybeSent: boolean;
  constructor(message: string, maybeSent = false) {
    super(message);
    this.maybeSent = maybeSent;
  }
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class Ghl {
  private readonly token: string;
  private readonly http: Fetch;
  private readonly base: string;
  constructor(token: string, http: Fetch = (u, i) => fetch(u, i), base = BASE) {
    this.token = token;
    this.http = http;
    this.base = base;
  }

  async call<T>(method: string, path: string, body?: unknown, version = "2021-07-28"): Promise<T> {
    let res: Response;
    try {
      res = await this.http(this.base + path, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, Version: version, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new GhlError("GoHighLevel didn't answer.", true);
    }
    const json = (await res.json().catch(() => null)) as (T & { message?: string | string[] }) | null;
    if (res.status === 401) throw new GhlError("GoHighLevel refused the token. Check it, and that it has the permissions listed in Settings.");
    if (!res.ok) {
      const m = json?.message;
      throw new GhlError(`GoHighLevel said: ${(Array.isArray(m) ? m.join(" ") : m) || `error ${res.status}`}`, res.status >= 500);
    }
    if (!json) throw new GhlError("GoHighLevel's answer couldn't be read.", true);
    return json;
  }
}

interface Pipeline {
  id: string;
  name: string;
  stages: { id: string; name: string }[];
}

/** Check a token against its sub-account and work out where prospects go. Reads only. */
export async function discover(api: Ghl, locationId: string, given: { senderName: string; bookingUrl: string | null }): Promise<GhlConfig> {
  const id = encodeURIComponent(locationId);
  const { location } = await api.call<{ location: { name?: string; address?: string; city?: string; state?: string; postalCode?: string } }>("GET", `/locations/${id}`);
  const { pipelines = [] } = await api.call<{ pipelines?: Pipeline[] }>("GET", `/opportunities/pipelines?locationId=${id}`);
  const { customFields = [] } = await api.call<{ customFields?: { id: string; fieldKey?: string }[] }>("GET", `/locations/${id}/customFields`);
  const pipe = pipelines.find((p) => /prospect/i.test(p.name)) ?? pipelines[0];
  const fields: Record<string, string> = {};
  for (const f of customFields) if (f.fieldKey?.startsWith("contact.heatmap_")) fields[f.fieldKey.slice("contact.".length)] = f.id;
  return {
    locationId,
    locationName: location?.name ?? "",
    address: [location?.address, location?.city, [location?.state, location?.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    senderName: given.senderName,
    bookingUrl: given.bookingUrl,
    pipelineId: pipe?.id ?? null,
    pipelineName: pipe?.name ?? null,
    stageNew: pipe?.stages[0]?.id ?? null,
    stageSent: pipe?.stages.find((s) => /^(contacted|sent|emailed)/i.test(s.name))?.id ?? null,
    fields,
  };
}

export async function saveGhl(db: D1, orgId: string, secret: string | undefined, token: string, config: GhlConfig, now = new Date().toISOString()) {
  if (!usableSecret(secret)) throw new Error("HEATMAPSEO_SECRET is not set");
  await db
    .prepare("INSERT INTO settings (org_id, key, value, secret, updated_at) VALUES (?1, ?2, ?3, 1, ?4) ON CONFLICT(org_id, key) DO UPDATE SET value = ?3, secret = 1, updated_at = ?4")
    .bind(orgId, GHL_ROW, await seal(secret, GHL_ROW, JSON.stringify({ token, config })), now)
    .run();
}

export async function readGhl(db: D1, orgId: string, secret: string | undefined): Promise<{ token: string; config: GhlConfig } | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE org_id = ?1 AND key = ?2").bind(orgId, GHL_ROW).first<{ value: string }>();
  const plain = row && usableSecret(secret) ? await unseal(secret, GHL_ROW, row.value) : null;
  return plain ? (JSON.parse(plain) as { token: string; config: GhlConfig }) : null;
}
