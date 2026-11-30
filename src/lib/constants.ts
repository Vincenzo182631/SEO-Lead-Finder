export const PIPELINE_STAGES = [
  { key: "discovered", name: "Discovered", kind: "open" },
  { key: "researching", name: "Researching", kind: "open" },
  { key: "auditing", name: "Auditing", kind: "open" },
  { key: "qualified", name: "Qualified", kind: "open" },
  { key: "ready_for_outreach", name: "Ready for Outreach", kind: "open" },
  { key: "email_drafted", name: "Email Drafted", kind: "open" },
  { key: "contacted", name: "Contacted", kind: "open" },
  { key: "follow_up_1", name: "Follow-up 1", kind: "open" },
  { key: "follow_up_2", name: "Follow-up 2", kind: "open" },
  { key: "interested", name: "Interested", kind: "open" },
  { key: "meeting_scheduled", name: "Meeting Scheduled", kind: "open" },
  { key: "proposal_sent", name: "Proposal Sent", kind: "open" },
  { key: "negotiation", name: "Negotiation", kind: "open" },
  { key: "won", name: "Won", kind: "won" },
  { key: "lost", name: "Lost", kind: "lost" },
  { key: "nurture", name: "Nurture", kind: "parked" },
  { key: "do_not_contact", name: "Do Not Contact", kind: "parked" },
] as const;
export type StageKey = (typeof PIPELINE_STAGES)[number]["key"];
export const STAGE_ORDER: Record<string, number> = Object.fromEntries(PIPELINE_STAGES.map((s, i) => [s.key, i]));
export const stageName = (key: string) => PIPELINE_STAGES.find((s) => s.key === key)?.name ?? key;

export const WEBSITE_STATUSES = {
  no_website: "No Website",
  needs_redesign: "Website Needs Redesign",
  technical_issues: "Website Has Technical Issues",
  needs_seo: "Website Needs SEO",
  strong: "Strong Digital Presence",
  needs_investigation: "Needs Further Investigation",
} as const;
export type WebsiteStatus = keyof typeof WEBSITE_STATUSES;

export const LEAD_CATEGORIES = [
  { key: "hot", name: "Hot Lead", min: 90 },
  { key: "high_priority", name: "High Priority", min: 75 },
  { key: "qualified", name: "Qualified", min: 60 },
  { key: "nurture", name: "Nurture", min: 40 },
  { key: "low_priority", name: "Low Priority", min: 0 },
] as const;
export const leadCategoryFor = (score: number) => LEAD_CATEGORIES.find((c) => score >= c.min)!.key;
export const leadCategoryName = (key: string | null | undefined) => LEAD_CATEGORIES.find((c) => c.key === key)?.name ?? "Unscored";

export const SERVICES = {
  website_development: "Website Development",
  website_redesign: "Website Redesign",
  local_seo: "Local SEO",
  technical_seo: "Technical SEO",
  seo_geo_aeo: "SEO + GEO + AEO",
  full_growth: "Full Digital Growth Package",
} as const;
export type ServiceKey = keyof typeof SERVICES;

/** Default price book (USD cents). Deal estimates come ONLY from this user-editable list — never from guesses about the prospect. */
export const DEFAULT_PRICE_BOOK: Record<ServiceKey, number> = {
  website_development: 450000,
  website_redesign: 600000,
  local_seo: 960000,
  technical_seo: 350000,
  seo_geo_aeo: 1800000,
  full_growth: 3000000,
};

export const SCORING_FACTORS = [
  { key: "website", label: "Website quality and condition", weight: 15 },
  { key: "seo", label: "SEO opportunities", weight: 20 },
  { key: "local", label: "Local search opportunities", weight: 15 },
  { key: "aeoGeo", label: "AEO/GEO opportunities", weight: 15 },
  { key: "legitimacy", label: "Business legitimacy and activity", weight: 10 },
  { key: "commercial", label: "Potential commercial value", weight: 15 },
  { key: "contact", label: "Contact information availability", weight: 5 },
  { key: "competitive", label: "Competitive opportunity", weight: 5 },
] as const;
export type ScoringFactor = (typeof SCORING_FACTORS)[number]["key"];
export const DEFAULT_WEIGHTS = Object.fromEntries(SCORING_FACTORS.map((f) => [f.key, f.weight])) as Record<ScoringFactor, number>;

/**
 * Industry catalogue. `value` (1–5) is a coarse, documented prior for typical customer lifetime value in the
 * vertical — used only inside the "potential commercial value" factor and always shown as an industry-level
 * assumption, never as a claim about a specific business.
 */
