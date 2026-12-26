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
} from "lucide-react";
import { humanizeSafetyReasons } from "@/lib/safety-copy";
import {
  formatRupeesFromPaise,
  type RestaurantMenuResponse,
  type RestaurantSearchItem,
} from "@/lib/api";

interface DiscoveryPanelProps {
  city: string;
  restaurants: RestaurantSearchItem[];
  exactMissMessage: string | null;
  loadingList: boolean;
  listError: string | null;
  selectedMenu: RestaurantMenuResponse | null;
  loadingMenu: boolean;
  menuError: string | null;
  onSearch: (query: string) => void;
  onSelectRestaurant: (restaurantId: string) => void;
  onAddToCart: (dishId: string) => void;
  addingDishId: string | null;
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
  restaurants,
  exactMissMessage,
  loadingList,
  listError,
  selectedMenu,
  loadingMenu,
  menuError,
  onSearch,
  onSelectRestaurant,
  onAddToCart,
  addingDishId,
  onCloseMenu,
}: DiscoveryPanelProps) {
  const [searchText, setSearchText] = useState("");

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

            {selectedMenu.restaurant.description.trim() ? (
              <p className="restaurant-description">{selectedMenu.restaurant.description}</p>
            ) : null}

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
                        Allergen details unavailable
                      </span>
                    ) : null}
                  </div>

                  <div style={{ fontSize: "0.78rem", color: "var(--charcoal-500)" }}>
                    Delivered total: {formatRupeesFromPaise(dish.totalWithDeliveryPaise)}{" "}
                    {!dish.withinBudget ? "· Over your saved budget" : ""}
                    {dish.allergens.length > 0 ? ` · Allergens: ${dish.allergens.join(", ")}` : ""}
                  </div>

                  {!dish.safety.safe ? (
                    <div className="dish-safety-block" role="note">
                      <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
                      <span>Not available for your preferences. {humanizeSafetyReasons(dish.safety.reasons)}</span>
                    </div>
                  ) : !dish.isAvailable ? (
                    <span className="field-hint">Currently unavailable</span>
                  ) : !dish.withinBudget ? (
                    <span className="field-hint">Over your saved budget, including delivery</span>
                  ) : (
                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.25rem" }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onAddToCart(dish.id)}
                        disabled={addingDishId !== null}
                      >
                        {addingDishId === dish.id ? "Adding…" : "Add to cart"}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="alert alert-info" style={{ fontSize: "0.78rem" }}>
              Add a safe dish to your cart, then review the delivery fee and confirm your order in the cart panel.
            </div>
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

      {!loadingList && restaurants.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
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
                min · {r.matchingDishCount} safe dishes
              </div>

              {r.sampleSafeDishes.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                  <span className="badge badge-forest" style={{ alignSelf: "flex-start" }}>
                    Matching safe dishes
                  </span>
                  {r.sampleSafeDishes.slice(0, 3).map((dish) => (
                    <div
                      key={dish.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.65rem",
                        padding: "0.55rem 0",
                        borderTop: "1px solid var(--border-soft)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: "0.84rem" }}>{dish.name}</strong>
                        <div style={{ fontSize: "0.75rem", color: "var(--charcoal-500)" }}>
                          Spice {dish.spiceLevel}/5 · {dish.etaMinutes} min ·{" "}
                          {formatRupeesFromPaise(dish.totalWithDeliveryPaise)} delivered
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onAddToCart(dish.id)}
                        disabled={
                          addingDishId !== null ||
                          !dish.isAvailable ||
                          !dish.safety.safe ||
                          !dish.withinBudget
                        }
                      >
                        {addingDishId === dish.id ? "Adding…" : "Add to cart"}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.15rem" }}>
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
      ) : null}
    </aside>
  );
}
