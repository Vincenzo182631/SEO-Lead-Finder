// Tests always run against the dedicated test database and never call real third-party APIs.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://leadapp:leadapp@localhost:5432/leadengine_test";
process.env.APP_ENCRYPTION_KEY = "test-encryption-key-0123456789";
for (const k of ["ANTHROPIC_API_KEY", "FIRECRAWL_API_KEY", "GOOGLE_PLACES_API_KEY", "GOOGLE_PAGESPEED_API_KEY", "AHREFS_API_KEY", "RESEND_API_KEY"]) delete process.env[k];