export const INDUSTRIES: Array<{ key: string; name: string; search: string; google: string[]; osm: string[]; value: number }> = [
  { key: "roofing", name: "Roofing Companies", search: "roofing company", google: ["roofing_contractor"], osm: ["craft=roofer"], value: 5 },
  { key: "dental", name: "Dental Clinics", search: "dentist", google: ["dentist", "dental_clinic"], osm: ["amenity=dentist", "healthcare=dentist"], value: 5 },
  { key: "law", name: "Law Firms", search: "law firm", google: ["lawyer"], osm: ["office=lawyer"], value: 5 },
  { key: "hotels", name: "Hotels", search: "hotel", google: ["hotel", "lodging"], osm: ["tourism=hotel", "tourism=motel"], value: 4 },
  { key: "plumbing", name: "Plumbers", search: "plumber", google: ["plumber"], osm: ["craft=plumber"], value: 4 },
  { key: "hvac", name: "HVAC Contractors", search: "hvac contractor", google: ["hvac_contractor"], osm: ["craft=hvac"], value: 5 },
  { key: "electricians", name: "Electricians", search: "electrician", google: ["electrician"], osm: ["craft=electrician"], value: 4 },
  { key: "landscaping", name: "Landscaping", search: "landscaping company", google: ["landscaper"], osm: ["craft=gardener", "shop=garden_centre"], value: 3 },
  { key: "auto_repair", name: "Auto Repair Shops", search: "auto repair shop", google: ["car_repair"], osm: ["shop=car_repair"], value: 3 },
  { key: "med_spa", name: "Med Spas", search: "med spa", google: ["medical_spa", "spa"], osm: ["leisure=spa", "shop=beauty"], value: 4 },
  { key: "chiropractic", name: "Chiropractors", search: "chiropractor", google: ["chiropractor"], osm: ["healthcare=chiropractor"], value: 4 },
  { key: "real_estate", name: "Real Estate Agencies", search: "real estate agency", google: ["real_estate_agency"], osm: ["office=estate_agent"], value: 5 },
  { key: "restaurants", name: "Restaurants", search: "restaurant", google: ["restaurant"], osm: ["amenity=restaurant"], value: 2 },
  { key: "veterinary", name: "Veterinary Clinics", search: "veterinarian", google: ["veterinary_care"], osm: ["amenity=veterinary"], value: 4 },
  { key: "accounting", name: "Accounting Firms", search: "accounting firm", google: ["accounting"], osm: ["office=accountant", "office=tax_advisor"], value: 4 },
  { key: "contractors", name: "General Contractors", search: "general contractor", google: ["general_contractor"], osm: ["craft=builder", "office=construction_company"], value: 5 },
  { key: "pest_control", name: "Pest Control", search: "pest control company", google: ["pest_control_service"], osm: ["craft=pest_control"], value: 3 },
  { key: "cleaning", name: "Cleaning Services", search: "cleaning service", google: ["house_cleaning_service"], osm: ["craft=cleaning"], value: 3 },
  { key: "insurance", name: "Insurance Agencies", search: "insurance agency", google: ["insurance_agency"], osm: ["office=insurance"], value: 4 },
  { key: "fitness", name: "Gyms & Fitness Studios", search: "gym", google: ["gym", "fitness_center"], osm: ["leisure=fitness_centre"], value: 3 },
  { key: "salons", name: "Hair & Beauty Salons", search: "hair salon", google: ["hair_salon", "beauty_salon"], osm: ["shop=hairdresser", "shop=beauty"], value: 2 },
  { key: "moving", name: "Moving Companies", search: "moving company", google: ["moving_company"], osm: ["office=moving_company"], value: 3 },
  { key: "solar", name: "Solar Installers", search: "solar installer", google: ["solar_energy_company"], osm: ["craft=solar"], value: 5 },
  { key: "home_remodeling", name: "Home Remodeling", search: "home remodeling contractor", google: ["general_contractor"], osm: ["craft=carpenter", "craft=builder"], value: 5 },
];
export const industryByKey = (key: string) => INDUSTRIES.find((i) => i.key === key);
export const industryName = (key: string | null | undefined) => (key ? industryByKey(key)?.name ?? key.replace(/_/g, " ") : "—");

export const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
  TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  DC: "District of Columbia",
};

export const FOLLOW_UP_SEQUENCE = [
  { step: "initial", label: "Initial outreach", day: 0 },
  { step: "follow_up_1", label: "First follow-up", day: 3 },
  { step: "insight", label: "Additional insight", day: 7 },
  { step: "final", label: "Final follow-up", day: 14 },
  { step: "re_engage", label: "Re-engagement (optional)", day: 30, optional: true },
] as const;

export const EMAIL_APPROACHES = {
  no_website: "No website",
  redesign: "Website redesign",
  seo_issues: "SEO issues",
  local_seo: "Local SEO",
  aeo_geo: "AEO / GEO",
} as const;

