const LOCALHOST_ORIGIN_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

/**
 * Shared origin policy for ordinary Fastify responses and raw SSE responses.
 * Requests without an Origin header are not browser CORS requests.
 */
export function isCorsOriginAllowed(
  origin: string | undefined,
  configuredOrigin: string,
): boolean {
  return !origin || LOCALHOST_ORIGIN_PATTERN.test(origin) || origin === configuredOrigin;
}
