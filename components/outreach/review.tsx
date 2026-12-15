"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowSquareOut, Check, FloppyDisk, PaperPlaneTilt } from "@phosphor-icons/react";
import { btnGhost, btnPrimary, card } from "@/components/clients/parts";
import { Crumb, prospectHref } from "@/components/prospects/parts";
import { DemoBadge, focusRing } from "@/components/ui/controls";
import { ReportSkeleton } from "@/components/ui/skeleton";
import { useSavedBranding } from "@/lib/branding/client";
import { collectNow, loadBundle } from "@/lib/prospects/client";
import type { ProspectBundle } from "@/tools/prospects/types";
import { emailHtml, subjectFor } from "@/tools/outreach/email";
import type { Finding } from "@/tools/outreach/finding";
import type { Draft, GhlView, OutreachState } from "@/tools/outreach/types";

const POLL_MS = 8000;
const input = "h-10 w-full rounded-[12px] border border-border-strong bg-surface px-3 text-small outline-none placeholder:text-fg-subtle focus:border-fg disabled:bg-surface-2";

interface Info {
  state: OutreachState;
  finding: Finding | null;
  blocked: string | null;
  ghl: GhlView | null;
}
type Outcome = { state: OutreachState; note: string | null };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error || `That didn't work (${res.status}).`);
  return body;
}

function Field({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-small font-semibold">{name}</span>
      {children}
    </label>
  );
}

