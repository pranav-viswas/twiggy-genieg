import { describe, expect, it } from "vitest";
import { isCorsOriginAllowed } from "../src/plugins/cors.js";

describe("isCorsOriginAllowed", () => {
  it("allows requests without an Origin header", () => {
    expect(isCorsOriginAllowed(undefined, "https://app.example")).toBe(true);
  });

  it("keeps localhost available for local development", () => {
    expect(isCorsOriginAllowed("http://localhost:3000", "https://app.example")).toBe(true);
    expect(isCorsOriginAllowed("https://127.0.0.1:4000", "https://app.example")).toBe(true);
  });

  it("allows each exact origin in a comma-separated allowlist", () => {
    const allowlist = [
      "https://twiggy-genie-pranav-viswas-projects.vercel.app",
      "https://twiggy-genie-olive-omega.vercel.app",
      "https://twiggy-genie-git-main-pranav-viswas-projects.vercel.app",
    ].join(", ");

    expect(
      isCorsOriginAllowed("https://twiggy-genie-pranav-viswas-projects.vercel.app", allowlist),
    ).toBe(true);
    expect(isCorsOriginAllowed("https://twiggy-genie-olive-omega.vercel.app", allowlist)).toBe(true);
    expect(
      isCorsOriginAllowed("https://twiggy-genie-git-main-pranav-viswas-projects.vercel.app", allowlist),
    ).toBe(true);
  });

  it("does not allow an origin that is not explicitly listed", () => {
    const allowlist = "https://twiggy-genie-pranav-viswas-projects.vercel.app, https://twiggy-genie-olive-omega.vercel.app";

    expect(isCorsOriginAllowed("https://attacker.example", allowlist)).toBe(false);
    expect(isCorsOriginAllowed("https://twiggy-genie-pranav-viswas-projects.vercel.app.evil.test", allowlist)).toBe(false);
  });
});
