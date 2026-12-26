import { ApiClientError, API_BASE_URL } from "./api";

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


/** Streams authenticated order status changes until the lifecycle reaches a terminal state. */
export async function streamOrderTracking(
  token: string,
  id: string,
  onUpdate: (order: OrderDto) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/api/orders/${encodeURIComponent(id)}/stream`,
    {
      headers: {
        Accept: "text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      signal,
    },
  );

  if (!response.ok) {
    let message = `Live tracking failed with status ${response.status}.`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // Keep the safe HTTP status message.
    }
    throw new ApiClientError(response.status, "TRACKING_FAILED", message);
  }
  if (!response.body) {
    throw new ApiClientError(500, "NO_TRACKING_STREAM", "Live tracking did not return a stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        if (!data) continue;
        try {
          const event = JSON.parse(data) as {
            type?: string;
            order?: OrderDto;
            message?: string;
          };
          if (event.type === "order_update" && event.order) {
            onUpdate(event.order);
          } else if (event.type === "order_stream_error") {
            throw new ApiClientError(502, "TRACKING_INTERRUPTED", event.message || "Live tracking was interrupted.");
          }
        } catch (err) {
          if (err instanceof ApiClientError) throw err;
          // Malformed partial events are ignored; the next frame can still be valid.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function previewOrder(token: string): Promise<OrderPreviewDto> {
  return request<OrderPreviewDto>("/api/orders/preview", token, { method: "POST" });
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
  const response = await request<{ order: OrderDto; replayed: boolean }>("/api/orders", token, {
    method: "POST",
    body: JSON.stringify({ confirmationId, idempotencyKey, highValueApprovalToken, deliveryAddress }),
  });
  return response.order;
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