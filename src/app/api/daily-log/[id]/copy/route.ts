import { db } from "@/lib/db";
import { apiError, checkMutationOrigin, getUserId, isRecord, readJson } from "@/lib/meal-plan-api";
import { parseSnapshot, validLogDate } from "@/lib/daily-log";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to copy food log entries.", 401);
  const body = await readJson(request);
  if (!isRecord(body) || !validLogDate(body.date)) return apiError("Enter a valid date.", 400);
  const date = body.date;
  const { id } = await params;
  const result = await db.$transaction(async (tx) => {
    const item = await tx.foodLog.findFirst({ where: { id, userId }, select: { snapshot: true } });
    if (!item) return null;
    parseSnapshot(item.snapshot);
    return tx.foodLog.create({ data: { userId, date, snapshot: item.snapshot }, select: { id: true } });
  });
  if (!result) return apiError("Food log entry not found.", 404);
  return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
}
