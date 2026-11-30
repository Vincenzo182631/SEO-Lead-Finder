export const metadata = { title: "About our crawler", robots: { index: false } };

export default function BotPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 text-sm leading-relaxed text-fg">
      <h1 className="mb-4 text-xl font-semibold">LeadEngineBot</h1>
      <p className="mb-3 text-muted">LeadEngineBot is a low-volume crawler that reviews publicly accessible business websites to assess their technical health and search readiness.</p>
      <ul className="list-disc space-y-1.5 pl-5 text-muted">
        <li>It identifies itself with the user agent token <code>LeadEngineBot</code>.</li>
        <li>It obeys <code>robots.txt</code>. To exclude it, add <code>User-agent: LeadEngineBot</code> / <code>Disallow: /</code>.</li>
        <li>It fetches a handful of pages per site, never submits forms, and never attempts to pass logins, paywalls or CAPTCHAs.</li>
        <li>It only reads contact details a business publishes about itself.</li>
      </ul>
    </main>
  );
}
