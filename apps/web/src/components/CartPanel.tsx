"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError } from "@/lib/api";
import * as cartApi from "@/lib/cart";
import * as orderApi from "@/lib/order";

export function CartPanel({
  token,
  onUnauthorized,
  onOrderPlaced,
}: {
  token: string;
  onUnauthorized: () => void;
  onOrderPlaced?: (order: orderApi.OrderDto) => void;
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
  const unauthorizedRef = useRef(false);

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
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Failed to load cart.");
    } finally {
      setLoading(false);
    }
  }, [token, handleAuthError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const mutate = useCallback(
    async (fn: () => Promise<cartApi.CartViewDto>) => {
      setMutating(true);
      setError(null);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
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

  const handlePreview = async () => {
    setError(null);
    setSuccess(null);
    try {
      setPreview(await orderApi.previewOrder(token));
      setApprovalToken(null);
      setIdempotencyKey(crypto.randomUUID());
    } catch (err) {
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Failed to preview order.");
    }
  };

  const handleApprove = async () => {
    if (!preview) return;
    setError(null);
    try {
      const res = await orderApi.approveHighValue(
        token,
        preview.confirmationId,
        preview.cartVersion,
        preview.totalPaise,
        "explicit_user_action",
      );
      setApprovalToken(res.approvalToken);
    } catch (err) {
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Approval failed.");
    }
  };

  const handlePlace = async () => {
    if (!preview || placing) return;
    const key = idempotencyKey ?? crypto.randomUUID();
    if (!idempotencyKey) setIdempotencyKey(key);
    setPlacing(true);
    setError(null);
    try {
      const result = await orderApi.placeOrder(
        token,
        preview.confirmationId,
        key,
        preview.requiresHighValueApproval ? approvalToken ?? undefined : undefined,
      );
      const order = result.order;
      setSuccess(`Order placed: ${order.id} (${order.status})`);
      onOrderPlaced?.(order);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
      await refresh();
    } catch (err) {
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Order failed.");
    } finally {
      setPlacing(false);
    }
  };

  if (loading && !cart) return <div className="card card-padded">Loading cart…</div>;
  if (!cart) return <div className="card card-padded">Cart unavailable.</div>;

  const empty = cart.items.length === 0;

  return (
    <div className="card card-padded" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <h3 style={{ margin: 0 }}>Cart</h3>
      {error ? <div className="alert alert-error">{error} <button className="btn btn-ghost btn-sm" onClick={() => void refresh()}>Retry</button></div> : null}
      {success ? <div className="alert alert-success">{success}</div> : null}
      {empty ? <p>Your cart is empty.</p> : null}
      {!empty && cart.restaurant ? <p><strong>{cart.restaurant.name}</strong></p> : null}
      {!empty ? (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {cart.items.map((item) => (
            <li key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
              <span>{item.name}</span>
              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                <button className="btn btn-ghost btn-sm" disabled={mutating} onClick={() => handleUpdateQty(item.dishId, item.quantity - 1)}>-</button>
                <span>{item.quantity}</span>
                <button className="btn btn-ghost btn-sm" disabled={mutating} onClick={() => handleUpdateQty(item.dishId, item.quantity + 1)}>+</button>
                <button className="btn btn-ghost btn-sm" disabled={mutating} onClick={() => handleRemove(item.dishId)}>Remove</button>
              </div>
              <span>₹{(item.lineTotalPaise / 100).toFixed(2)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {!empty ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.9rem" }}>
          <div>Subtotal: ₹{(cart.pricing.subtotalPaise / 100).toFixed(2)}</div>
          <div>Delivery: ₹{(cart.pricing.deliveryFeePaise / 100).toFixed(2)}</div>
          <div><strong>Total: ₹{(cart.pricing.totalPaise / 100).toFixed(2)}</strong></div>
          {cart.etaMinutes !== null ? <div>ETA: {cart.etaMinutes} min</div> : null}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {!empty ? <button className="btn btn-ghost btn-sm" onClick={handleClear} disabled={mutating}>Clear</button> : null}
        {!empty ? <button className="btn btn-primary btn-sm" onClick={handlePreview} disabled={mutating}>Preview order</button> : null}
      </div>
      {preview ? (
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <strong>Order preview</strong>
          <div>Confirmation: {preview.confirmationId}</div>
          <div>Total: ₹{(preview.totalPaise / 100).toFixed(2)}</div>
          {preview.requiresHighValueApproval ? (
            <div>
              <p>High-value approval required (over ₹2,000).</p>
              {!approvalToken ? (
                <button className="btn btn-ghost btn-sm" onClick={handleApprove}>Approve</button>
              ) : (
                <span>Approved.</span>
              )}
            </div>
          ) : null}
          <button
            className="btn btn-primary btn-sm"
            onClick={handlePlace}
            disabled={placing || (preview.requiresHighValueApproval && !approvalToken)}
          >
            {placing ? "Placing…" : "Place order"}
          </button>
        </div>
      ) : null}
    </div>
  );
}