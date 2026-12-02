import { db } from "@/lib/db";
import { apiError, checkMutationOrigin, getUserId, isRecord, readJson, validName } from "@/lib/meal-plan-api";
import { foodInclude, mealInclude, toBuilderFood, toBuilderMeal } from "@/lib/builder-food";
import { LOG_SNAPSHOT_VERSION, parseGoals, parseSnapshot, validLogDate, type LogSnapshot } from "@/lib/daily-log";
import { defaultNutrients } from "@/lib/meal-builder";

export async function GET(request: Request) {
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to view your food log.", 401);
  const date = new URL(request.url).searchParams.get("date");
  if (!validLogDate(date)) return apiError("Enter a valid date.", 400);
  const [user, entries, recentFoods] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { dailyGoals: true } }),
    db.foodLog.findMany({ where: { userId, date }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    db.$queryRaw<{ id: string; snapshot: string }[]>`
      SELECT \`id\`, \`snapshot\` FROM (
        SELECT \`id\`, \`snapshot\`, \`createdAt\`,
          ROW_NUMBER() OVER (
            PARTITION BY JSON_UNQUOTE(JSON_EXTRACT(\`snapshot\`, '$.meal.entries[0].food.id'))
            ORDER BY \`createdAt\` DESC, \`id\` DESC
          ) AS \`rank\`
        FROM \`FoodLog\`
        WHERE \`userId\` = ${userId} AND JSON_UNQUOTE(JSON_EXTRACT(\`snapshot\`, '$.kind')) = 'food'
      ) AS recent
      WHERE \`rank\` = 1 ORDER BY \`createdAt\` DESC, \`id\` DESC LIMIT 10
    `,
  ]);
  const goals = user.dailyGoals === null
    ? Object.fromEntries(defaultNutrients.map(({ id }) => [id, null]))
    : parseGoals(JSON.parse(user.dailyGoals));
  if (!goals) throw new Error("Invalid stored daily goals.");
  return Response.json({
    goals,
    items: entries.map(({ id, snapshot }) => ({ id, snapshot: parseSnapshot(snapshot) })),
    recentFoods: recentFoods.map(({ id, snapshot }) => ({ id, snapshot: parseSnapshot(snapshot) })),
  },
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to log food.", 401);
  const body = await readJson(request);
  if (!isRecord(body) || !validLogDate(body.date) ||
      (body.kind !== "meal" && body.kind !== "food") || typeof body.id !== "string" ||
      !body.id || body.id.length > 128) return apiError("Enter a valid date and food or meal.", 400);
  const date = body.date;
  const id = body.id;
  const result = await db.$transaction(async (tx) => {
    let snapshot: LogSnapshot;
    if (body.kind === "meal") {
      if (typeof body.servings !== "number" || !Number.isFinite(body.servings) ||
          body.servings < 0.000001 || body.servings > 100000000) return "invalid";
      const meal = await tx.meal.findFirst({ where: { id, userId }, include: mealInclude });
      if (!meal) return "not-found";
      if (!meal.entries.length) return "empty";
      const amounts = await tx.$queryRaw<{ id: string; quantity: number; basisPerUnit: number }[]>`
        SELECT \`id\`, \`quantity\`, \`basisPerUnit\` FROM \`MealEntry\` WHERE \`mealId\` = ${id}
      `;
      snapshot = { schemaVersion: LOG_SNAPSHOT_VERSION, kind: "meal", meal: toBuilderMeal(meal, userId, new Map(amounts.map((entry) => [entry.id, entry]))), servings: body.servings };
    } else {
      if (typeof body.quantity !== "number" || !Number.isFinite(body.quantity) || body.quantity < 0 ||
          typeof body.basisPerUnit !== "number" || !Number.isFinite(body.basisPerUnit) || body.basisPerUnit <= 0 ||
          !validName(body.unitLabel) || (body.basis !== "g" && body.basis !== "ml" && body.basis !== "unit")) return "invalid";
      const food = await tx.food.findFirst({ where: { id, OR: [{ ownerId: userId }, { ownerId: null }] }, include: foodInclude });
      if (!food) return "not-found";
      if (food.nutrientBasis !== body.basis && !(food.nutrientBasis === "unknown" && body.basis !== "unit")) return "invalid";
      snapshot = { schemaVersion: LOG_SNAPSHOT_VERSION, kind: "food", servings: 1, meal: { id: food.id, name: food.name, entries: [{
        key: food.id, food: toBuilderFood(food), quantity: body.quantity, unitLabel: body.unitLabel.trim(),
        basisPerUnit: body.basisPerUnit, basis: body.basis,
      }] } };
    }
    return tx.foodLog.create({ data: { userId, date, snapshot: JSON.stringify(snapshot) }, select: { id: true } });
  });
  if (result === "invalid") return apiError("Enter a valid amount, unit, and serving size.", 400);
  if (result === "not-found") return apiError("Food or meal not found.", 404);
  if (result === "empty") return apiError("Add foods to the meal before logging it.", 400);
  return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
}
