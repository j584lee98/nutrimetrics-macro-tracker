import { db } from "@/lib/db";
import { apiError, getUserId } from "@/lib/meal-plan-api";
import { foodInclude, toBuilderFood } from "@/lib/builder-food";
import { getFoodTypePreferences } from "@/lib/food-type-preferences";

const PAGE_SIZE = 20;

export async function GET(request: Request) {
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to search saved USDA foods.", 401);
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.trim() ?? "";
  const pageText = params.get("page") ?? "1";
  if (!query || query.length > 100) return apiError("Enter a search term of 1 to 100 characters.", 400);
  if (!/^[1-9]\d{0,3}$/.test(pageText)) return apiError("Invalid page number.", 400);
  const dataTypes = await getFoodTypePreferences(userId);
  if (dataTypes.length === 0) {
    return Response.json({ foods: [], hasMore: false }, { headers: { "Cache-Control": "no-store" } });
  }

  const foods = await db.food.findMany({
    where: {
      ownerId: null,
      fdcId: { not: null },
      savedBy: { some: { userId } },
      AND: query.split(/\s+/).map((word) => ({ name: { contains: word } })),
      OR: [{ usdaDataType: { in: dataTypes } }, { usdaDataType: null }],
    },
    include: foodInclude,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (Number(pageText) - 1) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
  });
  return Response.json({
    foods: foods.slice(0, PAGE_SIZE).map((food) => ({
      food: toBuilderFood(food), dataType: food.usdaDataType, cachedAt: food.createdAt.toISOString(),
      lastFetchedAt: food.usdaFetchedAt?.toISOString() ?? null,
    })),
    hasMore: foods.length > PAGE_SIZE,
  }, { headers: { "Cache-Control": "no-store" } });
}
