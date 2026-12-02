import "server-only";

import { Prisma } from "@prisma/client";
import type { BuilderFood, BuilderMeal } from "@/lib/meal-builder";
import { db } from "@/lib/db";

export const foodInclude = {
  nutrients: { include: { nutrient: true } },
} satisfies Prisma.FoodInclude;

type FoodWithNutrients = Prisma.FoodGetPayload<{ include: typeof foodInclude }>;

export function toBuilderFood(food: FoodWithNutrients): BuilderFood {
  if (food.nutrientBasis !== "g" && food.nutrientBasis !== "ml" && food.nutrientBasis !== "unit" && food.nutrientBasis !== "unknown") throw new Error("Invalid stored nutrient basis.");
  const parsed: unknown = JSON.parse(food.portionsJson);
  if (!Array.isArray(parsed)) throw new Error("Invalid stored food portions.");
  const portions: BuilderFood["portions"] = parsed.map((portion: unknown): BuilderFood["portions"][number] => {
    if (
      typeof portion !== "object" || portion === null ||
      !("label" in portion) || typeof portion.label !== "string" ||
      !("basis" in portion) || (portion.basis !== "g" && portion.basis !== "ml") ||
      !("amount" in portion) || typeof portion.amount !== "number" ||
      !Number.isFinite(portion.amount) || portion.amount <= 0
    ) throw new Error("Invalid stored food portion.");
    return { label: portion.label, basis: portion.basis, amount: portion.amount };
  });
  return {
    id: food.id,
    fdcId: food.fdcId,
    name: food.name,
    basis: food.nutrientBasis,
    defaultAmount: food.defaultAmount,
    defaultUnit: food.defaultUnit,
    portions,
    nutrients: food.nutrients.map(({ nutrient, per100Unit, derivation }) => ({
      id: nutrient.id,
      name: nutrient.name,
      unit: nutrient.unit,
      value: per100Unit,
      derivation,
    })),
  };
}

export const mealInclude = {
  entries: { include: { food: { include: foodInclude } }, orderBy: [{ position: "asc" }, { id: "asc" }] },
} satisfies Prisma.MealInclude;

type MealWithFoods = Prisma.MealGetPayload<{ include: typeof mealInclude }>;

export async function getMealEntryAmounts(userId: string, mealIds?: string[]) {
  // Raw reads preserve stored double precision.
  const ids = mealIds === undefined ? undefined : [...new Set(mealIds)];
  const batches = ids === undefined ? [undefined] : Array.from(
    { length: Math.ceil(ids.length / 400) },
    (_, index) => ids.slice(index * 400, (index + 1) * 400),
  );
  const entries = (await Promise.all(batches.map((batch) => db.$queryRaw<{ id: string; quantity: number; basisPerUnit: number }[]>(Prisma.sql`
    SELECT \`MealEntry\`.\`id\`, \`MealEntry\`.\`quantity\`, \`MealEntry\`.\`basisPerUnit\`
    FROM \`MealEntry\` JOIN \`Meal\` ON \`Meal\`.\`id\` = \`MealEntry\`.\`mealId\`
    WHERE \`Meal\`.\`userId\` = ${userId} ${batch ? Prisma.sql`AND \`MealEntry\`.\`mealId\` IN (${Prisma.join(batch)})` : Prisma.empty}
  `)))).flat();
  return new Map(entries.map((entry) => [entry.id, entry]));
}

export async function getPlanMeals(userId: string, planId: string) {
  // Raw reads preserve double precision for plan servings.
  return db.$queryRaw<{ mealId: string; quantity: number }[]>`
    SELECT \`MealPlanMeal\`.\`mealId\`, \`MealPlanMeal\`.\`quantity\`
    FROM \`MealPlanMeal\` JOIN \`MealPlan\` ON \`MealPlan\`.\`id\` = \`MealPlanMeal\`.\`mealPlanId\`
    WHERE \`MealPlan\`.\`userId\` = ${userId} AND \`MealPlan\`.\`id\` = ${planId}
    ORDER BY \`MealPlanMeal\`.\`position\`, \`MealPlanMeal\`.\`mealId\`
  `;
}

export function toBuilderMeal(meal: MealWithFoods, userId: string, amounts: Awaited<ReturnType<typeof getMealEntryAmounts>>): BuilderMeal {
  return {
    id: meal.id,
    name: meal.name,
    entries: meal.entries.map((entry) => {
      if (entry.food.ownerId && entry.food.ownerId !== userId) throw new Error("Meal contains an inaccessible food.");
      if (entry.basis !== "g" && entry.basis !== "ml" && entry.basis !== "unit") throw new Error("Meal contains an invalid nutrient basis.");
      const amount = amounts.get(entry.id);
      if (!amount || !Number.isFinite(amount.quantity) || amount.quantity < 0 ||
          !Number.isFinite(amount.basisPerUnit) || amount.basisPerUnit <= 0) throw new Error("Meal contains an invalid stored amount.");
      return {
        key: entry.id, food: toBuilderFood(entry.food), quantity: amount.quantity,
        unitLabel: entry.unitLabel, basisPerUnit: amount.basisPerUnit, basis: entry.basis,
      };
    }),
  };
}
