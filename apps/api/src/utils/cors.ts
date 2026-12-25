/**
 * CORS allowlist for the Twiggy browser application.
 *
 * Production uses the exact configured origin. Local development is limited to
 * localhost. Vercel previews are accepted only for this repository's generated
 * deployment hostname pattern; arbitrary *.vercel.app origins are never trusted.
 */
export function isAllowedBrowserOrigin(
  origin: string | undefined,
  configuredOrigin: string,
): boolean {
  if (!origin) return false;

  try {
    const parsed = new URL(origin);
    if (
      parsed.origin !== origin ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return false;
    }

    const configured = new URL(configuredOrigin);
    if (parsed.origin === configured.origin) return true;

    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }

    if (parsed.protocol !== "https:") return false;

    if (
      parsed.hostname === "twiggy-genie-olive-omega.vercel.app" ||
      parsed.hostname === "twiggy-genie-pranav-viswas-projects.vercel.app"
    ) return true;

    // Vercel preview URLs in this team follow:
    // twiggy-genie-<9-char-deployment-hash>-pranav-viswas-projects.vercel.app
    return /^twiggy-genie-[a-z0-9]{8,12}-pranav-viswas-projects\.vercel\.app$/i.test(
      parsed.hostname,
    );
  } catch {
    return false;
  }
}
