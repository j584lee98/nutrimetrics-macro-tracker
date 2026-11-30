import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { MealBuilder } from "@/app/components/meal-builder";
import { auth } from "@/lib/auth";
import { AppNav } from "@/app/components/app-nav";
import { getNutrientPreferences } from "@/lib/nutrient-preferences";
import { getFoodTypePreferences } from "@/lib/food-type-preferences";
import { db } from "@/lib/db";
import { getMealEntryAmounts, mealInclude, toBuilderMeal } from "@/lib/builder-food";
import { copyName } from "@/lib/copy-name";

export default async function NewMealPage({ searchParams }: { searchParams: Promise<{ copy?: string | string[] }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const { copy } = await searchParams;
  if (copy !== undefined && (typeof copy !== "string" || !copy || copy.length > 128)) notFound();
  const meal = copy === undefined ? null : await db.meal.findFirst({
    where: { id: copy, userId: session.user.id },
    include: mealInclude,
  });
  if (copy !== undefined && !meal) notFound();
  const [amounts, names] = meal ? await Promise.all([
    getMealEntryAmounts(session.user.id, [meal.id]),
    db.meal.findMany({ where: { userId: session.user.id }, select: { name: true } }),
  ]) : [null, []];
  const columns = await getNutrientPreferences(session.user.id);
  const foodTypes = await getFoodTypePreferences(session.user.id);
  return (
    <main className="auth-page builder-page">
      <AppNav current="meals" documentNavigation />
      <a href="/meals" className="back-link builder-back-link">← Back to your meals</a>
      <MealBuilder columns={columns} initialFoodTypes={foodTypes}
        meal={meal && amounts ? toBuilderMeal(meal, session.user.id, amounts) : undefined}
        copyName={meal ? copyName(meal.name, names.map(({ name }) => name)) : undefined} />
    </main>
  );
}
