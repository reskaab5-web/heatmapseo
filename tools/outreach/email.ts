/** The email an owner gets: the finding, their map, one button. The same function draws the preview and the real thing. */
export interface EmailParts {
  firstName: string;
  sentence: string;
  keyword: string;
  imageUrl: string;
  reportUrl: string;
  bookingUrl: string | null;
  senderName: string;
  company: string;
  /** The sender's postal address: a commercial email has to carry one. */
  address: string;
  color: string | null;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const subjectFor = (business: string) => `${business} on Google Maps`;

export function emailHtml(e: EmailParts): string {
  const color = e.color && /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : "#1f3a5f";
  const p = (html: string, extra = "") => `<p style="margin:0 0 16px;${extra}">${html}</p>`;
  return [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#222;max-width:560px">`,
    p(`Hi ${esc(e.firstName.trim() || "there")},`),
    p(`I searched "${esc(e.keyword)}" on Google Maps from spots all around your area to see where you come up.`),
    p(esc(e.sentence), "font-weight:bold"),
    `<a href="${esc(e.reportUrl)}"><img src="${esc(e.imageUrl)}" alt="Map of where you rank for ${esc(e.keyword)}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:1px solid #ddd;border-radius:8px;margin:0 0 8px"></a>`,
    p(`The number on each dot is your rank when someone searches from there. The lower the number, the closer you are to the top. <a href="${esc(e.reportUrl)}" style="color:${color}">See the full map</a>`, "font-size:14px;color:#555"),
    p("Want to see who's getting those calls, and what I'd fix first?"),
    e.bookingUrl ? `<p style="margin:0 0 24px"><a href="${esc(e.bookingUrl)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:6px">Pick a time to talk</a></p>` : p("Just reply and I'll set up a time."),
    p(`${esc(e.senderName)}<br>${esc(e.company)}`),
    `<p style="margin:0;font-size:12px;color:#777">${esc(e.address)}<br>Not interested? Reply "no thanks" and I won't email again.</p>`,
    `</div>`,
  ].join("");
}