export function OutreachReview({ id }: { id: string }) {
  const api = `/api/prospects/${encodeURIComponent(id)}/outreach`;
  const branding = useSavedBranding();
  const [bundle, setBundle] = useState<ProspectBundle | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [b, i] = await Promise.all([loadBundle(id), call<Info>(api)]);
    return { b, i };
  }, [id, api]);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async (collect: boolean) => {
      if (collect) await collectNow();
      try {
        const { b, i } = await load();
        if (!alive) return;
        setBundle(b);
        setInfo(i);
        if (b.scans.some((s) => s.status === "running")) timer = window.setTimeout(() => void tick(true), POLL_MS);
        else setDraft((d) => d ?? i.state.draft ?? { firstName: "", email: "", phone: "", subject: subjectFor(b.prospect.business.name), sentence: i.finding?.sentence ?? "" });
      } catch (e) {
        if (alive) setFailed(e instanceof Error ? e.message : "This couldn't be loaded.");
      }
    };
    void tick(false);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [load]);

  if (failed) return <p className={`${card} p-5 text-small font-medium`}>{failed}</p>;
  if (!bundle || !info || !branding) return <ReportSkeleton split="lg:grid-cols-1" />;

  const b = bundle.prospect.business;
  const head = (
    <div className="mb-5 flex flex-wrap items-center gap-2.5">
      <Crumb page={`Email ${b.name}`} />
      <h1 className="text-[24px] font-medium tracking-[-.02em]">{b.name}</h1>
      {bundle.prospect.provider === "mock" && <DemoBadge />}
      <div className="flex-1" />
      <Link href={prospectHref(id)} className={btnGhost}>
        Full report
      </Link>
    </div>
  );
  const running = bundle.scans.filter((s) => s.status === "running");
  if (running.length || !draft) {
    const s = running[0] ?? bundle.scans[0];
    return (
      <>
        {head}
        <div role="status" className={`${card} p-5 text-small font-medium`}>
          Scanning Google Maps: {s?.points.length ?? 0} of {s?.total ?? 0} spots in. This usually takes about five minutes, and you can leave and come back.
        </div>
      </>
    );
  }

  const { state, finding, ghl, blocked } = info;
  const scan = bundle.scans.find((s) => s.id === finding?.scanId) ?? bundle.scans[0];
  const sent = state.status === "sent" || state.status === "sending";
  const ready = !sent && !blocked && !!ghl && /\S+@\S+\.\S+/.test(draft.email) && !!draft.sentence.trim() && !!draft.subject.trim();
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setDraft({ ...draft, [k]: e.target.value });
    setConfirm(false);
    setNote(null);
  };
  const act = async (action: "save" | "send") => {
    setBusy(action);
    setNote(null);
    try {
      const out = await call<Outcome>(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, draft, force: state.status === "unknown" }) });
      setInfo({ ...info, state: out.state });
      setNote({ ok: true, text: out.note ?? (action === "send" ? `Sent to ${draft.email}.` : "Saved to GoHighLevel. Nothing was emailed.") });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "That didn't work." });
      // The server may have moved on (a send that got no answer): show where it really stands.
      const fresh = await call<Info>(api).catch(() => null);
      if (fresh) setInfo(fresh);
    } finally {
      setBusy(null);
      setConfirm(false);
    }
  };
  const html = emailHtml({
    firstName: draft.firstName,
    sentence: draft.sentence,
    keyword: scan.keyword,
    imageUrl: `${window.location.origin}/api/geogrid/scans/${encodeURIComponent(scan.id)}/heatmap.png`,
    reportUrl: `${window.location.origin}${prospectHref(id)}`,
    bookingUrl: ghl?.bookingUrl ?? null,
    senderName: ghl?.senderName ?? "Your name",
    company: branding.name ?? ghl?.locationName ?? "",
    address: ghl?.address || "Your business address",
    color: branding.color,
  });

  return (
    <>
      {head}
      <div className="grid items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <section aria-label="Who it goes to" className={`${card} space-y-4 p-5`}>
          <div className="grid grid-cols-2 gap-3">
            <Field name="First name">
              <input value={draft.firstName} disabled={sent} onChange={set("firstName")} autoComplete="off" className={input} />
            </Field>
            <Field name="Phone (optional)">
              <input value={draft.phone} disabled={sent} onChange={set("phone")} autoComplete="off" type="tel" className={input} />
            </Field>
          </div>
          <Field name="Email">
            <input value={draft.email} disabled={sent} onChange={set("email")} autoComplete="off" type="email" className={input} />
          </Field>
          <Field name="Subject">
            <input value={draft.subject} disabled={sent} onChange={set("subject")} className={input} />
          </Field>
          <Field name="What the map shows">
            <textarea value={draft.sentence} disabled={sent} onChange={set("sentence")} rows={4} className={`${input} h-auto py-2 leading-[1.5]`} />
          </Field>
          {finding ? (
            <a href={finding.checkUrl} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 rounded text-small font-medium underline underline-offset-2 ${focusRing}`}>
              Check that spot on Google Maps <ArrowSquareOut weight="bold" className="size-3.5" />
            </a>
          ) : (
            <p className="text-small font-medium">This map has no clear weak spot. They may already rank well here, so this one may not be worth sending.</p>
          )}

          <div className="space-y-3 border-t border-border pt-4">
            {blocked && <p className="rounded-inset bg-warn-soft p-3 text-small font-medium">{blocked}</p>}
            {!ghl && (
              <p className="rounded-inset bg-surface-2 p-3 text-small font-medium">
                <Link href="/settings" className="underline underline-offset-2">
                  Connect GoHighLevel
                </Link>{" "}
                to save and send from here.
              </p>
            )}
            {sent ? (
              <p className="flex items-center gap-2 text-small font-semibold">
                <Check weight="bold" className="size-4" /> {state.status === "sent" ? `Sent to ${state.draft?.email}` : "Sending"}
              </p>
            ) : confirm ? (
              <div className="rounded-inset bg-surface-2 p-3">
                <p className="text-small font-semibold">
                  {state.status === "unknown" ? "The last try may have gone out. Have you checked the conversation in GoHighLevel? " : ""}
                  Send this to {draft.email} now?
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={!!busy} onClick={() => void act("send")} className={btnPrimary}>
                    {busy === "send" ? "Sending…" : "Yes, send it"}
                  </button>
                  <button type="button" disabled={!!busy} onClick={() => setConfirm(false)} className={btnGhost}>
                    Not yet
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!ready || !!busy} onClick={() => setConfirm(true)} className={`${btnPrimary} disabled:opacity-40`}>
                  <PaperPlaneTilt weight="fill" className="size-4" /> Send
                </button>
                <button type="button" disabled={!ready || !!busy} onClick={() => void act("save")} className={`${btnGhost} disabled:opacity-40`}>
                  <FloppyDisk weight="bold" className="size-4" /> {busy === "save" ? "Saving…" : "Save to GoHighLevel"}
                </button>
              </div>
            )}
            <p role="status" aria-live="polite" className={`text-small font-medium empty:hidden ${note?.ok ? "text-good" : "text-bad"}`}>
              {note?.text}
            </p>
          </div>
        </section>

        <section aria-label="The email" className={`${card} overflow-hidden`}>
          <div className="border-b border-border px-5 py-3 text-small">
            <span className="font-semibold">{draft.subject || "No subject"}</span>
            <span className="block text-caption text-fg-muted">To {draft.email || "no one yet"}</span>
          </div>
          <iframe title="Email preview" srcDoc={`<!doctype html><base target="_blank"><body style="margin:20px;background:#fff">${html}</body>`} sandbox="allow-same-origin allow-popups" onLoad={(e) => fit(e.currentTarget)} className="block min-h-[640px] w-full bg-white" />
        </section>
      </div>
    </>
  );
}

/** As tall as the email, including once its picture has loaded. */
function fit(frame: HTMLIFrameElement) {
  const doc = frame.contentDocument;
  if (doc) frame.style.height = `${doc.documentElement.scrollHeight + 4}px`;
}
