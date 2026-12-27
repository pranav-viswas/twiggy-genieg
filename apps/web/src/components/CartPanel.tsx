"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, saveDeliveryLocation } from "@/lib/api";
import * as cartApi from "@/lib/cart";
import * as orderApi from "@/lib/order";
import { DeliveryRouteMap } from "@/components/DeliveryRouteMap";

export function CartPanel({
  token,
  deliveryAddress,
  agentPreview,
  agentOrderId,
  agentOrderRefreshKey = 0,
  onOrderPlaced,
  onUnauthorized,
  refreshKey = 0,
  notice,
  onOrderStatusUpdate,
}: {
  token: string;
  deliveryAddress?: string;
  agentPreview?: orderApi.OrderPreviewDto | null;
  agentOrderId?: string | null;
  agentOrderRefreshKey?: number;
  onOrderPlaced?: (order: orderApi.OrderDto) => void;
  onUnauthorized: () => void;
  refreshKey?: number;
  notice?: string | null;
  onOrderStatusUpdate?: (update: orderApi.LiveOrderStatus) => void;
}) {
  const [cart, setCart] = useState<cartApi.CartViewDto | null>(null);
  const cartRef = useRef<cartApi.CartViewDto | null>(null);
  const quantityQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingQuantityOpsRef = useRef(0);
  const [quantityUpdating, setQuantityUpdating] = useState(false);
  const applyCart = useCallback((next: cartApi.CartViewDto) => {
    cartRef.current = next;
    setCart(next);
  }, []);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const mutationLockRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<orderApi.OrderPreviewDto | null>(null);
  const [approvalToken, setApprovalToken] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<orderApi.OrderDto | null>(null);
  const [orderActionBusy, setOrderActionBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [lastRoutePreview, setLastRoutePreview] = useState<{
    route: orderApi.DeliveryRouteDto | null;
    restaurantName: string;
    deliveryAddress: string | null;
    etaMinutes: number;
  } | null>(null);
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
      applyCart(await cartApi.viewCart(token));
    } catch (err) {
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Failed to load cart.");
    } finally {
      setLoading(false);
    }
  }, [token, handleAuthError, applyCart]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    setPreview(agentPreview ?? null);
    if (agentPreview) {
      setLastRoutePreview({
        route: agentPreview.deliveryRoute,
        restaurantName: agentPreview.restaurant.name,
        deliveryAddress: agentPreview.deliveryAddress ?? deliveryAddress ?? null,
        etaMinutes: agentPreview.etaMinutes,
      });
    }
    setApprovalToken(null);
    setIdempotencyKey(agentPreview ? crypto.randomUUID() : null);
    setConfirmed(false);
  }, [agentPreview, deliveryAddress]);

  useEffect(() => {
    if (!agentOrderId) return;
    let active = true;
    void orderApi
      .trackOrder(token, agentOrderId)
      .then((order) => {
        if (!active) return;
        setPlacedOrder(order);
        setSuccess(`Order placed: ${order.id} (${order.status})`);
        setPreview(null);
        setApprovalToken(null);
        setIdempotencyKey(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (!handleAuthError(err)) {
          setError(err instanceof Error ? err.message : "Could not refresh the order from Genie.");
        }
      });
    return () => {
      active = false;
    };
  }, [agentOrderId, agentOrderRefreshKey, token, handleAuthError]);

  const activeOrderId = placedOrder?.id ?? null;
  useEffect(() => {
    if (!activeOrderId) return;
    const controller = new AbortController();

    void orderApi.streamOrderUpdates(token, activeOrderId, controller.signal, (update) => {
      setPlacedOrder((current) => {
        if (!current || current.id !== update.orderId) return current;
        return {
          ...current,
          status: update.status,
          etaMinutes: update.etaMinutes,
          events: update.events,
          updatedAt: update.updatedAt,
        };
      });
      onOrderStatusUpdate?.(update);
      if (update.status === "DELIVERED") {
        setSuccess(`Order delivered: ${update.orderId}`);
      } else if (update.status === "CANCELLED") {
        setSuccess(`Order cancelled: ${update.orderId}`);
      }
    }).catch((err: unknown) => {
      if (controller.signal.aborted) return;
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Live order updates are temporarily unavailable. Use Track order to refresh.");
      }
    });

    return () => controller.abort();
  }, [activeOrderId, token, onOrderStatusUpdate, handleAuthError]);

  const mutate = useCallback(
    async (fn: () => Promise<cartApi.CartViewDto>) => {
      if (mutationLockRef.current) return;
      // Stop accepting new quantity taps, then let already accepted taps finish in order.
      mutationLockRef.current = true;
      setMutating(true);
      await quantityQueueRef.current;
      setError(null);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
      setConfirmed(false);
      try {
        applyCart(await fn());
      } catch (err) {
        if (!handleAuthError(err)) {
          setError(err instanceof Error ? err.message : "Cart update failed.");
          await refresh();
        }
      } finally {
        mutationLockRef.current = false;
        setMutating(false);
      }
    },
    [applyCart, handleAuthError, refresh],
  );

  // Serialize +/- operations against the latest server-confirmed quantity. This
  // preserves rapid taps instead of silently dropping them while one request is pending.
  const handleQuantityStep = (dishId: string, delta: -1 | 1) => {
    if (mutationLockRef.current) return;
    pendingQuantityOpsRef.current += 1;
    setQuantityUpdating(true);
    setError(null);
    setPreview(null);
    setApprovalToken(null);
    setIdempotencyKey(null);
    setConfirmed(false);

    const operation = quantityQueueRef.current.then(async () => {
      const currentCart = cartRef.current;
      const item = currentCart?.items.find((entry) => entry.dishId === dishId);
      let updated: cartApi.CartViewDto;

      if (!item) {
        if (delta < 0) return;
        // A previous queued decrement may remove the last unit; a following + restores it.
        updated = await cartApi.addToCart(token, dishId, 1);
      } else {
        const nextQuantity = Math.max(0, Math.min(50, item.quantity + delta));
        if (nextQuantity === item.quantity) return;
        updated = nextQuantity === 0
          ? await cartApi.removeCartItem(token, dishId)
          : await cartApi.updateCartItem(token, dishId, nextQuantity);
      }

      applyCart(updated);
    });

    quantityQueueRef.current = operation.catch(async (err: unknown) => {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Cart quantity update failed.");
        await refresh();
      }
    });

    const finish = () => {
      pendingQuantityOpsRef.current = Math.max(0, pendingQuantityOpsRef.current - 1);
      if (pendingQuantityOpsRef.current === 0) setQuantityUpdating(false);
    };
    void quantityQueueRef.current.then(finish, finish);
  };

  const handleRemove = (dishId: string) => {
    void mutate(() => cartApi.removeCartItem(token, dishId));
  };

  const handleClear = () => {
    void mutate(() => cartApi.clearCart(token));
  };

  const handlePreview = async () => {
    if (mutationLockRef.current) return;
    mutationLockRef.current = true;
    setMutating(true);
    setError(null);
    setSuccess(null);
    try {
      // Finish every accepted +/− tap before the server snapshots the cart version.
      await quantityQueueRef.current;
      const latestCart = cartRef.current;
      if (!latestCart || latestCart.items.length === 0) {
        setError("Your cart is empty. Add an item before previewing.");
        return;
      }
      if (!latestCart.withinBudget) {
        setError("Your cart exceeds your saved budget. Reduce the quantity before checkout.");
        return;
      }

      const nextPreview = await orderApi.previewOrder(token);
      setPreview(nextPreview);
      setLastRoutePreview({
        route: nextPreview.deliveryRoute,
        restaurantName: nextPreview.restaurant.name,
        deliveryAddress: nextPreview.deliveryAddress ?? deliveryAddress ?? null,
        etaMinutes: nextPreview.etaMinutes,
      });
      setApprovalToken(null);
      setConfirmed(false);
      setIdempotencyKey(crypto.randomUUID());
    } catch (err) {
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Failed to preview order.");
    } finally {
      mutationLockRef.current = false;
      setMutating(false);
    }
  };

  const handleSaveDeliveryPin = () => {
    setLocationStatus(null);
    if (locationBusy || mutationLockRef.current) return;
    if (!navigator.geolocation) {
      setLocationStatus("Location services are not available in this browser.");
      return;
    }
    setLocationBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        let ownsMutationLock = false;
        try {
          await saveDeliveryLocation(token, position.coords.latitude, position.coords.longitude);
          setLocationStatus("Delivery pin saved. Preparing the latest cart route preview…");
          // A location request may overlap with accepted cart taps. Wait for the latest
          // queued quantity, then lock the cart while the matching route preview is made.
          await quantityQueueRef.current;
          if (mutationLockRef.current) {
            setLocationStatus("Delivery pin saved. Finish the current cart update, then preview again.");
            return;
          }
          mutationLockRef.current = true;
          ownsMutationLock = true;
          setMutating(true);
          const latestCart = cartRef.current;
          if (latestCart && latestCart.items.length > 0) {
            const nextPreview = await orderApi.previewOrder(token);
            setPreview(nextPreview);
            setLastRoutePreview({
              route: nextPreview.deliveryRoute,
              restaurantName: nextPreview.restaurant.name,
              deliveryAddress: nextPreview.deliveryAddress ?? deliveryAddress ?? null,
              etaMinutes: nextPreview.etaMinutes,
            });
            setApprovalToken(null);
            setConfirmed(false);
            setIdempotencyKey(crypto.randomUUID());
            setSuccess("Delivery pin updated. Review the refreshed route and order total.");
          }
        } catch (err) {
          if (!handleAuthError(err)) {
            setLocationStatus(err instanceof Error ? err.message : "Could not save delivery pin.");
          }
        } finally {
          if (ownsMutationLock) {
            mutationLockRef.current = false;
            setMutating(false);
          }
          setLocationBusy(false);
        }
      },
      (locationError) => {
        setLocationStatus(
          locationError.code === locationError.PERMISSION_DENIED
            ? "Location permission was denied. You can still order using your saved address."
            : "Could not read your location. Check browser location settings and try again.",
        );
        setLocationBusy(false);
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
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
    if (!preview || placing || !confirmed || !preview.withinBudget) return;
    const key = idempotencyKey ?? crypto.randomUUID();
    if (!idempotencyKey) setIdempotencyKey(key);
    setPlacing(true);
    setError(null);
    try {
      const order = await orderApi.placeOrder(
        token,
        preview.confirmationId,
        key,
        preview.requiresHighValueApproval ? approvalToken ?? undefined : undefined,
        deliveryAddress,
      );
      setPlacedOrder(order);
      setLastRoutePreview({
        route: preview.deliveryRoute,
        restaurantName: preview.restaurant.name,
        deliveryAddress: preview.deliveryAddress ?? deliveryAddress ?? null,
        etaMinutes: preview.etaMinutes,
      });
      onOrderPlaced?.(order);
      setSuccess(`Order placed: ${order.id} (${order.status})`);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
      setConfirmed(false);
      await refresh();
    } catch (err) {
      if (!handleAuthError(err)) setError(err instanceof Error ? err.message : "Order failed.");
    } finally {
      setPlacing(false);
    }
  };

  const handleTrackOrder = async () => {
    if (!placedOrder || orderActionBusy) return;
    setOrderActionBusy(true);
    setError(null);
    try {
      setPlacedOrder(await orderApi.trackOrder(token, placedOrder.id));
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Could not track order.");
      }
    } finally {
      setOrderActionBusy(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!placedOrder || orderActionBusy) return;
    setOrderActionBusy(true);
    setError(null);
    try {
      const cancelled = await orderApi.cancelOrder(
        token,
        placedOrder.id,
        "Cancelled by user in Twiggy Genie.",
      );
      setPlacedOrder(cancelled);
      setSuccess(`Order cancelled: ${cancelled.id} (${cancelled.status})`);
    } catch (err) {
      if (!handleAuthError(err)) {
        setError(err instanceof Error ? err.message : "Could not cancel order.");
      }
    } finally {
      setOrderActionBusy(false);
    }
  };

  if (loading && !cart) return <div className="card card-padded">Loading cart…</div>;
  if (!cart) return <div className="card card-padded">Cart unavailable.</div>;

  const empty = cart.items.length === 0;
  const duplicateNameCounts = new Map<string, number>();
  for (const item of cart.items) {
    duplicateNameCounts.set(item.name, (duplicateNameCounts.get(item.name) ?? 0) + 1);
  }

  return (
    <div className="card card-padded" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <h3 style={{ margin: 0 }}>Cart</h3>
      {notice ? <div className="alert alert-info" role="status">{notice}</div> : null}
      {error ? <div className="alert alert-error">{error} <button className="btn btn-ghost btn-sm" onClick={() => void refresh()}>Retry</button></div> : null}
      {success ? <div className="alert alert-info">{success}</div> : null}
      {placedOrder ? (
        <div
          className="order-status-panel"
          role="region"
          aria-label="Recent order"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.5rem",
            borderTop: "1px solid var(--border-soft)",
            paddingTop: "0.75rem",
          }}
        >
          <strong>Recent order</strong>
          <div>Order ID: {placedOrder.id}</div>
          <div>Status: {placedOrder.status}</div>
          <div>Total: ₹{(placedOrder.totalPaise / 100).toFixed(2)}</div>
          {placedOrder.deliveryAddress ? <div>Delivering to: {placedOrder.deliveryAddress}</div> : null}
          {lastRoutePreview ? (
            <DeliveryRouteMap
              route={lastRoutePreview.route}
              restaurantName={lastRoutePreview.restaurantName}
              deliveryAddress={lastRoutePreview.deliveryAddress}
              etaMinutes={lastRoutePreview.etaMinutes}
            />
          ) : null}
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button
              className="btn btn-ghost btn-sm"
              type="button" onClick={() => void handleTrackOrder()}
              disabled={orderActionBusy}
            >
              {orderActionBusy ? "Please wait…" : "Track order"}
            </button>
            {placedOrder.status === "PLACED" || placedOrder.status === "ACCEPTED" || placedOrder.status === "PREPARING" ? (
              <button
                className="btn btn-ghost btn-sm"
                type="button" onClick={() => void handleCancelOrder()}
                disabled={orderActionBusy}
              >
                Cancel order
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {empty ? <p>Your cart is empty.</p> : null}
      {!empty && cart.restaurant ? <p><strong>{cart.restaurant.name}</strong></p> : null}
      {!empty && !cart.withinBudget ? <div className="alert alert-warning" role="alert">Your cart exceeds your saved budget. Reduce the quantity or remove an item before checkout.</div> : null}
      {quantityUpdating ? <p role="status" aria-live="polite" className="field-hint">Updating quantity…</p> : null}
      {!empty ? (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {cart.items.map((item) => (
            <li key={item.dishId} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", alignItems: "center", gap: "0.6rem", padding: "0.35rem 0", borderBottom: "1px solid var(--border-soft)" }}>
              <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "0.12rem" }}>
                <strong style={{ fontSize: "0.9rem", fontWeight: 550, overflowWrap: "anywhere" }}>{item.name}</strong>
                {(duplicateNameCounts.get(item.name) ?? 0) > 1 ? (
                  <span style={{ color: "var(--charcoal-400)", fontSize: "0.7rem" }}>Menu option {item.dishId}</span>
                ) : null}
                <span style={{ color: "var(--charcoal-500)", fontSize: "0.76rem" }}>₹{item.unitPriceRupees.toFixed(2)} each · {item.vegType === "nonveg" ? "Non-veg" : item.vegType === "egg" ? "Contains egg" : "Veg"}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.15rem" }} aria-label={`Quantity controls for ${item.name} option ${item.dishId}`}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm cart-quantity-button"
                  data-testid={`cart-decrease-${item.dishId}`}
                  aria-label={`Decrease ${item.name}${(duplicateNameCounts.get(item.name) ?? 0) > 1 ? ` option ${item.dishId}` : ""} quantity`}
                  title="Decrease quantity"
                  disabled={mutating}
                  onClick={() => handleQuantityStep(item.dishId, -1)}
                  style={{ width: "40px", height: "40px", minWidth: "40px", padding: 0, border: "1px solid var(--border-soft)", borderRadius: "999px", background: "var(--bg-surface)", fontWeight: 700 }}
                >−</button>
                <span
                  aria-live="polite"
                  aria-atomic="true"
                  data-testid={`cart-quantity-${item.dishId}`}
                  style={{ minWidth: "1.4rem", textAlign: "center", fontVariantNumeric: "tabular-nums" }}
                >{item.quantity}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm cart-quantity-button"
                  data-testid={`cart-increase-${item.dishId}`}
                  aria-label={`Increase ${item.name}${(duplicateNameCounts.get(item.name) ?? 0) > 1 ? ` option ${item.dishId}` : ""} quantity`}
                  title="Increase quantity"
                  disabled={mutating || item.quantity >= 50}
                  onClick={() => handleQuantityStep(item.dishId, 1)}
                  style={{ width: "40px", height: "40px", minWidth: "40px", padding: 0, border: "1px solid var(--border-soft)", borderRadius: "999px", background: "var(--bg-surface)", fontWeight: 700 }}
                >+</button>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${item.name}${(duplicateNameCounts.get(item.name) ?? 0) > 1 ? ` option ${item.dishId}` : ""}`} disabled={mutating} onClick={() => handleRemove(item.dishId)}>Remove</button>
              </div>
              <strong style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>₹{(item.lineTotalPaise / 100).toFixed(2)}</strong>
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
      <div className="delivery-location-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={handleSaveDeliveryPin} disabled={locationBusy || mutating}>
          {locationBusy ? "Saving location…" : "Use my current location for delivery map"}
        </button>
        {locationStatus ? <span className="field-hint" role="status">{locationStatus}</span> : null}
      </div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {!empty ? <button className="btn btn-ghost btn-sm" type="button" onClick={handleClear} disabled={mutating}>Clear</button> : null}
        {!empty ? <button className="btn btn-primary btn-sm" type="button" onClick={handlePreview} disabled={mutating || locationBusy || !cart.withinBudget || quantityUpdating}>Preview order</button> : null}
      </div>
      {preview ? (
        <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: "0.75rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <strong>Order preview</strong>
          <div>Delivering to: {preview.deliveryAddress ?? deliveryAddress ?? "No saved address"}</div>
          <div>ETA: {preview.etaMinutes} minutes</div>
          <DeliveryRouteMap
            route={preview.deliveryRoute}
            restaurantName={preview.restaurant.name}
            deliveryAddress={preview.deliveryAddress ?? deliveryAddress ?? null}
            etaMinutes={preview.etaMinutes}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", padding: "0.55rem 0", borderTop: "1px solid var(--border-soft)", borderBottom: "1px solid var(--border-soft)" }}>
            {preview.items.map((item) => (
              <div key={item.dishId} style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", fontSize: "0.84rem" }}>
                <span>{item.name} × {item.quantity}</span>
                <span>₹{(item.lineTotalPaise / 100).toFixed(2)}</span>
              </div>
            ))}
          </div>
          <div>Subtotal: ₹{(preview.subtotalPaise / 100).toFixed(2)}</div>
          <div>Delivery: ₹{(preview.deliveryFeePaise / 100).toFixed(2)}</div>
          <div>Tax: ₹{(preview.taxPaise / 100).toFixed(2)}</div>
          <div><strong>Final payable: ₹{(preview.totalPaise / 100).toFixed(2)}</strong></div>
          {!preview.withinBudget ? <div className="alert alert-warning" role="alert">This order exceeds your saved budget. Update your cart before placing it.</div> : null}
          {preview.requiresHighValueApproval ? (
            <div>
              <p>High-value approval required (over ₹2,000).</p>
              {!approvalToken ? (
                <button className="btn btn-ghost btn-sm" type="button" onClick={handleApprove}>Approve</button>
              ) : (
                <span>Approved.</span>
              )}
            </div>
          ) : null}
          <label style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", fontSize: "0.84rem" }}>
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>I reviewed the selected dishes and final payable amount, and I confirm this order.</span>
          </label>
          <button
            className="btn btn-primary btn-sm"
            type="button" onClick={handlePlace}
            disabled={placing || !confirmed || !preview.withinBudget || (preview.requiresHighValueApproval && !approvalToken)}
          >
            {placing ? "Placing…" : "Place order"}
          </button>
        </div>
      ) : null}
    </div>
  );
}