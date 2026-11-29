import "server-only";

import type { Prisma } from "@prisma/client";
import { isRecord, validName } from "@/lib/meal-plan-api";

export function parsePlanInput(body: unknown): { name: string; meals: { mealId: string; quantity: number }[] } | string {
  if (!isRecord(body) || !validName(body.name)) return "Enter a plan name of 1 to 100 characters.";
  const meals: unknown = body.meals === undefined && Array.isArray(body.mealIds)
    ? body.mealIds.map((mealId: unknown) => ({ mealId, quantity: 1 })) : body.meals;
  if (!Array.isArray(meals) || meals.length < 1 || meals.length > 100 ||
      !meals.every((item: unknown): item is { mealId: string; quantity: unknown } =>
        isRecord(item) && typeof item.mealId === "string" && item.mealId.length > 0 &&
        item.mealId.length <= 128 && "quantity" in item) ||
      new Set(meals.map((item) => item.mealId)).size !== meals.length) {
    return "Choose between 1 and 100 different meals.";
  }
  if (!meals.every((item): item is { mealId: string; quantity: number } =>
      typeof item.quantity === "number" && Number.isFinite(item.quantity) &&
      item.quantity >= 0.000001 && item.quantity <= 100000000)) {
    return "Enter servings between 0.000001 and 100000000 for each meal.";
  }
  return { name: body.name.trim(), meals };
}

export async function mealsAreAccessible(tx: Prisma.TransactionClient, userId: string, ids: string[]) {
  return await tx.meal.count({ where: { userId, id: { in: ids } } }) === ids.length;
}
