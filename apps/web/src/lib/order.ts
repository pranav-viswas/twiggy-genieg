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

export interface DeliveryRouteDto {
  restaurant: { lat: number; lng: number };
  delivery: { lat: number; lng: number };
  straightLineDistanceKm: number;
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
  deliveryRoute: DeliveryRouteDto | null;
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
export interface PreferenceMemoryDto {
  previousOrders: number;
  frequentDishes: Array<{ name: string; orders: number; quantity: number }>;
  restaurantUsuals: Array<{
    restaurant: string;
    orders: number;
    items: Array<{ name: string; orders: number; quantity: number; lastOrderedAt: string }>;
  }>;
  recentOrders: Array<{
    restaurant: string;
    items: Array<{ name: string; quantity: number }>;
    status: string;
    createdAt: string;
  }>;
}

export async function getPreferenceMemory(token: string): Promise<PreferenceMemoryDto> {
  return request<PreferenceMemoryDto>("/api/orders/preferences", token);
}

export interface LiveOrderStatus {
  orderId: string;
  status: string;
  etaMinutes: number;
  events: Array<{ status: string; note: string | null; createdAt: string }>;
  updatedAt: string;
}

/**
 * Connects to the authenticated order-status SSE endpoint and reconnects
 * when a serverless function closes its stream. Stops on delivered/cancelled.
 */
export async function streamOrderUpdates(
  token: string,
  orderId: string,
  signal: AbortSignal,
  onUpdate: (update: LiveOrderStatus) => void,
): Promise<void> {
  const terminal = new Set(["DELIVERED", "CANCELLED"]);
  while (!signal.aborted) {
    const response = await fetch(
      `${API_BASE_URL}/api/orders/${encodeURIComponent(orderId)}/stream`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
        cache: "no-store",
        signal,
      },
    );
    if (!response.ok) {
      let message = `Live tracking failed with status ${response.status}.`;
      try {
        const body = (await response.json()) as { error?: { message?: string } };
        message = body.error?.message ?? message;
      } catch {
        // Preserve the safe status-based message.
      }
      throw new ApiClientError(response.status, "TRACKING_FAILED", message);
    }
    if (!response.body) {
      throw new ApiClientError(502, "TRACKING_STREAM_MISSING", "Live tracking stream was empty.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    try {
      while (!finished && !signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const eventName = frame.split("\n").find((line) => line.startsWith("event: "))?.slice(7);
          const dataLine = frame.split("\n").find((line) => line.startsWith("data: "));
          if (eventName === "order_status" && dataLine) {
            const update = JSON.parse(dataLine.slice(6)) as LiveOrderStatus;
            onUpdate(update);
            if (terminal.has(update.status)) {
              finished = true;
              break;
            }
          } else if (eventName === "tracking_error") {
            throw new Error("Live tracking temporarily disconnected.");
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (signal.aborted || finished) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 750);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }
}
