import { defaultNutrients, isBuilderFood, type BuilderMeal } from "@/lib/meal-builder";

export type DailyGoals = Record<number, number | null>;
export const LOG_SNAPSHOT_VERSION = 1;
type OriginalSnapshot = { kind: "meal" | "food"; meal: BuilderMeal; servings: number };
export type LogSnapshot = OriginalSnapshot & { schemaVersion: typeof LOG_SNAPSHOT_VERSION };
export type LogItem = { id: string; snapshot: LogSnapshot };

export function validLogDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function previousLogDate(value: string): string | null {
  if (!validLogDate(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  const previous = date.toISOString().slice(0, 10);
  return validLogDate(previous) ? previous : null;
}

export function parseGoals(value: unknown): DailyGoals | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = Object.fromEntries(Object.entries(value));
  if (Object.keys(record).some((key) => !defaultNutrients.some(({ id }) => String(id) === key))) return null;
  const goals: DailyGoals = {};
  for (const { id } of defaultNutrients) {
    const goal: unknown = record[id];
    if (goal !== null && (typeof goal !== "number" || !Number.isFinite(goal) || goal <= 0 || goal > 100000000)) return null;
    goals[id] = goal;
  }
  return goals;
}

function isOriginalSnapshot(value: unknown): value is OriginalSnapshot {
  if (typeof value !== "object" || value === null || !("kind" in value) ||
      (value.kind !== "meal" && value.kind !== "food") || !("servings" in value) ||
      typeof value.servings !== "number" || !Number.isFinite(value.servings) || value.servings <= 0 ||
      !("meal" in value) || typeof value.meal !== "object" || value.meal === null ||
      !("id" in value.meal) || typeof value.meal.id !== "string" ||
      !("name" in value.meal) || typeof value.meal.name !== "string" ||
      !("entries" in value.meal) || !Array.isArray(value.meal.entries) || value.meal.entries.length === 0 ||
      (value.kind === "food" && value.meal.entries.length !== 1)) return false;
  return value.meal.entries.every((entry: unknown) =>
    typeof entry === "object" && entry !== null && "key" in entry && typeof entry.key === "string" &&
    "food" in entry && isBuilderFood(entry.food) &&
    "quantity" in entry && typeof entry.quantity === "number" && Number.isFinite(entry.quantity) && entry.quantity >= 0 &&
    "basisPerUnit" in entry && typeof entry.basisPerUnit === "number" && Number.isFinite(entry.basisPerUnit) && entry.basisPerUnit > 0 &&
    "unitLabel" in entry && typeof entry.unitLabel === "string" &&
    "basis" in entry && (entry.basis === "g" || entry.basis === "ml" || entry.basis === "unit"));
}

export function isLogSnapshot(value: unknown): value is LogSnapshot {
  return isOriginalSnapshot(value) && "schemaVersion" in value && value.schemaVersion === LOG_SNAPSHOT_VERSION;
}

export function parseSnapshot(text: string): LogSnapshot {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid stored food log snapshot.");
  }
  if ("schemaVersion" in value && value.schemaVersion !== LOG_SNAPSHOT_VERSION) {
    throw new Error("Unsupported food log snapshot schema version.");
  }
  if (!isOriginalSnapshot(value)) throw new Error("Invalid stored food log snapshot.");
  return { ...value, schemaVersion: LOG_SNAPSHOT_VERSION };
}
