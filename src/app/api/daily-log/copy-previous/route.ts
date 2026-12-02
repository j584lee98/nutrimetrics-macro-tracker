import { db } from "@/lib/db";
import { apiError, checkMutationOrigin, getUserId, isRecord, readJson } from "@/lib/meal-plan-api";
import { parseSnapshot, previousLogDate, validLogDate } from "@/lib/daily-log";

export async function POST(request: Request) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const userId = await getUserId(request);
  if (!userId) return apiError("Sign in to copy food log entries.", 401);
  const body = await readJson(request);
  if (!isRecord(body) || !validLogDate(body.date)) return apiError("Enter a valid date.", 400);
  const date = body.date;
  const previous = previousLogDate(date);
  if (!previous) return apiError("There is no previous date to copy.", 400);
  const count = await db.$transaction(async (tx) => {
    const items = await tx.foodLog.findMany({
      where: { userId, date: previous },
      select: { snapshot: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const item of items) parseSnapshot(item.snapshot);
    if (!items.length) return 0;
    const result = await tx.foodLog.createMany({
      data: items.map(({ snapshot }) => ({ userId, date, snapshot })),
    });
    return result.count;
  });
  return Response.json({ count }, { headers: { "Cache-Control": "no-store" } });
}
