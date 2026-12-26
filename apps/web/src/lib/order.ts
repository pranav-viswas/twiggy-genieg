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

export interface OrderPreviewDto {
  confirmationId: string;
  cartId: string;
  cartVersion: number;
  restaurant: { id: string; name: string; city: string };
  items: Array<{ dishId: string; name: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }>;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number;
  deliveryAddress: string | null;
  withinBudget: boolean;
  requiresHighValueApproval: boolean;
  expiresAt: string;
}

export interface OrderDto {
  id: string;
  userId: string;
  restaurantId: string;
  confirmationId: string;
  idempotencyKey: string;
  status: string;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number;
  deliveryAddress: string | null;
  createdAt: string;
  updatedAt: string;
  items: Array<{ dishId: string; dishNameSnapshot: string; unitPricePaiseSnapshot: number; quantity: number }>;
  events: Array<{ status: string; note: string | null; createdAt: string }>;
}

export async function previewOrder(token: string): Promise<OrderPreviewDto> {
  return request<OrderPreviewDto>("/api/orders/preview", token, {
    method: "POST",
    // Fastify's JSON parser rejects an empty body when Content-Type is application/json.
    body: JSON.stringify({}),
  });
}

export async function approveHighValue(
  token: string,
  confirmationId: string,
  expectedCartVersion: number,
  expectedTotalPaise: number,
  method?: string,
): Promise<{ approvalToken: string }> {
  const res = await request<{ approvalToken?: string; token?: string }>(
    `/api/orders/${encodeURIComponent(confirmationId)}/approve-high-value`,
    token,
    {
      method: "POST",
      body: JSON.stringify({ expectedCartVersion, expectedTotalPaise, method }),
    },
  );
  return { approvalToken: res.approvalToken ?? res.token ?? "" };
}

export async function placeOrder(
  token: string,
  confirmationId: string,
  idempotencyKey: string,
  highValueApprovalToken?: string,
  deliveryAddress?: string,
): Promise<OrderDto> {
  const result = await request<{ order: OrderDto; replayed: boolean }>("/api/orders", token, {
    method: "POST",
    body: JSON.stringify({ confirmationId, idempotencyKey, highValueApprovalToken, deliveryAddress }),
  });
  return result.order;
}

export async function trackOrder(token: string, id: string): Promise<OrderDto> {
  return request<OrderDto>(`/api/orders/${encodeURIComponent(id)}`, token);
}

export async function cancelOrder(token: string, id: string, reason?: string): Promise<OrderDto> {
  return request<OrderDto>(`/api/orders/${encodeURIComponent(id)}/cancel`, token, {
    method: "POST",
    body: JSON.stringify(reason ? { reason } : {}),
  });
}