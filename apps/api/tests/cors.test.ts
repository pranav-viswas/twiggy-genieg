import { describe, expect, it } from "vitest";
import { isAllowedBrowserOrigin } from "../src/utils/cors.js";

describe("Twiggy browser CORS allowlist", () => {
  const productionOrigin = "https://twiggy-genie-olive-omega.vercel.app";

  it("allows the exact configured production origin", () => {
    expect(isAllowedBrowserOrigin(productionOrigin, productionOrigin)).toBe(true);
  });

  it("allows localhost development origins on arbitrary ports", () => {
    expect(isAllowedBrowserOrigin("http://localhost:3000", productionOrigin)).toBe(true);
    expect(isAllowedBrowserOrigin("http://127.0.0.1:3002", productionOrigin)).toBe(true);
  });

  it("allows the stable production project alias when the saved origin was stale", () => {
    expect(
      isAllowedBrowserOrigin(
        "https://twiggy-genie-pranav-viswas-projects.vercel.app",
        productionOrigin,
      ),
    ).toBe(true);
  });

  it("allows only this team's generated Twiggy preview deployment hostnames", () => {
    expect(
      isAllowedBrowserOrigin(
        "https://twiggy-genie-czsjm3fje-pranav-viswas-projects.vercel.app",
        productionOrigin,
      ),
    ).toBe(true);
    expect(
      isAllowedBrowserOrigin(
        "https://twiggy-genie-gsctfael7-pranav-viswas-projects.vercel.app",
        productionOrigin,
      ),
    ).toBe(true);
  });

  it("rejects arbitrary Vercel deployments, lookalike domains, insecure previews and opaque origins", () => {
    for (const origin of [
      "https://attacker.vercel.app",
      "https://twiggy-genie-olive-omega.vercel.app.attacker.example",
      "https://twiggy-genie-abcdefgh-pranav-viswas-projects.vercel.app.attacker.example",
      "http://twiggy-genie-czsjm3fje-pranav-viswas-projects.vercel.app",
      "null",
      "https://twiggy-genie-czsjm3fje-pranav-viswas-projects.vercel.app.evil",
    ]) {
      expect(isAllowedBrowserOrigin(origin, productionOrigin), origin).toBe(false);
    }
  });

  it("rejects origin values containing paths, credentials or query strings", () => {
    for (const origin of [
      "https://twiggy-genie-olive-omega.vercel.app/path",
      "https://user@twiggy-genie-olive-omega.vercel.app",
      "https://twiggy-genie-olive-omega.vercel.app?x=1",
    ]) {
      expect(isAllowedBrowserOrigin(origin, productionOrigin), origin).toBe(false);
    }
  });

  it("rejects missing Origin headers for explicit SSE header reflection", () => {
    expect(isAllowedBrowserOrigin(undefined, productionOrigin)).toBe(false);
  });
});
