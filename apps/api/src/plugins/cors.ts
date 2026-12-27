const LOCALHOST_ORIGIN_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

/**
 * Shared origin policy for ordinary Fastify responses and raw SSE responses.
 * Requests without an Origin header are not browser CORS requests.
 */
export function isCorsOriginAllowed(
  origin: string | undefined,
  configuredOrigin: string,
): boolean {
  if (!origin || LOCALHOST_ORIGIN_PATTERN.test(origin)) return true;

  // Vercel production projects can expose multiple stable aliases for the same
  // app. Accept only exact, explicitly configured origins; never use a wildcard.
  const allowedOrigins = configuredOrigin
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return allowedOrigins.includes(origin);
}
