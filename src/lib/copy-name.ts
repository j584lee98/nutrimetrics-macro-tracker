import "server-only";

import { mealNameKey } from "@/lib/meal-plan-api";

export function copyName(name: string, existingNames: string[]) {
  const keys = new Set(existingNames.map(mealNameKey));
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? " (copy)" : ` (copy ${number})`;
    const prefix = name.slice(0, 100 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
    const candidate = `${prefix}${suffix}`;
    if (!keys.has(mealNameKey(candidate))) return candidate;
  }
}
