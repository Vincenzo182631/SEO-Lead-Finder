import { sql } from "drizzle-orm";
import { db } from "@/db";
import { locations } from "@/db/schema";
import { createOrgWithOwner } from "@/server/provision";

export async function resetDb() {
  await db.execute(sql`truncate table organizations, users, locations restart identity cascade`);
}

export async function makeOrg(name = "Test Agency") {
  const email = `owner-${Math.random().toString(36).slice(2, 10)}@test.local`;
  const { orgId, userId } = await createOrgWithOwner({ orgName: name, name: "Olivia Owner", email, password: "correct-horse-battery" });
  return { orgId, userId, email };
}

export async function makeLocation(city = "Orlando", state = "FL") {
  const [l] = await db.insert(locations).values({ city, state, lat: 28.538, lng: -81.379, population: 270000 }).onConflictDoNothing().returning();
  if (l) return l;
  const [e] = await db.select().from(locations).where(sql`${locations.city} = ${city} and ${locations.state} = ${state}`);
  return e;
}

export const page = (opts: { title?: string; h1?: string; body?: string; head?: string } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8">${opts.title === undefined ? "" : `<title>${opts.title}</title>`}${opts.head ?? ""}</head><body>${opts.h1 ? `<h1>${opts.h1}</h1>` : ""}${opts.body ?? ""}</body></html>`;

/** A deliberately weak local-business site: no viewport, no meta description, no schema, no CTA, no form. */
export const WEAK_SITE = page({
  title: "Home", h1: "Welcome",
  body: `<font size="2"><center>Sunrise Roofing</center></font><table><tr><td><table><tr><td>We fix roofs. Call us.</td></tr></table></td></tr></table>
    <p>Phone: (407) 555-0142</p><a href="/services.html">Services</a><a href="/about.html">About</a><a href="mailto:info@sunriseroofing.test">Email us</a><p>Copyright 2016 Sunrise Roofing</p>`,
});

/** A strong site: responsive, schema, CTAs, form, FAQ, reviews, local targeting. */
export const STRONG_SITE = page({
  title: "Roofing Company in Orlando, FL | Apex Roofing", h1: "Orlando Roofing Company You Can Trust",
  head: `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Apex Roofing is a licensed and insured roofing company in Orlando, FL offering roof repair, replacement and free inspections."><link rel="canonical" href="https://apexroofing.test/"><link rel="icon" href="/favicon.ico"><meta property="og:title" content="Apex Roofing"><meta property="og:image" content="https://apexroofing.test/og.jpg">
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"RoofingContractor","name":"Apex Roofing","telephone":"(407) 555-0199","address":{"streetAddress":"100 Main St","addressLocality":"Orlando","addressRegion":"FL","postalCode":"32801"},"sameAs":["https://facebook.com/apexroofing"],"geo":{"latitude":28.5,"longitude":-81.3},"openingHours":"Mo-Fr 08:00-17:00","aggregateRating":{"ratingValue":4.9,"reviewCount":212}},{"@type":"FAQPage"},{"@type":"Service"}]}</script>`,
  body: `<nav><a href="/roof-repair/">Roof Repair Services</a><a href="/roof-replacement/">Roof Replacement Services</a><a href="/commercial-roofing/">Commercial Roofing Service</a><a href="/about/">About Us</a><a href="/contact/">Contact</a><a href="/faq/">FAQ</a><a href="/blog/">Blog</a><a href="/service-areas/">Service Areas</a><a href="/reviews/">Reviews</a><a href="/privacy/">Privacy Policy</a></nav>
    <a href="tel:4075550199">(407) 555-0199</a><a href="/contact/">Get a Free Estimate</a><button>Schedule an Inspection</button>
    <h2>Roof repair in Orlando</h2><h2>Why homeowners choose us</h2><h2>How much does a new roof cost in Orlando?</h2><h2>How long does a roof replacement take?</h2><h2>Do you offer financing?</h2><h2>What our customers say</h2>
    <p>${"Apex Roofing has served Orlando homeowners since 2004. You get licensed and insured crews, a written warranty and a free roof inspection. Our Orlando team repairs storm damage and replaces shingle, tile and metal roofs across Orange County. ".repeat(14)}</p>
    <p>Rated 4.9 stars on Google reviews. Testimonials from customers in Winter Park and Orlando. 100 Main St, Orlando, FL 32801.</p>
    <form><input type="email" name="email"><textarea name="message"></textarea><input type="submit" value="Request a quote"></form>
    <img src="/a.jpg" alt="Roof replacement in Orlando" loading="lazy" width="400" height="300"><iframe src="https://www.google.com/maps/embed?pb=1"></iframe><p>© ${new Date().getFullYear()} Apex Roofing</p><a href="https://facebook.com/apexroofing">Facebook</a>`,
});
