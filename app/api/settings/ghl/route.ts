import { crossSite, getSettingsDb, heatmapseoSecret } from "@/lib/server/app-settings";
import { json } from "@/lib/server/db";
import { discover, Ghl, GHL_ROW, type GhlConfig, readGhl, saveGhl } from "@/lib/server/ghl";
import { usableSecret } from "@/lib/server/secrets";
import { deleteSettings } from "@/lib/server/settings";
import { apiWorkspace, MANAGERS } from "@/lib/server/workspace";
import type { GhlView } from "@/tools/outreach/types";
import { envOnly } from "@/tools/geogrid/providers";

export const dynamic = "force-dynamic";

const view = (c: GhlConfig): GhlView => ({ locationId: c.locationId, locationName: c.locationName, address: c.address, senderName: c.senderName, bookingUrl: c.bookingUrl, pipelineName: c.pipelineName });
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function setup(request: Request) {
  if (crossSite(request)) return json({ error: "Cross-site request refused" }, 403);
  const ws = await apiWorkspace(MANAGERS);
  if (ws instanceof Response) return ws;
  const db = await getSettingsDb();
  if (!db) return json({ error: "No database is configured" }, 501);
  return { ws, db };
}

export async function GET(request: Request) {
  const s = await setup(request);
  if (s instanceof Response) return s;
  const saved = await readGhl(s.db, s.ws.id, heatmapseoSecret());
  return json({ ghl: saved ? view(saved.config) : null });
}

/** Connect, or change the name and booking link. Without a new token the saved one is kept. Tested before it is stored. */
export async function PUT(request: Request) {
  const s = await setup(request);
  if (s instanceof Response) return s;
  const secret = heatmapseoSecret();
  if (!usableSecret(secret)) return json({ error: "Keys can't be saved right now: the server's HEATMAPSEO_SECRET isn't set." }, 409);
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const token = text(body.token, 300) || (await readGhl(s.db, s.ws.id, secret))?.token;
  const locationId = text(body.locationId, 64);
  const senderName = text(body.senderName, 80);
  const bookingUrl = text(body.bookingUrl, 400) || null;
  if (!token || !/^[A-Za-z0-9]{8,64}$/.test(locationId)) return json({ error: "Enter the token and the location ID." }, 400);
  if (!senderName) return json({ error: "Enter the name that signs the email." }, 400);
  if (bookingUrl && !/^https:\/\/\S+$/i.test(bookingUrl)) return json({ error: "The booking link has to start with https://" }, 400);
  try {
    const config = await discover(new Ghl(token, undefined, envOnly("GHL_API_BASE")), locationId, { senderName, bookingUrl });
    await saveGhl(s.db, s.ws.id, secret, token, config);
    return json({ ghl: view(config) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "That didn't work." }, 422);
  }
}

export async function DELETE(request: Request) {
  const s = await setup(request);
  if (s instanceof Response) return s;
  await deleteSettings(s.db, s.ws.id, [GHL_ROW]).run();
  return json({ ghl: null });
}
