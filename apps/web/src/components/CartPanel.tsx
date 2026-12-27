"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, saveDeliveryLocation } from "@/lib/api";
import * as cartApi from "@/lib/cart";
import * as orderApi from "@/lib/order";
import { DeliveryRouteMap } from "@/components/DeliveryRouteMap";

function toLiveOrderStatus(order: orderApi.OrderDto): orderApi.LiveOrderStatus {
  return {
    orderId: order.id,
    status: order.status,
    etaMinutes: order.etaMinutes,
    events: order.events,
    updatedAt: order.updatedAt,
  };
}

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
  onAskGenie,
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
  onAskGenie?: (prompt: string) => void;
}) {
  const [cart, setCart] = useState<cartApi.CartViewDto | null>(null);
  const cartRef = useRef<cartApi.CartViewDto | null>(null);
  // Every cart mutation (quantity, remove, clear) shares one ordered queue.
  // This prevents stale quantity writes and delete/update races.
  const cartMutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingCartOpsRef = useRef(0);
  const [cartUpdating, setCartUpdating] = useState(false);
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
  const [preferenceMemory, setPreferenceMemory] = useState<orderApi.PreferenceMemoryDto | null>(null);
  const [preferencesLoading, setPreferencesLoading] = useState(true);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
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

  const refreshPreferenceMemory = useCallback(async () => {
    setPreferencesLoading(true);
    try {
      setPreferenceMemory(await orderApi.getPreferenceMemory(token));
      setPreferencesError(null);
    } catch (err) {
      if (!handleAuthError(err)) {
        setPreferencesError(err instanceof Error ? err.message : "Could not load your saved usuals.");
      }
    } finally {
      setPreferencesLoading(false);
    }
  }, [token, handleAuthError]);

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
    void refreshPreferenceMemory();
  }, [refreshPreferenceMemory]);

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
        void refreshPreferenceMemory();
        // Publish the confirmed initial state to chat immediately; SSE will
        // replace this same chat entry as later server statuses arrive.
        onOrderStatusUpdate?.(toLiveOrderStatus(order));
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
  }, [agentOrderId, agentOrderRefreshKey, token, handleAuthError, onOrderStatusUpdate, refreshPreferenceMemory]);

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

  const enqueueCartOperation = useCallback(
    (fn: () => Promise<cartApi.CartViewDto | null>, releaseMutationLock = false) => {
      pendingCartOpsRef.current += 1;
      setCartUpdating(true);
      setError(null);
      setPreview(null);
      setApprovalToken(null);
      setIdempotencyKey(null);
      setConfirmed(false);

      const operation = cartMutationQueueRef.current.then(async () => {
        const updated = await fn();
        if (updated) applyCart(updated);
      });

      // Always recover the queue after an API error so one failed request cannot
      // permanently disable all following cart controls.
      cartMutationQueueRef.current = operation
        .catch(async (err: unknown) => {
          if (!handleAuthError(err)) {
            const message = err instanceof Error ? err.message : "Cart update failed.";
            // Refresh server state first; refresh clears stale errors as it starts.
            // Re-apply this mutation error afterwards so the user sees why it failed.
            await refresh();
            setError(message);
          }
        })
        .finally(() => {
          pendingCartOpsRef.current = Math.max(0, pendingCartOpsRef.current - 1);
          if (pendingCartOpsRef.current === 0) setCartUpdating(false);
          if (releaseMutationLock) {
            mutationLockRef.current = false;
            setMutating(false);
          }
        });
    },
    [applyCart, handleAuthError, refresh],
  );

  const mutate = useCallback(
    (fn: () => Promise<cartApi.CartViewDto>) => {
      if (mutationLockRef.current) return;
      // Queue remove/clear after any accepted +/- requests and stop accepting
      // more quantity taps until this destructive operation has completed.
      mutationLockRef.current = true;
      setMutating(true);
      enqueueCartOperation(fn, true);
    },
    [enqueueCartOperation],
  );

  const handleQuantityStep = (dishId: string, delta: -1 | 1) => {
    if (mutationLockRef.current) return;

    enqueueCartOperation(async () => {
      // Resolve quantity only when this operation reaches the front of the queue.
      // The cart ref is updated after each successful server response.
      const item = cartRef.current?.items.find((entry) => entry.dishId === dishId);

      if (!item) {
        if (delta < 0) return null;
        return cartApi.addToCart(token, dishId, 1);
      }

      const nextQuantity = Math.max(0, Math.min(50, item.quantity + delta));
      if (nextQuantity === item.quantity) return null;

      // PATCH quantity=0 is the supported, tested item-removal contract.
      // Do not fall back to DELETE here: it rejects the cart path in production.
      return cartApi.updateCartItem(token, dishId, nextQuantity);
    });
  };

  const handleRemove = (dishId: string) => {
    // The PATCH quantity contract explicitly supports zero as removal. Use it
    // for the UI action so remove shares the same validated path as +/-.
    void mutate(() => cartApi.updateCartItem(token, dishId, 0));
  };

  const handleClear = () => {
    void mutate(() => cartApi.clearCart(token));
  };

  const handlePreview = async () => {
    setError(null);
    setSuccess(null);
    try {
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
    }
  };

  const handleSaveDeliveryPin = () => {
    setLocationStatus(null);
    if (locationBusy) return;
    if (!navigator.geolocation) {
      setLocationStatus("Location services are not available in this browser.");
      return;
    }
    setLocationBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          await saveDeliveryLocation(token, position.coords.latitude, position.coords.longitude);
          setLocationStatus("Delivery pin saved. Refresh the order preview to see your route.");
          if (cart && cart.items.length > 0) {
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
      await refreshPreferenceMemory();
      onOrderStatusUpdate?.(toLiveOrderStatus(order));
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
      await refreshPreferenceMemory();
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
      const tracked = await orderApi.trackOrder(token, placedOrder.id);
      setPlacedOrder(tracked);
      onOrderStatusUpdate?.(toLiveOrderStatus(tracked));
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
      await refreshPreferenceMemory();
      onOrderStatusUpdate?.(toLiveOrderStatus(cancelled));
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
    <div className="cart-stack">
      <section className="card card-padded cart-panel-card" aria-label="Cart">
      <h3 style={{ margin: 0 }}>Cart</h3>
      {notice && !notice.startsWith("Genie placed your confirmed order") ? (
        <div className="alert alert-info" role="status">{notice}</div>
      ) : null}
      {error ? <div className="alert alert-error">{error} <button className="btn btn-ghost btn-sm" onClick={() => void refresh()}>Retry</button></div> : null}
      {success && !placedOrder ? <div className="alert alert-info">{success}</div> : null}
      {empty ? <p>{placedOrder ? "Your cart is empty. Your latest order is shown below." : "Your cart is empty."}</p> : null}
      {!empty && cart.restaurant ? <p><strong>{cart.restaurant.name}</strong></p> : null}
      {!empty && !cart.withinBudget ? <div className="alert alert-warning" role="alert">Your cart exceeds your saved budget. Reduce the quantity or remove an item before checkout.</div> : null}
      {cartUpdating ? <p role="status" aria-live="polite" className="field-hint">Updating cart…</p> : null}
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
      {!empty ? (
        <div className="delivery-location-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleSaveDeliveryPin} disabled={locationBusy}>
            {locationBusy ? "Saving location…" : "Use my current location for delivery map"}
          </button>
          {locationStatus ? <span className="field-hint" role="status">{locationStatus}</span> : null}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {!empty ? <button className="btn btn-ghost btn-sm" type="button" onClick={handleClear} disabled={mutating}>Clear</button> : null}
        {!empty ? <button className="btn btn-primary btn-sm" type="button" onClick={handlePreview} disabled={mutating || !cart.withinBudget}>Preview order</button> : null}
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
      </section>

      {placedOrder ? (
        <section className="card card-padded order-summary-card" role="region" aria-label="Recent order">
          <div className="order-summary-header">
            <div>
              <span className="field-hint">ORDER CONFIRMATION</span>
              <h3>Recent order</h3>
              <span className="order-summary-id" title={placedOrder.id}>
                Order #{placedOrder.id.slice(0, 8).toUpperCase()}
              </span>
              {lastRoutePreview?.restaurantName ? (
                <strong className="order-summary-restaurant">{lastRoutePreview.restaurantName}</strong>
              ) : null}
            </div>
            <span className={`badge ${placedOrder.status === "CANCELLED" ? "badge-warning" : "badge-forest"}`}>
              {placedOrder.status.replaceAll("_", " ")}
            </span>
          </div>

          <div className="order-summary-stats">
            <div className="order-summary-stat">
              <span>Order total</span>
              <strong>₹{(placedOrder.totalPaise / 100).toFixed(2)}</strong>
            </div>
            <div className="order-summary-stat">
              <span>Delivery ETA</span>
              <strong>{placedOrder.etaMinutes} min</strong>
            </div>
            <div className="order-summary-stat">
              <span>Items</span>
              <strong>{placedOrder.items.reduce((sum, item) => sum + item.quantity, 0)}</strong>
            </div>
          </div>

          {placedOrder.deliveryAddress ? (
            <p className="order-summary-address">
              <strong>Delivering to</strong>
              <span>{placedOrder.deliveryAddress}</span>
            </p>
          ) : null}

          <ul className="order-summary-items" aria-label="Ordered items">
            {placedOrder.items.map((item, index) => (
              <li key={`${item.dishId}-${index}`}>
                <span>{item.dishNameSnapshot} × {item.quantity}</span>
              </li>
            ))}
          </ul>

          {lastRoutePreview ? (
            <DeliveryRouteMap
              route={lastRoutePreview.route}
              restaurantName={lastRoutePreview.restaurantName}
              deliveryAddress={lastRoutePreview.deliveryAddress}
              etaMinutes={lastRoutePreview.etaMinutes}
            />
          ) : null}

          <div className="order-summary-actions">
            <button
              className="btn btn-secondary btn-sm"
              type="button"
              onClick={() => void handleTrackOrder()}
              disabled={orderActionBusy}
            >
              {orderActionBusy ? "Refreshing…" : "Track order"}
            </button>
            {placedOrder.status === "PLACED" || placedOrder.status === "ACCEPTED" || placedOrder.status === "PREPARING" ? (
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => void handleCancelOrder()}
                disabled={orderActionBusy}
              >
                Cancel order
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="card card-padded preference-memory-card" role="region" aria-label="Your usuals">
        <div className="preference-memory-header">
          <div>
            <span className="field-hint">G2 · PRIVATE TO YOUR ACCOUNT</span>
            <h3>Your usuals</h3>
          </div>
          {preferenceMemory && preferenceMemory.previousOrders > 0 ? (
            <span className="badge badge-neutral">{preferenceMemory.previousOrders} orders</span>
          ) : null}
        </div>
        <p className="field-hint">
          Genie learns restaurant-specific favourites from your non-cancelled orders. Your history is not shared with other accounts.
        </p>

        {preferencesLoading ? <p className="field-hint" role="status">Loading your usuals…</p> : null}
        {preferencesError ? (
          <div className="preference-memory-error" role="status">
            <span>{preferencesError}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refreshPreferenceMemory()}>
              Retry
            </button>
          </div>
        ) : null}
        {!preferencesLoading && !preferencesError && (!preferenceMemory || preferenceMemory.previousOrders === 0) ? (
          <p className="preference-memory-empty">
            Your usuals will appear here after your first order. Genie will keep favourites separate for each restaurant.
          </p>
        ) : null}
        {preferenceMemory?.restaurantUsuals?.length ? (
          <div className="preference-memory-list">
            {preferenceMemory.restaurantUsuals.slice(0, 3).map((restaurant) => (
              <div className="preference-memory-row" key={restaurant.restaurant}>
                <div className="preference-memory-copy">
                  <strong>{restaurant.restaurant}</strong>
                  <span>{restaurant.orders} previous {restaurant.orders === 1 ? "order" : "orders"}</span>
                  <div className="preference-memory-items">
                    {restaurant.items.slice(0, 2).map((item) => (
                      <span key={item.name}>
                        {item.name} · {item.orders}×
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm preference-memory-ask"
                  disabled={!onAskGenie}
                  onClick={() => onAskGenie?.(`My usual from ${restaurant.restaurant}`)}
                >
                  Ask Genie
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}