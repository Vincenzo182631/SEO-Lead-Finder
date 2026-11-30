/** Display names for the `source` a business was discovered through. Client-safe (no server imports). */
const SOURCE_LABELS: Record<string, string> = {
  google_places: "Google Places",
  osm: "OpenStreetMap",
  web_search: "Web search",
  csv_import: "CSV import",
  manual: "Manual entry",
  seed: "Sample data",
};
export const sourceLabel = (s: string | null | undefined) => (s ? SOURCE_LABELS[s] ?? s.replace(/_/g, " ") : "—");

export interface PickedCity { id: string; city: string; state: string; population: number | null }
