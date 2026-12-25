import { describe, expect, it } from "vitest";
import vercelHandler from "../src/server.js";

describe("Vercel API function entry point", () => {
  it("exports a default Node.js request handler", () => {
    expect(typeof vercelHandler).toBe("function");
  });
});
