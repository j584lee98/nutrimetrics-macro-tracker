import type { BuilderEntry, BuilderMeal, PlanMeal } from "@/lib/meal-builder";

export type NutrientTotal = { value: number; partial: boolean } | null;

export function formatNumber(value: number): string {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export function entryValue(entry: BuilderEntry, nutrientId: number): number | null {
  if (entry.quantity === 0) return 0;
  const nutrient = entry.food.nutrients.find((item) => item.id === nutrientId);
  return nutrient ? nutrient.value * entry.quantity * entry.basisPerUnit / 100 : null;
}

export function mealTotal(meal: BuilderMeal, nutrientId: number): NutrientTotal {
  const amounts = meal.entries.map((entry) => entryValue(entry, nutrientId));
  const available = amounts.filter((value): value is number => value !== null);
  return available.length ? { value: available.reduce((sum, value) => sum + value, 0), partial: available.length < amounts.length } : null;
}

export function scaledMealTotal(meal: BuilderMeal, quantity: number, nutrientId: number): NutrientTotal {
  const total = mealTotal(meal, nutrientId);
  return total ? { value: total.value * quantity, partial: total.partial } : null;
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
  return total ? `${formatNumber(total.value)}${total.partial ? " (partial)" : ""}` : "—";
}
