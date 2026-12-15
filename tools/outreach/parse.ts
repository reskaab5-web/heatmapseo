/** "Scan Cal-Air in Redlands for ac repair" → what to look up and what to search for. Null when there is no "for …". */
export function parseAsk(text: string): { query: string; keyword: string } | null {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/^(please\s+)?(scan|check|map|run)\s+/i, "");
  // The last " for " splits it, so "Plumbing for Less in Yucaipa for drain cleaning" still reads right.
  const at = t.toLowerCase().lastIndexOf(" for ");
  if (at < 1) return null;
  const query = t.slice(0, at).trim().replace(/\s+in\s+(?=[^]*$)/i, " ");
  const keyword = t.slice(at + 5).trim().toLowerCase();
  return query.length >= 3 && keyword.length >= 2 ? { query, keyword } : null;
}
