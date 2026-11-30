import type { BuilderEntry, BuilderMeal, PlanMeal } from "@/lib/meal-builder";

export type NutrientTotal = { value: number; partial: boolean } | null;

export function formatNumber(value: number): string {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export function multiplyDivide(factors: number[], divisor: number): number {
  if (factors.some((factor) => factor === 0)) return 0;
  let result = 1;
  for (const factor of factors) {
    result *= factor;
    if (!Number.isFinite(result) || result === 0) break;
  }
  if (Number.isFinite(result) && result !== 0) {
    result /= divisor;
    if (Number.isFinite(result) && result !== 0) return result;
  }

  let mantissa = 1;
  let exponent = 0;
  for (const factor of factors) {
    const [significand, power] = factor.toExponential(16).split("e").map(Number);
    mantissa *= significand;
    exponent += power;
  }
  const [divisorSignificand, divisorPower] = divisor.toExponential(16).split("e").map(Number);
  return Number(`${mantissa / divisorSignificand}e${exponent - divisorPower}`);
}

export function entryValue(entry: BuilderEntry, nutrientId: number, scale = 1): number | null {
  if (entry.quantity === 0) return 0;
  const nutrient = entry.food.nutrients.find((item) => item.id === nutrientId);
  return nutrient ? multiplyDivide([nutrient.value, entry.quantity, entry.basisPerUnit, scale], 100) : null;
}

export function sumValues(amounts: (number | null)[]): NutrientTotal {
  const available = amounts.filter((value): value is number => value !== null);
  return available.length ? { value: available.reduce((sum, value) => sum + value, 0), partial: available.length < amounts.length } : null;
}

export function mealTotal(meal: BuilderMeal, nutrientId: number): NutrientTotal {
  return sumValues(meal.entries.map((entry) => entryValue(entry, nutrientId)));
}

export function scaledMealTotal(meal: BuilderMeal, quantity: number, nutrientId: number): NutrientTotal {
  return sumValues(meal.entries.map((entry) => entryValue(entry, nutrientId, quantity)));
}

export function planTotal(meals: PlanMeal[], nutrientId: number): NutrientTotal {
  const values = meals.map(({ meal, quantity }) => scaledMealTotal(meal, quantity, nutrientId));
  const available = values.filter((value): value is NonNullable<NutrientTotal> => value !== null);
  return available.length ? {
    value: available.reduce((sum, value) => sum + value.value, 0),
    partial: available.length < values.length || available.some((value) => value.partial),
  } : null;
}

export function displayTotal(total: NutrientTotal) {
  return total ? `${Number.isFinite(total.value) ? formatNumber(total.value) : "Too large to calculate"}${total.partial ? " (partial)" : ""}` : "—";
}
