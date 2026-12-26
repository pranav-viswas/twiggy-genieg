import { afterEach, describe, expect, it, vi } from "vitest";
import { placeOrder } from "../src/lib/order";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("order API client", () => {
  it("unwraps the order object returned by POST /api/orders", async () => {
    const expectedOrder = {
      id: "ORD-TEST-1",
      status: "CONFIRMED",
      totalPaise: 27_000,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          order: expectedOrder,
          replayed: false,
        }),
        {
          status: 201,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await placeOrder(
      "test-bearer-token",
      "confirmation-1",
      "idempotency-1",
    );

    expect(result.id).toBe("ORD-TEST-1");
    expect(result.status).toBe("CONFIRMED");
    expect(result.totalPaise).toBe(27_000);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      confirmationId: "confirmation-1",
      idempotencyKey: "idempotency-1",
    });
  });
});
