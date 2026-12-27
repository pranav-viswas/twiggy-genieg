"use client";

import type { DeliveryRouteDto } from "@/lib/order";

export function DeliveryRouteMap({
  route,
  restaurantName,
  deliveryAddress,
  etaMinutes,
}: {
  route: DeliveryRouteDto | null | undefined;
  restaurantName: string;
  deliveryAddress: string | null;
  etaMinutes: number;
}) {
  if (!route) {
    return (
      <section className="delivery-map-card" aria-label="Delivery route preview">
        <div className="delivery-map-heading">
          <strong>Delivery route</strong>
          <span className="delivery-map-muted">Map pin needed</span>
        </div>
        <div className="delivery-map-empty">
          <span className="delivery-map-pin-icon" aria-hidden="true">⌖</span>
          <div>
            <strong>Pin your delivery location to see the route</strong>
            <p>Use the location button below. Your typed address remains the delivery address.</p>
          </div>
        </div>
      </section>
    );
  }

  const minLat = Math.min(route.restaurant.lat, route.delivery.lat);
  const maxLat = Math.max(route.restaurant.lat, route.delivery.lat);
  const minLng = Math.min(route.restaurant.lng, route.delivery.lng);
  const maxLng = Math.max(route.restaurant.lng, route.delivery.lng);
  const latSpan = Math.max(maxLat - minLat, 0.004);
  const lngSpan = Math.max(maxLng - minLng, 0.004);
  const from = {
    x: 34 + ((route.restaurant.lng - minLng) / lngSpan) * 252,
    y: 28 + ((maxLat - route.restaurant.lat) / latSpan) * 142,
  };
  const to = {
    x: 34 + ((route.delivery.lng - minLng) / lngSpan) * 252,
    y: 28 + ((maxLat - route.delivery.lat) / latSpan) * 142,
  };
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2 - 26;

  return (
    <section className="delivery-map-card" aria-label="Delivery route preview">
      <div className="delivery-map-heading">
        <strong>Delivery route</strong>
        <span className="delivery-map-eta">{etaMinutes} min est.</span>
      </div>
      <svg className="delivery-map-svg" viewBox="0 0 320 200" role="img" aria-label={`Illustrative route from ${restaurantName} to your delivery address`}>
        <defs>
          <pattern id="delivery-map-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#dbe5dc" strokeWidth="1" />
          </pattern>
        </defs>
        <rect x="0" y="0" width="320" height="200" rx="14" fill="#edf3ed" />
        <rect x="0" y="0" width="320" height="200" rx="14" fill="url(#delivery-map-grid)" />
        <path d="M-20 155 C54 124 84 168 142 132 S252 88 342 110" fill="none" stroke="#d4e0d5" strokeWidth="17" strokeLinecap="round" />
        <path d="M42 -10 C72 44 96 64 134 94 S188 142 202 214" fill="none" stroke="#ffffff" strokeWidth="10" strokeLinecap="round" />
        <path d="M250 -12 C224 42 242 84 288 132 S304 174 328 202" fill="none" stroke="#ffffff" strokeWidth="9" strokeLinecap="round" />
        <path d={`M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}`} fill="none" stroke="#1e6849" strokeWidth="5" strokeDasharray="7 6" strokeLinecap="round" />
        <circle cx={from.x} cy={from.y} r="12" fill="#ffffff" stroke="#1e6849" strokeWidth="4" />
        <circle cx={from.x} cy={from.y} r="4" fill="#1e6849" />
        <circle cx={to.x} cy={to.y} r="12" fill="#ffffff" stroke="#c46c35" strokeWidth="4" />
        <path d={`M ${to.x} ${to.y - 4} l 0 8 M ${to.x - 4} ${to.y} l 8 0`} stroke="#c46c35" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <div className="delivery-map-legends">
        <span><i className="delivery-map-dot delivery-map-dot-restaurant" />{restaurantName}</span>
        <span><i className="delivery-map-dot delivery-map-dot-home" />{deliveryAddress || "Saved delivery pin"}</span>
      </div>
      <p className="delivery-map-footnote">
        {route.straightLineDistanceKm.toFixed(2)} km straight-line estimate. The in-app line is illustrative; use Google Maps for the actual driving route.
      </p>
      <a
        className="btn btn-secondary btn-sm"
        href={`https://www.google.com/maps/dir/?api=1&origin=${route.restaurant.lat},${route.restaurant.lng}&destination=${route.delivery.lat},${route.delivery.lng}&travelmode=driving`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open driving directions from ${restaurantName} to ${deliveryAddress || "your delivery pin"} in Google Maps`}
      >
        Open driving directions
      </a>
    </section>
  );
}
