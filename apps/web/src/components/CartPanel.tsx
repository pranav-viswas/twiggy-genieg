"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError } from "@/lib/api";
import * as cartApi from "@/lib/cart";
import * as orderApi from "@/lib/order";

export function CartPanel({
  token,
  onUnauthorized,
  refreshKey = 0,
  previewRequestKey = 0,
  defaultDeliveryAddress = "",
  onOrderUpdate,
}: {
  token: string;
  onUnauthorized: () => void;
  refreshKey?: number;
  previewRequestKey?: number;
  defaultDeliveryAddress?: string;
  onOrderUpdate?: (order: orderApi.OrderDto) => void;
}) {
  const [cart, setCart] = useState<cartApi.CartViewDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<orderApi.OrderPreviewDto | null>(null);
  const [approvalToken, setApprovalToken] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState(defaultDeliveryAddress);
  const [placedOrder, setPlacedOrder] = useState<orderApi.OrderDto | null>(null);
  const [tracking, setTracking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const unauthorizedRef = useRef(false);
  const trackingAbortRef = useRef<AbortController | null>(null);
  const lastPreviewRequestKeyRef = useRef(0);

  useEffect(() => () => {
    trackingAbortRef.current?.abort();
  }, []);

  const handleAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiClientError && err.status === 401) {
        if (!unauthorizedRef.current) {
          unauthorizedRef.current = true;
          onUnauthorized();
        }
        return true;
      }
      return false;
    },
    [onUnauthorized],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCart(await cartApi.viewCart(token));
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Failed to load cart.");
      }
    } finally {
      setLoading(false);
    }
  }, [token, handleAuthError]);

  useEffect(() => {
    setDeliveryAddress(defaultDeliveryAddress);
  }, [defaultDeliveryAddress]);

  useEffect(() => {
    setPreview(null);
    setApprovalToken(null);
    setIdempotencyKey(null);
    setConfirmed(false);
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    if (previewRequestKey <= lastPreviewRequestKeyRef.current) return;
    lastPreviewRequestKeyRef.current = previewRequestKey;
    void handlePreview();
  }, [previewRequestKey, handlePreview]);

  const mutate = useCallback(
    async (fn: () => Promise<cartApi.CartViewDto>) => {
      setMutating(true);
      setError(null);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
      setConfirmed(false);
      try {
        setCart(await fn());
      } catch (err) {
        if (!handleAuthError(err)) {
          setError(err instanceof Error ? err.message : "Cart update failed.");
          await refresh();
        }
      } finally {
        setMutating(false);
      }
    },
    [handleAuthError, refresh],
  );

  const handleUpdateQty = (dishId: string, quantity: number) => {
    if (quantity < 0 || quantity > 50) return;
    void mutate(() => cartApi.updateCartItem(token, dishId, quantity));
  };

  const handleRemove = (dishId: string) => {
    void mutate(() => cartApi.removeCartItem(token, dishId));
  };

  const handleClear = () => {
    void mutate(() => cartApi.clearCart(token));
  };

  const handlePreview = useCallback(async () => {
    setError(null);
    setSuccess(null);
    setPlacedOrder(null);
    setConfirmed(false);
    setApprovalToken(null);
    try {
      const result = await orderApi.previewOrder(token);
      setPreview(result);
      setIdempotencyKey(crypto.randomUUID());
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Failed to preview order.");
      }
    }
  }, [token, handleAuthError]);

  const handleApprove = async () => {
    if (!preview) return;
    setError(null);
    try {
      const result = await orderApi.approveHighValue(
        token,
        preview.confirmationId,
        preview.cartVersion,
        preview.totalPaise,
        "explicit_user_action",
      );
      setApprovalToken(result.approvalToken);
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Approval failed.");
      }
    }
  };

  const handlePlace = async () => {
    if (!preview || placing || !confirmed || !idempotencyKey) return;
    if (preview.requiresHighValueApproval && !approvalToken) return;
    setPlacing(true);
    setError(null);
    try {
      const order = await orderApi.placeOrder(
        token,
        preview.confirmationId,
        idempotencyKey,
        approvalToken ?? undefined,
        deliveryAddress.trim() || undefined,
      );
      setPlacedOrder(order);
      onOrderUpdate?.(order);
      setSuccess(`Order placed successfully: ${order.id}`);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
      setConfirmed(false);
      await refresh();
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Order failed.");
      }
    } finally {
      setPlacing(false);
    }
  };

  const handleTrack = async () => {
    if (!placedOrder || tracking) return;
    trackingAbortRef.current?.abort();
    const controller = new AbortController();
    trackingAbortRef.current = controller;
    setTracking(true);
    setError(null);
    try {
      await orderApi.streamOrderTracking(
        token,
        placedOrder.id,
        (updatedOrder) => {
          setPlacedOrder(updatedOrder);
          onOrderUpdate?.(updatedOrder);
        },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Could not track this order.");
      }
    } finally {
      if (trackingAbortRef.current === controller) trackingAbortRef.current = null;
      setTracking(false);
    }
  };

  const handleCancel = async () => {
    if (!placedOrder || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const updatedOrder = await orderApi.cancelOrder(token, placedOrder.id, "Cancelled by customer");
      setPlacedOrder(updatedOrder);
      onOrderUpdate?.(updatedOrder);
      trackingAbortRef.current?.abort();
      setSuccess(`Order ${placedOrder.id} cancellation request completed.`);
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Could not cancel this order.");
      }
    } finally {
      setCancelling(false);
    }
  };

  if (loading && !cart) return <div className="card card-padded">Loading cart…</div>;
  if (!cart) {
    return (
      <div className="card card-padded">
        <p>Cart unavailable.</p>
        {error ? <div className="alert alert-error" role="alert">{error}</div> : null}
        <button className="btn btn-secondary btn-sm" onClick={() => void refresh()}>Retry</button>
      </div>
    );
  }

  const empty = cart.items.length === 0;
  const canCancel = ["PLACED", "ACCEPTED", "CONFIRMED", "PREPARING"].includes(placedOrder?.status ?? "");
  const money = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

  return (
    <section className="card card-padded" aria-label="Shopping cart" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <h3 style={{ margin: 0 }}>Your cart</h3>
        <button className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={loading || mutating} aria-label="Refresh cart">
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error ? <div className="alert alert-error" role="alert">{error}</div> : null}
      {success ? <div className="alert alert-info" role="status">{success}</div> : null}
      {empty ? <p style={{ color: "var(--charcoal-500)" }}>Your cart is empty. Add a dish from a restaurant menu to get started.</p> : null}
      {!empty && cart.restaurant ? <p><strong>{cart.restaurant.name}</strong></p> : null}

      {!empty ? (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {cart.items.map((item) => (
            <li key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: "0.35rem 0.6rem", paddingBottom: "0.65rem", borderBottom: "1px solid var(--border-soft)" }}>
              <div style={{ minWidth: 0 }}>
                <strong style={{ display: "block", overflowWrap: "anywhere" }}>{item.name}</strong>
                <span style={{ color: "var(--charcoal-500)", fontSize: "0.8rem" }}>{money(item.unitPricePaise)} each</span>
                {!item.safety.safe ? <span style={{ display: "block", color: "var(--accent-danger)", fontSize: "0.78rem" }}>{item.safety.reasons.join(" ")}</span> : null}
              </div>
              <strong>{money(item.lineTotalPaise)}</strong>
              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", gridColumn: "1 / -1" }}>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Decrease ${item.name} quantity`} disabled={mutating || item.quantity <= 1} onClick={() => handleUpdateQty(item.dishId, item.quantity - 1)}>−</button>
                <span aria-label="Quantity" style={{ minWidth: "1.5rem", textAlign: "center" }}>{item.quantity}</span>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Increase ${item.name} quantity`} disabled={mutating || item.quantity >= 50} onClick={() => handleUpdateQty(item.dishId, item.quantity + 1)}>+</button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={mutating} onClick={() => handleRemove(item.dishId)}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {!empty ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", fontSize: "0.9rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>{money(cart.pricing.subtotalPaise)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Delivery</span><span>{money(cart.pricing.deliveryFeePaise)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Tax</span><span>{money(cart.pricing.taxPaise)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid var(--border-soft)", paddingTop: "0.45rem" }}><strong>Total</strong><strong>{money(cart.pricing.totalPaise)}</strong></div>
          {cart.etaMinutes !== null ? <div style={{ color: "var(--charcoal-500)", fontSize: "0.82rem" }}>Estimated delivery: {cart.etaMinutes} minutes</div> : null}
          {!cart.withinBudget ? <div className="alert alert-warning" role="alert">This cart exceeds your saved budget. Reduce the items before checkout.</div> : null}
          {cart.warnings.map((warning, index) => <div key={index} style={{ color: "var(--accent-saffron)", fontSize: "0.78rem" }}>{warning}</div>)}
        </div>
      ) : null}

      {!empty ? (
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleClear} disabled={mutating}>Clear cart</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handlePreview()} disabled={mutating || !cart.withinBudget}>Review order</button>
        </div>
      ) : null}

      {preview ? (
        <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: "0.85rem", display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <h4>Review your order</h4>
          <p style={{ color: "var(--charcoal-500)", fontSize: "0.8rem" }}>{preview.restaurant.name} · Estimated {preview.etaMinutes} min</p>
          {preview.items.map((item) => (
            <div key={item.dishId} style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", fontSize: "0.85rem" }}>
              <span>{item.name} × {item.quantity}</span><span>{money(item.lineTotalPaise)}</span>
            </div>
          ))}
          <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: "0.5rem", display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.85rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>{money(preview.subtotalPaise)}</span></div>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>Delivery</span><span>{money(preview.deliveryFeePaise)}</span></div>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>Tax</span><span>{money(preview.taxPaise)}</span></div>
            <div style={{ display: "flex", justifyContent: "space-between" }}><strong>Final payable</strong><strong>{money(preview.totalPaise)}</strong></div>
          </div>
          {!preview.withinBudget ? <div className="alert alert-warning" role="alert">This order exceeds your saved budget. Update your cart before placing it.</div> : null}
          <label className="field">
            <span className="field-label">Delivery address</span>
            <input className="input" required value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} maxLength={300} placeholder="Enter delivery address" />
            <span className="field-hint">This is where your order will be delivered.</span>
            <span style={{ color: "var(--charcoal-500)", fontSize: "0.8rem" }}>
              {deliveryAddress.trim() ? `Delivering to: ${deliveryAddress.trim()}` : "Add a delivery address to continue."}
            </span>
          </label>
          {preview.requiresHighValueApproval ? (
            <div className="alert alert-warning">
              <p>Orders above ₹2,000 require an additional explicit approval.</p>
              {!approvalToken ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleApprove()}>Approve high-value order</button>
              ) : <strong>High-value approval received.</strong>}
            </div>
          ) : null}
          <label style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", fontSize: "0.84rem" }}>
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>I have reviewed the items and final amount, and I confirm this order.</span>
          </label>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handlePlace()}
            disabled={placing || !confirmed || !deliveryAddress.trim() || !preview.withinBudget || (preview.requiresHighValueApproval && !approvalToken)}
          >
            {placing ? "Placing order…" : `Confirm and place order · ${money(preview.totalPaise)}`}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPreview(null); setApprovalToken(null); setIdempotencyKey(null); setConfirmed(false); }}>Back to cart</button>
        </div>
      ) : null}

      {placedOrder ? (
        <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: "0.85rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <h4>Order details</h4>
          <div><strong>Order ID:</strong> {placedOrder.id}</div>
          <div><strong>Status:</strong> {placedOrder.status}</div>
          <div><strong>Amount:</strong> {money(placedOrder.totalPaise)}</div>
          <div><strong>Estimated delivery:</strong> {placedOrder.etaMinutes} min</div>
          {placedOrder.deliveryAddress ? <div><strong>Delivering to:</strong> {placedOrder.deliveryAddress}</div> : null}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleTrack()} disabled={tracking || placedOrder.status === "DELIVERED" || placedOrder.status === "CANCELLED"}>{tracking ? "Live tracking…" : "Track live updates"}</button>
          {canCancel ? <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => void handleCancel()} disabled={cancelling}>{cancelling ? "Cancelling…" : "Cancel order"}</button> : null}
          {placedOrder.events.length > 0 ? (
            <ol style={{ margin: 0, paddingLeft: "1.2rem", fontSize: "0.82rem" }}>
              {placedOrder.events.map((event, index) => <li key={`${event.createdAt}-${index}`}>{event.status}{event.note ? ` · ${event.note}` : ""}</li>)}
            </ol>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
