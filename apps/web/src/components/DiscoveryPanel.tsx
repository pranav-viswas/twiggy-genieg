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
  onSearch: (query: string, priceBand?: 1 | 2 | 3) => void;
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
  const [selectedPriceBand, setSelectedPriceBand] = useState<"all" | "1" | "2" | "3">("all");

  const applySearch = (query: string) => {
    onSearch(query, selectedPriceBand === "all" ? undefined : Number(selectedPriceBand) as 1 | 2 | 3);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    applySearch(searchText.trim());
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
                </div>
              ))}
            </div>

            <div className="alert alert-info" style={{ fontSize: "0.78rem" }}>
              Cart actions, order preview, and explicit confirmation UI ship in Phase 4D.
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
          onClick={() => applySearch(searchText.trim())}
          title="Refresh restaurants"
        >
          <RefreshCw size={14} className={loadingList ? "spin" : undefined} />
        </button>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
        <div style={{ display: "flex", gap: "0.45rem" }}>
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
        </div>
        <label className="field" style={{ gap: "0.25rem" }}>
          <span className="field-label">Restaurant price band</span>
          <select
            className="select"
            aria-label="Restaurant price band"
            value={selectedPriceBand}
            onChange={(e) => {
              const value = e.target.value as "all" | "1" | "2" | "3";
              setSelectedPriceBand(value);
              onSearch(searchText.trim(), value === "all" ? undefined : Number(value) as 1 | 2 | 3);
            }}
          >
            <option value="all">All price bands</option>
            <option value="1">1 · Budget</option>
            <option value="2">2 · Mid-range</option>
            <option value="3">3 · Premium</option>
          </select>
        </label>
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
                {r.cuisine} · Price band {r.priceBand} · <Clock size={12} style={{ verticalAlign: "-2px" }} /> {r.etaMinutes}{" "}
                min · {r.matchingDishCount} safe dishes
              </div>

              {r.sampleSafeDishes.length > 0 ? (
                <div style={{ fontSize: "0.8rem", color: "var(--charcoal-700)" }}>
                  Top: {r.sampleSafeDishes[0]!.name} (₹{r.sampleSafeDishes[0]!.priceRupees}, total{" "}
                  {formatRupeesFromPaise(r.sampleSafeDishes[0]!.totalWithDeliveryPaise)})
                </div>
              ) : null}

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.15rem" }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onSelectRestaurant(r.id)}
                >
                  View menu
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </aside>
  );
}
