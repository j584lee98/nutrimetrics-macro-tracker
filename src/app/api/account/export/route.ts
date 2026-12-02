import { db } from "@/lib/db";
import { apiError, getUserId } from "@/lib/meal-plan-api";
import { foodInclude, mealInclude, toBuilderFood, toBuilderMeal } from "@/lib/builder-food";
import { parseSnapshot } from "@/lib/daily-log";

export async function GET(request: Request) {
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to export your data.", 401);

  const data = await db.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        name: true, email: true, emailVerified: true, image: true, createdAt: true, updatedAt: true,
        nutrientPreferences: true, foodTypePreferences: true, dailyGoals: true,
      },
    });
    const customFoods = await tx.food.findMany({
      where: { ownerId: userId }, include: foodInclude, orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const savedUsdaFoods = await tx.food.findMany({
      where: { ownerId: null, savedBy: { some: { userId } } },
      include: foodInclude, orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const meals = await tx.meal.findMany({
      where: { userId }, include: mealInclude, orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const amounts = await tx.$queryRaw<{ id: string; quantity: number; basisPerUnit: number }[]>`
      SELECT \`MealEntry\`.\`id\`, \`MealEntry\`.\`quantity\`, \`MealEntry\`.\`basisPerUnit\`
      FROM \`MealEntry\` JOIN \`Meal\` ON \`Meal\`.\`id\` = \`MealEntry\`.\`mealId\`
      WHERE \`Meal\`.\`userId\` = ${userId}
    `;
    const foodAmounts = await tx.$queryRaw<{ id: string; defaultAmount: number | null }[]>`
      SELECT \`Food\`.\`id\`, \`Food\`.\`defaultAmount\` FROM \`Food\`
      WHERE \`Food\`.\`ownerId\` = ${userId} OR (\`Food\`.\`ownerId\` IS NULL AND (
        EXISTS (SELECT 1 FROM \`UserUsdaFood\` WHERE \`UserUsdaFood\`.\`foodId\` = \`Food\`.\`id\` AND \`UserUsdaFood\`.\`userId\` = ${userId})
        OR EXISTS (SELECT 1 FROM \`MealEntry\` JOIN \`Meal\` ON \`Meal\`.\`id\` = \`MealEntry\`.\`mealId\`
          WHERE \`MealEntry\`.\`foodId\` = \`Food\`.\`id\` AND \`Meal\`.\`userId\` = ${userId})
      ))
    `;
    const nutrientAmounts = await tx.$queryRaw<{ foodId: string; nutrientId: number; per100Unit: number }[]>`
      SELECT \`FoodNutrient\`.\`foodId\`, \`FoodNutrient\`.\`nutrientId\`, \`FoodNutrient\`.\`per100g\` AS \`per100Unit\`
      FROM \`FoodNutrient\` JOIN \`Food\` ON \`Food\`.\`id\` = \`FoodNutrient\`.\`foodId\`
      WHERE \`Food\`.\`ownerId\` = ${userId} OR (\`Food\`.\`ownerId\` IS NULL AND (
        EXISTS (SELECT 1 FROM \`UserUsdaFood\` WHERE \`UserUsdaFood\`.\`foodId\` = \`Food\`.\`id\` AND \`UserUsdaFood\`.\`userId\` = ${userId})
        OR EXISTS (SELECT 1 FROM \`MealEntry\` JOIN \`Meal\` ON \`Meal\`.\`id\` = \`MealEntry\`.\`mealId\`
          WHERE \`MealEntry\`.\`foodId\` = \`Food\`.\`id\` AND \`Meal\`.\`userId\` = ${userId})
      ))
    `;
    const plans = await tx.mealPlan.findMany({
      where: { userId },
      select: { id: true, name: true, createdAt: true, updatedAt: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const planMeals = await tx.$queryRaw<{ mealPlanId: string; mealId: string; quantity: number }[]>`
      SELECT \`MealPlanMeal\`.\`mealPlanId\`, \`MealPlanMeal\`.\`mealId\`, \`MealPlanMeal\`.\`quantity\`
      FROM \`MealPlanMeal\` JOIN \`MealPlan\` ON \`MealPlan\`.\`id\` = \`MealPlanMeal\`.\`mealPlanId\`
      WHERE \`MealPlan\`.\`userId\` = ${userId}
      ORDER BY \`MealPlanMeal\`.\`position\`, \`MealPlanMeal\`.\`mealId\`
    `;
    const foodLog = await tx.foodLog.findMany({
      where: { userId }, select: { id: true, date: true, snapshot: true, createdAt: true },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const nutrientOverrides = await tx.$queryRaw<{ foodId: string; nutrientId: number; per100Unit: number; name: string; unit: string }[]>`
      SELECT \`FoodNutrientOverride\`.\`foodId\`, \`FoodNutrientOverride\`.\`nutrientId\`,
        \`FoodNutrientOverride\`.\`per100g\` AS \`per100Unit\`, \`Nutrient\`.\`name\`, \`Nutrient\`.\`unit\`
      FROM \`FoodNutrientOverride\` JOIN \`Nutrient\` ON \`Nutrient\`.\`id\` = \`FoodNutrientOverride\`.\`nutrientId\`
      WHERE \`FoodNutrientOverride\`.\`userId\` = ${userId}
      ORDER BY \`FoodNutrientOverride\`.\`foodId\`, \`FoodNutrientOverride\`.\`nutrientId\`
    `;
    const amountMap = new Map(amounts.map((entry) => [entry.id, entry]));
    const foodAmountMap = new Map(foodAmounts.map((food) => [food.id, food.defaultAmount]));
    const nutrientAmountMap = new Map(nutrientAmounts.map((nutrient) => [
      `${nutrient.foodId}:${nutrient.nutrientId}`, nutrient.per100Unit,
    ]));
    function preciseFood(food: ReturnType<typeof toBuilderFood>) {
      if (!foodAmountMap.has(food.id)) throw new Error("Missing stored food amount.");
      const defaultAmount = foodAmountMap.get(food.id);
      if (defaultAmount === undefined || (defaultAmount !== null && !Number.isFinite(defaultAmount))) {
        throw new Error("Invalid stored food amount.");
      }
      return {
        ...food,
        defaultAmount,
        nutrients: food.nutrients.map((nutrient) => {
          const value = nutrientAmountMap.get(`${food.id}:${nutrient.id}`);
          if (value === undefined || !Number.isFinite(value)) throw new Error("Invalid stored nutrient amount.");
          return { ...nutrient, value };
        }),
      };
    }

    return {
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      profile: {
        name: user.name, email: user.email, emailVerified: user.emailVerified, image: user.image,
        createdAt: user.createdAt, updatedAt: user.updatedAt,
      },
      preferences: {
        nutrients: user.nutrientPreferences === null ? null : JSON.parse(user.nutrientPreferences),
        foodTypes: user.foodTypePreferences === null ? null : JSON.parse(user.foodTypePreferences),
        dailyGoals: user.dailyGoals === null ? null : JSON.parse(user.dailyGoals),
      },
      customFoods: customFoods.map((food) => preciseFood(toBuilderFood(food))),
      savedUsdaFoods: savedUsdaFoods.map((food) => ({
        ...preciseFood(toBuilderFood(food)), dataType: food.usdaDataType, cachedAt: food.createdAt, lastFetchedAt: food.usdaFetchedAt,
      })),
      nutrientOverrides: nutrientOverrides.map(({ name, unit, ...override }) => {
        if (!Number.isFinite(override.per100Unit)) throw new Error("Invalid stored nutrient override.");
        return { ...override, nutrient: { name, unit } };
      }),
      meals: meals.map((meal) => {
        const result = toBuilderMeal(meal, userId, amountMap);
        return { ...result, entries: result.entries.map((entry) => ({ ...entry, food: preciseFood(entry.food) })) };
      }),
      plans: plans.map((plan) => ({
        ...plan,
        meals: planMeals.filter((entry) => entry.mealPlanId === plan.id)
          .map(({ mealId, quantity }) => {
            if (!Number.isFinite(quantity)) throw new Error("Invalid stored plan quantity.");
            return { mealId, quantity };
          }),
      })),
      foodLog: foodLog.map(({ snapshot, ...entry }) => ({ ...entry, snapshot: parseSnapshot(snapshot) })),
    };
  });

  return Response.json(data, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": 'attachment; filename="nutrimetrics-export.json"',
      "X-Content-Type-Options": "nosniff",
    },
  });
}
