import { ApiClientError } from "./api";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:4000";

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let code = "REQUEST_FAILED";
    let message = `Request failed with status ${res.status}.`;
    try {
      const json = (await res.json()) as { error?: { code?: string; message?: string } };
      code = json.error?.code ?? code;
      message = json.error?.message ?? message;
    } catch {
      // ignore
    }
    throw new ApiClientError(res.status, code, message);
  }
  return (await res.json()) as T;
}

export interface CartItemDto {
  id: string;
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  unitPriceRupees: number;
  lineTotalPaise: number;
  spiceLevel: number;
  vegType: string;
  isJainFriendly: boolean;
  allergens: string[];
  allergenInfoStatus: string;
  prepMinutes: number;
  isAvailable: boolean;
  safety: { safe: boolean; reasons: string[] };
}

export interface CartViewDto {
  cartId: string;
  userId: string;
  version: number;
  restaurant: { id: string; name: string; city: string; isOpen: boolean; openHours: string } | null;
  items: CartItemDto[];
  pricing: { subtotalPaise: number; deliveryFeePaise: number; taxPaise: number; totalPaise: number; requiresHighValueApproval: boolean };
  etaMinutes: number | null;
  withinBudget: boolean;
  warnings: string[];
}

export async function viewCart(token: string): Promise<CartViewDto> {
  return request<CartViewDto>("/api/cart", token);
}

export async function addToCart(token: string, dishId: string, quantity: number, replaceCart?: boolean): Promise<CartViewDto> {
  return request<CartViewDto>("/api/cart/items", token, {
    method: "POST",
    body: JSON.stringify({ dishId, quantity, replaceCart }),
  });
}

export async function updateCartItem(token: string, dishId: string, quantity: number): Promise<CartViewDto> {
  return request<CartViewDto>(`/api/cart/items/${encodeURIComponent(dishId)}`, token, {
    method: "PATCH",
    body: JSON.stringify({ quantity }),
  });
}

export async function removeCartItem(token: string, dishId: string): Promise<CartViewDto> {
  // CartService.updateItemQuantity explicitly treats zero as item removal.
  // Use the same PATCH contract as quantity controls; DELETE item requests
  // have returned validation errors in the deployed API path.
  return updateCartItem(token, dishId, 0);
}

export async function clearCart(token: string): Promise<CartViewDto> {
  return request<CartViewDto>("/api/cart", token, { method: "DELETE" });
}