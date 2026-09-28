// The public origin, for canonical links and links inside sent emails.
// NEXT_PUBLIC_APP_URL wins; on Vercel the production domain is the fallback.
export const SITE_URL =
  process.env.NEXT_PUBLIC_APP_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")
