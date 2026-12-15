-- Email outreach for a prospect report (lib/server/outreach.ts): one row per report.
--   status  draft, saved (contact and opportunity are in GoHighLevel), sending, sent,
--           or unknown (the send call got no answer, so it may have gone out)
--   data    the draft as last saved, and the GoHighLevel ids it produced
CREATE TABLE IF NOT EXISTS outreach (
  prospect_id  TEXT NOT NULL,
  org_id       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',
  data         TEXT NOT NULL DEFAULT '{}',
  sent_at      TEXT,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (org_id, prospect_id)
);
