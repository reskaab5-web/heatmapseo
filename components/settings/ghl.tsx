"use client";

import { useEffect, useState } from "react";
import type { GhlView } from "@/tools/outreach/types";
import { api, btnDanger, btnPrimary, btnQuiet, card, CardHead, input, Note, Pill } from "./parts";

const SCOPES = ["View Contacts", "Edit Contacts", "View Opportunities", "Edit Opportunities", "Edit Conversation Messages", "View Locations", "View Custom Fields"];
const EMPTY = { token: "", locationId: "", senderName: "", bookingUrl: "" };
const FIELDS: { name: keyof typeof EMPTY; text: string; secret?: boolean }[] = [
  { name: "token", text: "Private Integration token", secret: true },
  { name: "locationId", text: "Location ID" },
  { name: "senderName", text: "Name that signs the email" },
  { name: "bookingUrl", text: "Booking link" },
];

/** GoHighLevel: where "Scan and send" puts the contact and sends from. The token never comes back from the server. */
export function GhlCard() {
  const [ghl, setGhl] = useState<GhlView | null | undefined>(undefined);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ ghl: GhlView | null }>("/ghl")
      .then((r) => alive && setGhl(r.ghl))
      .catch(() => alive && setGhl(null));
    return () => {
      alive = false;
    };
  }, []);

  if (ghl === undefined) return null;
  const editing = form ?? (ghl ? null : EMPTY);
  const run = async (fn: () => Promise<{ ghl: GhlView | null }>, done: string) => {
    setBusy(true);
    setNote(null);
    try {
      setGhl((await fn()).ghl);
      setForm(null);
      setNote({ ok: true, text: done });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "That didn't work." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="GoHighLevel" className={`${card} p-5`}>
      <CardHead
        title="GoHighLevel"
        tip={
          <>
            Lets Scan and send save the contact and opportunity, and send the email from your account. In GoHighLevel: Settings, Private Integrations, Create. Turn on: {SCOPES.join(", ")}. The token is encrypted before it is stored.
          </>
        }
        right={ghl ? <Pill tone="good">Connected</Pill> : <Pill tone="plain">Not connected</Pill>}
      />
      {ghl && !editing && (
        <div className="mt-4 flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 text-small">
            <div className="font-medium">{ghl.locationName}</div>
            <div>{ghl.address || "No address in your GoHighLevel business profile. Emails can't go out without one."}</div>
            <div>New prospects go to: {ghl.pipelineName ?? "no pipeline found"}</div>
            <div className="truncate">Booking link: {ghl.bookingUrl ?? "none"}</div>
          </div>
          <div className="flex gap-1">
            <button type="button" disabled={busy} onClick={() => (setForm({ token: "", locationId: ghl.locationId, senderName: ghl.senderName, bookingUrl: ghl.bookingUrl ?? "" }), setNote(null))} className={btnQuiet}>
              Change
            </button>
            <button type="button" disabled={busy} onClick={() => void run(() => api("/ghl", "DELETE"), "Removed.")} className={btnDanger}>
              Remove
            </button>
          </div>
        </div>
      )}
      {editing && (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void run(() => api("/ghl", "PUT", editing), "Connected.");
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <label key={f.name} className="block">
                <span className="mb-1.5 block text-small font-semibold">{f.text}</span>
                <input type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} data-1p-ignore placeholder={f.secret && ghl ? "Leave empty to keep the saved one" : ""} value={editing[f.name]} onChange={(e) => setForm({ ...editing, [f.name]: e.target.value })} className={input} />
              </label>
            ))}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            {ghl && (
              <button type="button" disabled={busy} onClick={() => setForm(null)} className={btnQuiet}>
                Cancel
              </button>
            )}
            <button type="submit" disabled={busy || !editing.locationId.trim() || !editing.senderName.trim() || !(editing.token.trim() || ghl)} className={btnPrimary}>
              {busy ? "Checking…" : "Connect"}
            </button>
          </div>
        </form>
      )}
      <div className="mt-2 empty:hidden">{note && <Note ok={note.ok}>{note.text}</Note>}</div>
    </section>
  );
}
