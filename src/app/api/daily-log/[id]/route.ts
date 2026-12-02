import { db } from "@/lib/db";
import { apiError, checkMutationOrigin, getUserId, isRecord, readJson } from "@/lib/meal-plan-api";
import { parseSnapshot } from "@/lib/daily-log";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to change your food log.", 401);
  const body = await readJson(request);
  if (!isRecord(body) || typeof body.value !== "number" || !Number.isFinite(body.value) || body.value < 0) {
    return apiError("Enter a valid non-negative amount or serving size.", 400);
  }
  const value = body.value;
  const { id } = await params;
  const result = await db.$transaction(async (tx) => {
    const item = await tx.foodLog.findFirst({ where: { id, userId }, select: { snapshot: true } });
    if (!item) return "not-found";
    const snapshot = parseSnapshot(item.snapshot);
    if (snapshot.kind === "meal") {
      if (value < 0.000001 || value > 100000000) return "invalid";
      snapshot.servings = value;
    } else {
      snapshot.meal.entries[0].quantity = value;
    }
    await tx.foodLog.update({ where: { id }, data: { snapshot: JSON.stringify(snapshot) } });
    return "updated";
  });
  if (result === "not-found") return apiError("Food log entry not found.", 404);
  if (result === "invalid") return apiError("Enter servings between 0.000001 and 100000000.", 400);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to change your food log.", 401);
  const { id } = await params;
  const result = await db.foodLog.deleteMany({ where: { id, userId } });
  if (!result.count) return apiError("Food log entry not found.", 404);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
