import { describe, it, expect, vi } from "vitest";
import * as cart from "../src/lib/cart";

describe("cart api client", () => {
  it("exports typed operations", () => {
    expect(typeof cart.viewCart).toBe("function");
    expect(typeof cart.addToCart).toBe("function");
    expect(typeof cart.updateCartItem).toBe("function");
    expect(typeof cart.removeCartItem).toBe("function");
    expect(typeof cart.clearCart).toBe("function");
  });
  it("removes a cart item using the PATCH quantity-zero contract", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      await cart.removeCartItem("test-token", "D0006");
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/cart/items/D0006"),
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ quantity: 0 }),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});