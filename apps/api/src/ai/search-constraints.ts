/**
 * Applies explicit numeric food-search constraints from the user's latest message
 * to the model-generated search_restaurants arguments.
 *
 * This is a fail-closed guard: the model may make a search stricter, but it cannot
 * silently drop a clear spice, budget, or delivery-time constraint.
 */
function mergeMinimum(
  current: unknown,
  required: number,
): number {
  return typeof current === "number" && Number.isFinite(current)
    ? Math.max(current, required)
    : required;
}

function mergeMaximum(
  current: unknown,
  required: number,
): number {
  return typeof current === "number" && Number.isFinite(current)
    ? Math.min(current, required)
    : required;
}

function parsePositiveNumber(value: string): number | undefined {
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function enforceExplicitSearchConstraints(
  userMessage: string,
  modelArgs: Record<string, unknown>,
): Record<string, unknown> {
  const args = { ...modelArgs };
  const message = userMessage.toLowerCase();

  const asksForMildFood =
    /\b(?:not\s+(?:too\s+)?spicy|mild|no\s+spice|less\s+spicy|low\s+spice)\b/i.test(
      message,
    );
  const asksForVerySpicy = /\b(?:very\s+spicy|extra\s+spicy|extremely\s+spicy)\b/i.test(
    message,
  );
  const asksForSpicy = /\bspicy\b/i.test(message);

  if (asksForMildFood) {
    args.maxSpiceLevel = mergeMaximum(args.maxSpiceLevel, 2);
  } else if (asksForVerySpicy) {
    args.minSpiceLevel = mergeMinimum(args.minSpiceLevel, 4);
  } else if (asksForSpicy) {
    args.minSpiceLevel = mergeMinimum(args.minSpiceLevel, 3);
  }

  // Avoid matching "within 30 minutes" as a ₹30 budget: budget terms must be
  // under/below/less-than/up-to/at-most or an explicit "budget" phrase.
  const budgetMatch = message.match(
    /\b(?:under|below|less\s+than|up\s+to|at\s+most|budget(?:\s+of)?)\s*(?:₹|rs\.?\s*|inr\s*)?([\d,]+(?:\.\d{1,2})?)/i,
  );
  if (budgetMatch?.[1]) {
    const budget = parsePositiveNumber(budgetMatch[1]);
    if (budget !== undefined) {
      args.maxBudgetRupees = mergeMaximum(args.maxBudgetRupees, budget);
    }
  }

  const ratingMatch =
    message.match(/\b(?:rating(?:\s+of)?|rated|at\s+least)\s*(?:above|over|at\s+least)?\s*([0-5](?:\.\d)?)(?:\s*\+)?/i) ??
    message.match(/\b([0-5](?:\.\d)?)\s*\+\s*(?:star|rating)/i);
  if (ratingMatch?.[1]) {
    const rating = Number(ratingMatch[1]);
    if (Number.isFinite(rating) && rating >= 0 && rating <= 5) {
      args.minRating = mergeMinimum(args.minRating, rating);
    }
  }

  const etaMatch = message.match(
    /\b(?:within|in|under|less\s+than|no\s+more\s+than|at\s+most|arrives?\s+(?:in|within))\s*(\d{1,3})\s*(?:minutes?|mins?)\b/i,
  );
  if (etaMatch?.[1]) {
    const eta = parsePositiveNumber(etaMatch[1]);
    if (eta !== undefined) {
      args.maxEtaMinutes = mergeMaximum(args.maxEtaMinutes, eta);
    }
  }

  return args;
}
