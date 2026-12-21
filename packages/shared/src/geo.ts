import { CITY_CENTER_COORDS, DELIVERY_SIMULATION, type SupportedCity } from "./constants.js";

export interface Coordinates {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle (straight-line) distance between two lat/lng points using Haversine formula.
 */
export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Frozen simulation ETA calculation:
 *   roadDistanceKm = haversineKm * 1.3
 *   travelMinutes  = ceil((roadDistanceKm / 20) * 60)
 *   totalEtaMins   = prepMinutes + travelMinutes
 */
export function estimateDeliveryEta(params: {
  prepMinutes: number;
  restaurantCoords: Coordinates;
  userCoords?: Coordinates;
  city: SupportedCity;
}): {
  straightLineKm: number;
  roadDistanceKm: number;
  travelMinutes: number;
  prepMinutes: number;
  totalEtaMinutes: number;
} {
  const destination = params.userCoords ?? CITY_CENTER_COORDS[params.city];
  const straightLineKm = haversineKm(params.restaurantCoords, destination);
  const roadDistanceKm = straightLineKm * DELIVERY_SIMULATION.ROAD_DISTANCE_FACTOR;
  const travelMinutes = Math.max(
    1,
    Math.ceil((roadDistanceKm / DELIVERY_SIMULATION.SPEED_KM_PER_HOUR) * 60),
  );
  return {
    straightLineKm: Number(straightLineKm.toFixed(2)),
    roadDistanceKm: Number(roadDistanceKm.toFixed(2)),
    travelMinutes,
    prepMinutes: params.prepMinutes,
    totalEtaMinutes: params.prepMinutes + travelMinutes,
  };
}
