"use client";

import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Flame,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  ShoppingCart,
  Loader2,
} from "lucide-react";
import {
  formatRupeesFromPaise,
  type RestaurantMenuResponse,
  type RestaurantSearchItem,
} from "@/lib/api";
import * as cartApi from "@/lib/cart";

interface DiscoveryPanelProps {
  city: string;
  token: string;
  onCartChanged: () => void;
  restaurants: RestaurantSearchItem[];
  exactMissMessage: string | null;
  loadingList: boolean;
  listError: string | null;
  selectedMenu: RestaurantMenuResponse | null;
  loadingMenu: boolean;
  menuError: string | null;
  onSearch: (query: string) => void;
  onSelectRestaurant: (restaurantId: string) => void;
  onCloseMenu: () => void;
}

function vegBadgeClass(vegType: "veg" | "egg" | "nonveg"): string {
  if (vegType === "veg") return "badge-forest";
  if (vegType === "egg") return "badge-warning";
  return "badge-danger";
}

function renderSpiceLabel(level: number): string {
  if (level === 0) return "0/5 · Mild";
  if (level <= 2) return `${level}/5 · Light`;
  if (level === 3) return `${level}/5 · Medium`;
  return `${level}/5 · Spicy`;
}

export function DiscoveryPanel({
  city,
  token,
  onCartChanged,
  restaurants,
  exactMissMessage,
  loadingList,
  listError,
  selectedMenu,
  loadingMenu,
  menuError,
  onSearch,
  onSelectRestaurant,
  onCloseMenu,
}: DiscoveryPanelProps) {
  const [searchText, setSearchText] = useState("");
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [addedDishId, setAddedDishId] = useState<string | null>(null);

  const handleAddToCart = async (dishId: string) => {
    setAddingDishId(dishId);
    setCartError(null);
    setAddedDishId(null);
    try {
      await cartApi.addToCart(token, dishId, 1);
      setAddedDishId(dishId);
      onCartChanged();
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Could not add this dish to your cart.");
    } finally {
      setAddingDishId(null);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(searchText.trim());
  };

  if (selectedMenu || loadingMenu || menuError) {
    return (
      <aside className="results-panel card card-padded" aria-label="Restaurant menu">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCloseMenu}>
            <ArrowLeft size={15} />
            Back to results
          </button>
          {selectedMenu ? (
            <span className="badge badge-forest">
              {selectedMenu.safeDishCount}/{selectedMenu.totalDishCount} safe
            </span>
          ) : null}
        </div>

        {loadingMenu ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <div className="skeleton" style={{ height: 24, width: "65%" }} />
            <div className="skeleton" style={{ height: 14, width: "90%" }} />
            <div className="skeleton" style={{ height: 64, width: "100%" }} />
            <div className="skeleton" style={{ height: 64, width: "100%" }} />
          </div>
        ) : null}

        {menuError ? (
          <div className="alert alert-error" role="alert">
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
            <span>{menuError}</span>
          </div>
        ) : null}

        {selectedMenu ? (
          <>
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                <h2 style={{ fontSize: "1.25rem" }}>{selectedMenu.restaurant.name}</h2>
                <span className="badge badge-neutral">
                  <Star size={11} />
                  {selectedMenu.restaurant.rating.toFixed(1)}
                </span>
              </div>
              <p style={{ fontSize: "0.84rem", color: "var(--charcoal-500)", marginTop: "0.2rem" }}>
                {selectedMenu.restaurant.cuisine} · {selectedMenu.restaurant.openHours} ·{" "}
                {selectedMenu.restaurant.isOpen ? "Open" : "Closed"}
              </p>
            </div>

            <div className="alert alert-warning" style={{ fontSize: "0.78rem" }}>
              <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
              <div>
                <strong>Untrusted restaurant description:</strong>{" "}
                <span>{selectedMenu.restaurant.description}</span>
              </div>
            </div>

            {cartError ? <div className="alert alert-error" role="alert">{cartError}</div> : null}
            <div>
              {selectedMenu.dishes.map((dish) => (
                <div key={dish.id} className="dish-row">
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                    <strong style={{ fontSize: "0.9rem" }}>{dish.name}</strong>
                    <strong style={{ fontSize: "0.9rem", whiteSpace: "nowrap" }}>
                      ₹{dish.priceRupees}
                    </strong>
                  </div>

                  <div className="chip-grid" style={{ gap: "0.35rem" }}>
                    <span className={`badge ${vegBadgeClass(dish.vegType)}`}>{dish.vegType}</span>
                    {dish.isJainFriendly ? <span className="badge badge-forest">Jain</span> : null}
                    <span className="badge badge-neutral">
                      <Flame size={11} />
                      {renderSpiceLabel(dish.spiceLevel)}
                    </span>
                    <span className="badge badge-neutral">
                      <Clock size={11} />
                      {dish.etaMinutes} min
                    </span>
                    {dish.allergenInfoStatus !== "COMPLETE" ? (
                      <span className="badge badge-warning">
                        Allergens: {dish.allergenInfoStatus}
                      </span>
                    ) : null}
                  </div>

                  <div style={{ fontSize: "0.78rem", color: "var(--charcoal-500)" }}>
                    Total w/ ₹30 delivery: {formatRupeesFromPaise(dish.totalWithDeliveryPaise)}{" "}
                    {!dish.withinBudget ? "· Over budget" : ""}
                    {dish.allergens.length > 0 ? ` · Allergens: ${dish.allergens.join(", ")}` : ""}
                  </div>

                  {!dish.safety.safe ? (
                    <div style={{ fontSize: "0.78rem", color: "var(--accent-danger)" }}>
                      Blocked for your profile: {dish.safety.reasons.join(" ")}
                    </div>
                  ) : null}
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.55rem" }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleAddToCart(dish.id)}
                      disabled={!dish.safety.safe || !dish.isAvailable || !selectedMenu.restaurant.isOpen || addingDishId !== null}
                    >
                      {addingDishId === dish.id ? <Loader2 size={14} className="spin" /> : <ShoppingCart size={14} />}
                      {addingDishId === dish.id ? "Adding…" : addedDishId === dish.id ? "Add another" : "Add to cart"}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <p style={{ fontSize: "0.78rem", color: "var(--charcoal-500)" }}>
              Add safe, available dishes to your cart. Review quantities and confirm your order in the cart below.
            </p>
          </>
        ) : null}
      </aside>
    );
  }

  return (
    <aside className="results-panel card card-padded" aria-label="Restaurant results">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <div>
          <h2 style={{ fontSize: "1.2rem" }}>Restaurants in {city}</h2>
          <p style={{ fontSize: "0.8rem", color: "var(--charcoal-500)" }}>
            Filtered live by your diet, allergens &amp; budget.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onSearch(searchText.trim())}
          title="Refresh restaurants"
        >
          <RefreshCw size={14} className={loadingList ? "spin" : undefined} />
        </button>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", gap: "0.45rem" }}>
        <input
          className="input"
          type="text"
          placeholder="Search name, cuisine, or dish…"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
        <button type="submit" className="btn btn-secondary btn-sm" aria-label="Search">
          <Search size={15} />
        </button>
      </form>

      {listError ? (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
          <span>{listError}</span>
        </div>
      ) : null}

      {exactMissMessage ? (
        <div className="alert alert-warning" role="status">
          <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
          <span>{exactMissMessage}</span>
        </div>
      ) : null}

      {loadingList ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <div className="skeleton" style={{ height: 96 }} />
          <div className="skeleton" style={{ height: 96 }} />
          <div className="skeleton" style={{ height: 96 }} />
        </div>
      ) : null}

      {!loadingList && !listError && !exactMissMessage && restaurants.length === 0 ? (
        <div style={{ fontSize: "0.88rem", color: "var(--charcoal-500)", padding: "0.75rem 0" }}>
          No matching open restaurants found for your current filters.
        </div>
      ) : null}

      {cartError ? <div className="alert alert-error" role="alert">{cartError}</div> : null}
      {!loadingList && restaurants.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
          {restaurants.slice(0, 12).map((r) => (
            <div key={r.id} className="restaurant-card">
              <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                <strong style={{ fontSize: "0.95rem" }}>{r.name}</strong>
                <span className="badge badge-neutral">
                  <Star size={11} />
                  {r.rating.toFixed(1)}
                </span>
              </div>
              <div style={{ fontSize: "0.82rem", color: "var(--charcoal-500)" }}>
                {r.cuisine} · <Clock size={12} style={{ verticalAlign: "-2px" }} /> {r.etaMinutes}{" "}
                min · {r.matchingDishCount} matching dishes
              </div>
              {r.sampleSafeDishes.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem", marginTop: "0.55rem" }}>
                  <strong style={{ fontSize: "0.8rem" }}>Matching dishes</strong>
                  {r.sampleSafeDishes.map((dish) => (
                    <div key={dish.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", paddingTop: "0.45rem", borderTop: "1px solid var(--border-soft)" }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ display: "block", fontSize: "0.83rem" }}>{dish.name}</strong>
                        <span style={{ display: "block", color: "var(--charcoal-500)", fontSize: "0.75rem" }}>
                          {dish.spiceLevel}/5 spice · {dish.etaMinutes} min · {formatRupeesFromPaise(dish.totalWithDeliveryPaise)} incl. delivery
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleAddToCart(dish.id)}
                        disabled={!r.isOpen || !dish.isAvailable || !dish.safety.safe || !dish.withinBudget || addingDishId !== null}
                        aria-label={"Add " + dish.name + " from " + r.name + " to cart"}
                      >
                        {addingDishId === dish.id ? <Loader2 size={13} className="spin" /> : <ShoppingCart size={13} />}
                        {addingDishId === dish.id ? "Adding…" : addedDishId === dish.id ? "Added" : "Add"}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.55rem" }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onSelectRestaurant(r.id)}
                >
                  View full menu
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}}
    </aside>
  );
}
