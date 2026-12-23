import { describe, it, expect } from "vitest";
import * as cart from "../src/lib/cart";

describe("cart api client", () => {
  it("exports typed operations", () => {
    expect(typeof cart.viewCart).toBe("function");
    expect(typeof cart.addToCart).toBe("function");
    expect(typeof cart.updateCartItem).toBe("function");
    expect(typeof cart.removeCartItem).toBe("function");
    expect(typeof cart.clearCart).toBe("function");
  });
});