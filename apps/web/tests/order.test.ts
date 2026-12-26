import { afterEach, describe, expect, it, vi } from "vitest";
import { placeOrder } from "../src/lib/order";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("order API client", () => {
  it("unwraps the order returned by the commerce API envelope", async () => {
    const expectedOrder = {
      id: "ORD-TEST-1",
      status: "PLACED",
      totalPaise: 27_000,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ order: expectedOrder, replayed: false }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await placeOrder("test-token", "confirmation-1", "idempotency-1");

    expect(result.id).toBe("ORD-TEST-1");
    expect(result.status).toBe("PLACED");
    expect(result.totalPaise).toBe(27_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
