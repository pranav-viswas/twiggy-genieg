import { afterEach, describe, expect, it, vi } from "vitest";
import { clearCart, removeCartItem, updateCartItem } from "./cart";

const emptyCart = {
  cartId: "cart-1",
  userId: "user-1",
  version: 2,
  restaurant: null,
  items: [],
  pricing: {
    subtotalPaise: 0,
    deliveryFeePaise: 0,
    taxPaise: 0,
    totalPaise: 0,
    requiresHighValueApproval: false,
  },
  etaMinutes: null,
  withinBudget: true,
  warnings: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cart API request headers", () => {
  it("does not send Content-Type on bodyless DELETE item removal", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(emptyCart), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await removeCartItem("test-token", "D0001");

    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.method).toBe("DELETE");
    expect(new Headers(init?.headers).has("content-type")).toBe(false);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token");
  });

  it("does not send Content-Type on bodyless DELETE clear-cart", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(emptyCart), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await clearCart("test-token");

    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.method).toBe("DELETE");
    expect(new Headers(init?.headers).has("content-type")).toBe(false);
  });

  it("still sends Content-Type for PATCH requests that contain a JSON body", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(emptyCart), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await updateCartItem("test-token", "D0001", 2);

    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.method).toBe("PATCH");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  });
});
