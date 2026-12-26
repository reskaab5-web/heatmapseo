"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { BusinessRow } from "@/components/business-picker";
import { btnPrimary, card } from "@/components/clients/parts";
import { Crumb, prospectHref } from "@/components/prospects/parts";
import { DemoBadge, SegmentedControl } from "@/components/ui/controls";
import { useProvider } from "@/lib/geogrid/hooks";
import { runProspect } from "@/lib/prospects/client";
import { estimateCost, fmtUsd } from "@/tools/geogrid/grid";
import type { Business } from "@/tools/geogrid/types";
import { parseAsk } from "@/tools/outreach/parse";

const label = "text-small font-semibold text-fg";
const AREAS = [
  { value: "0.5", label: "1.5 miles" },
  { value: "1", label: "3 miles" },
  { value: "2", label: "6 miles" },
] as const;
type Area = (typeof AREAS)[number]["value"];

/** One line in, a map and an email to review out. */
export function QuickScan() {
  const router = useRouter();
  const demo = useProvider() === "mock";
  const [text, setText] = useState("");
  const [area, setArea] = useState<Area>("1");
  const [found, setFound] = useState<{ keyword: string; items: Business[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const find = async () => {
    const ask = parseAsk(text);
    if (!ask) return setError('Write it like this: Cal-Air in Redlands for ac repair');
    setError(null);
    setFound(null);
    setBusy("find");
    try {
      const res = await fetch(`/api/geogrid/businesses?q=${encodeURIComponent(ask.query)}`);
      const body = (await res.json()) as { businesses?: Business[]; error?: string };
      if (body.error) throw new Error(body.error);
      if (!body.businesses?.length) throw new Error("Google Maps has no match for that. Add the city, or check the spelling.");
      setFound({ keyword: ask.keyword, items: body.businesses.slice(0, 5) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The search didn't work.");
    } finally {
      setBusy(null);
    }
  };

  const scan = async (b: Business) => {
    if (!found) return;
    setBusy(b.id);
    setError(null);
    try {
      const { prospect } = await runProspect({ business: b, keywords: [found.keyword], grid: { shape: "square", size: 7, spacing: +area, unit: "mi" }, audit: null }, () => undefined);
      router.push(`${prospectHref(prospect.id)}/email`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The scan couldn't be started.");
      setBusy(null);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Crumb page="Scan and send" />
        {demo && <DemoBadge />}
      </div>
      <div className="mx-auto max-w-[600px]">
        <h1 className="mb-5 text-[30px] font-medium tracking-[-.03em] md:text-display">Scan and send</h1>
        <section aria-label="Scan and send" className={card}>
          <form
            className="space-y-6 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void find();
            }}
          >
            <div>
              <label htmlFor="ask" className={`${label} mb-2.5 block`}>
                Which business, and what do people search for?
              </label>
              <input
                id="ask"
                autoFocus
                autoComplete="off"
                value={text}
                disabled={!!busy}
                onChange={(e) => {
                  setText(e.target.value);
                  setFound(null);
                }}
                placeholder="Cal-Air in Redlands for ac repair"
                className="h-12 w-full rounded-[12px] border border-border-strong bg-surface px-3.5 text-nav outline-none placeholder:text-fg-subtle focus:border-fg"
              />
            </div>
            <div>
              <h2 className={`${label} mb-2.5`}>How far out, each way</h2>
              <SegmentedControl label="How far out, each way" className="w-full" value={area} onChange={setArea} options={[...AREAS]} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-small font-medium">{demo ? "Demo data is free" : `A scan is about ${fmtUsd(estimateCost(49, 1, 10, "queued", "pack").usd)}`}</span>
              <button type="submit" disabled={!!busy || !text.trim()} className={`${btnPrimary} h-11 px-5 text-nav disabled:cursor-not-allowed disabled:opacity-40`}>
                <MagnifyingGlass weight="bold" className="size-4" /> {busy === "find" ? "Looking…" : "Find it"}
              </button>
            </div>
            <p aria-live="polite" className="text-small font-medium text-bad empty:hidden">
              {error}
            </p>
          </form>
          {found && (
            <div className="border-t border-border p-5">
              <h2 className={`${label} mb-1`}>Pick the right one to scan it for “{found.keyword}”</h2>
              <ul className="-mx-2">
                {found.items.map((b) => (
                  <BusinessRow key={b.id} b={b} busy={busy !== null} onClick={() => void scan(b)} />
                ))}
              </ul>
              {busy && busy !== "find" && <p className="mt-2 text-small font-medium">Starting the scan…</p>}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
