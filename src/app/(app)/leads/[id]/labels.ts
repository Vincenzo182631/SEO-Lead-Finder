export const SOURCE_LABELS: Record<string, string> = {
  google_places: "Google Places",
  osm: "OpenStreetMap",
  web_search: "Web search",
  csv_import: "CSV import",
  manual: "Added manually",
  seed: "Sample data",
};

export const STEP_LABELS: Record<string, string> = {
  initial: "Initial outreach",
  follow_up_1: "First follow-up",
  insight: "Additional insight",
  final: "Final follow-up",
  re_engage: "Re-engagement",
  reply: "Reply",
  manual: "Manual message",
};

export const INTENT_LABELS: Record<string, string> = {
  positive: "Interested",
  pricing_request: "Asked about pricing",
  info_request: "Asked for information",
  not_interested: "Not interested",
  unsubscribe: "Unsubscribe request",
  contact_later: "Asked to be contacted later",
  out_of_office: "Out of office",
  bounce: "Delivery failure",
  other: "Other",
};

/** `<input type="datetime-local">` / `type="date"` values in the viewer's local time. */
export const toLocalInput = (d: Date | string | null | undefined, withTime = true): string => {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(x.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  return withTime ? `${date}T${p(x.getHours())}:${p(x.getMinutes())}` : date;
};
