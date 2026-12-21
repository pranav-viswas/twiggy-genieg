import { PRICING_RULES } from "./constants.js";

export interface PricedLineItem {
  unitPricePaise: number;
  quantity: number;
}

export interface PriceBreakdown {
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  requiresHighValueApproval: boolean;
}

/** Convert integer rupees to integer paise. */
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** Convert integer paise to numeric rupees for display. */
export function paiseToRupees(paise: number): number {
  return paise / 100;
}

/**
 * Frozen simulation pricing calculation:
 * - No GST (taxPaise = 0)
 * - Flat ₹30 delivery fee (3000 paise) for non-empty carts
 * - High-value explicit user approval required when final payable total > ₹2,000 (200000 paise)
 */
export function calculateOrderPricing(items: PricedLineItem[]): PriceBreakdown {
  const subtotalPaise = items.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0);
  const deliveryFeePaise = items.length > 0 ? PRICING_RULES.DELIVERY_FEE_PAISE : 0;
  const taxPaise = 0;
  const totalPaise = subtotalPaise + deliveryFeePaise + taxPaise;

  return {
    subtotalPaise,
    deliveryFeePaise,
    taxPaise,
    totalPaise,
    requiresHighValueApproval: totalPaise > PRICING_RULES.HIGH_VALUE_THRESHOLD_PAISE,
  };
}

/**
 * Frozen budget rule: budget applies to the FINAL payable amount (including ₹30 delivery fee).
 */
export function isWithinBudget(totalPaise: number, budgetRupees: number): boolean {
  return totalPaise <= rupeesToPaise(budgetRupees);
}
