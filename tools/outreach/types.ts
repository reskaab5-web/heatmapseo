export interface Draft {
  firstName: string;
  email: string;
  phone: string;
  subject: string;
  /** The finding, in words. Editable before it goes out. */
  sentence: string;
}

export interface OutreachState {
  status: "draft" | "saved" | "sending" | "sent" | "unknown";
  draft: Draft | null;
  contactId: string | null;
  opportunityId: string | null;
  sentAt: string | null;
}

/** What the browser may know about the GoHighLevel connection. Never the token. */
export interface GhlView {
  locationId: string;
  locationName: string;
  address: string;
  senderName: string;
  bookingUrl: string | null;
  pipelineName: string | null;
}
