import { db } from "@/lib/db";
import { apiError, checkMutationOrigin, getUserId, readJson } from "@/lib/meal-plan-api";
import { parseGoals } from "@/lib/daily-log";

export async function PUT(request: Request) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to set daily goals.", 401);
  const goals = parseGoals(await readJson(request));
  if (!goals) return apiError("Enter a positive goal up to 100000000, or leave it blank.", 400);
  await db.user.update({ where: { id: userId }, data: { dailyGoals: JSON.stringify(goals) } });
  return Response.json(goals, { headers: { "Cache-Control": "no-store" } });
}