export type AutonomyMode = "manual" | "semi_autonomous" | "autonomous";

export interface OrgSettings {
  autonomyMode: AutonomyMode;
  weights: Record<ScoringFactor, number>;
  priceBook: Record<ServiceKey, number>;
  branding: { companyName: string; logoDataUrl?: string; accentColor: string; website?: string; email?: string; phone?: string };
  /** CAN-SPAM: a valid physical postal address must appear in every commercial email. */
  sender: { name: string; title?: string; postalAddress: string; signature?: string };
  limits: {
    dailySendLimit: number;
    monthlyBudgetCents: number;
    maxLeadsPerCampaign: number;
    approvalThresholdCents: number;
    auditCacheDays: number;
    maxReviewRounds: number;
    qualifyMinScore: number;
    reEngageEnabled: boolean;
  };
  customFields: Array<{ key: string; label: string; type: "text" | "number" | "date" }>;
  aiVisibilityChecks: boolean;
}

export const DEFAULT_SETTINGS: OrgSettings = {
  autonomyMode: "semi_autonomous",
  weights: DEFAULT_WEIGHTS,
  priceBook: DEFAULT_PRICE_BOOK,
  branding: { companyName: "Your Agency", accentColor: "#4f46e5" },
  sender: { name: "", postalAddress: "" },
  limits: {
    dailySendLimit: 40,
    monthlyBudgetCents: 20000,
    maxLeadsPerCampaign: 500,
    approvalThresholdCents: 500,
    auditCacheDays: 30,
    maxReviewRounds: 2,
    qualifyMinScore: 60,
    reEngageEnabled: false,
  },
  customFields: [],
  aiVisibilityChecks: false,
};

export function resolveSettings(raw: unknown): OrgSettings {
  const r = (raw ?? {}) as Partial<OrgSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...r,
    weights: { ...DEFAULT_SETTINGS.weights, ...(r.weights ?? {}) },
    priceBook: { ...DEFAULT_SETTINGS.priceBook, ...(r.priceBook ?? {}) },
    branding: { ...DEFAULT_SETTINGS.branding, ...(r.branding ?? {}) },
    sender: { ...DEFAULT_SETTINGS.sender, ...(r.sender ?? {}) },
    limits: { ...DEFAULT_SETTINGS.limits, ...(r.limits ?? {}) },
    customFields: r.customFields ?? [],
  };
}

/** Aggregators / directories that are never a business's own website. */
export const DIRECTORY_DOMAINS = [
  "yelp.com", "facebook.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "youtube.com", "tiktok.com",
  "pinterest.com", "yellowpages.com", "bbb.org", "angi.com", "angieslist.com", "homeadvisor.com", "thumbtack.com",
  "houzz.com", "nextdoor.com", "mapquest.com", "google.com", "bing.com", "apple.com", "tripadvisor.com", "booking.com",
  "expedia.com", "hotels.com", "zocdoc.com", "healthgrades.com", "webmd.com", "avvo.com", "justia.com", "findlaw.com",
  "lawyers.com", "superlawyers.com", "martindale.com", "manta.com", "chamberofcommerce.com", "foursquare.com",
  "porch.com", "buildzoom.com", "expertise.com", "threebestrated.com", "gaf.com", "owenscorning.com", "certainteed.com",
  "reddit.com", "quora.com", "wikipedia.org", "indeed.com", "glassdoor.com", "zillow.com", "realtor.com", "opentable.com",
  "doordash.com", "ubereats.com", "grubhub.com", "kayak.com", "forbes.com", "usnews.com", "bobvila.com", "thisoldhouse.com",
  "consumeraffairs.com", "trustpilot.com", "birdeye.com", "networx.com", "roofingcontractor.com", "bestprosintown.com",
  "superpages.com", "citysearch.com", "merchantcircle.com", "dnb.com", "zoominfo.com", "crunchbase.com", "amazon.com",
  "1800dentist.com", "opencare.com", "care.com", "groupon.com", "vagaro.com", "fresha.com", "carfax.com", "repairpal.com",
  "wix.com", "squarespace.com", "godaddy.com", "medium.com", "blogspot.com", "wordpress.com", "sites.google.com",
  "yahoo.com", "msn.com", "patch.com", "orlandosentinel.com", "nytimes.com",
];
export const SOCIAL_HOSTS: Record<string, string> = {
  "facebook.com": "facebook", "instagram.com": "instagram", "linkedin.com": "linkedin", "twitter.com": "twitter",
  "x.com": "twitter", "youtube.com": "youtube", "tiktok.com": "tiktok", "yelp.com": "yelp", "pinterest.com": "pinterest",
};
