export function humanizeSafetyReason(reason: string): string {
  const dietMatch = reason.match(/violates diet "([^"]+)"/i);
  if (dietMatch?.[1]) {
    const dietLabels: Record<string, string> = {
      veg: "vegetarian",
      jain: "Jain",
      eggetarian: "eggetarian",
      nonveg: "non-vegetarian",
    };
    const label = dietLabels[dietMatch[1].toLowerCase()] ?? "saved dietary";
    return `Not suitable for your ${label} preference.`;
  }

  const allergenMatch = reason.match(/contains restricted allergen "([^"]+)"/i);
  if (allergenMatch?.[1]) {
    const allergen =
      allergenMatch[1].charAt(0).toUpperCase() + allergenMatch[1].slice(1);
    return `Contains ${allergen}, which you asked us to avoid.`;
  }

  if (/fish-named with no "fish" allergen tag/i.test(reason)) {
    return "Fish allergen details could not be verified, so we blocked this dish for your safety.";
  }

  if (/has (?:MISSING|UNKNOWN) allergen data/i.test(reason)) {
    return "Allergen details are incomplete, so we blocked this dish for your safety.";
  }

  return "This dish does not meet your saved dietary or allergy preferences.";
}

export function humanizeSafetyReasons(reasons: readonly string[]): string {
  return [...new Set(reasons.map(humanizeSafetyReason))].join(" ");
}
