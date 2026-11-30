import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PlanBuilder } from "@/app/components/plan-builder";
import { db } from "@/lib/db";
import { getMealEntryAmounts, getPlanMeals, mealInclude, toBuilderMeal } from "@/lib/builder-food";
import { AppNav } from "@/app/components/app-nav";
import { getNutrientPreferences } from "@/lib/nutrient-preferences";
import { copyName } from "@/lib/copy-name";

export default async function NewPlanPage({ searchParams }: { searchParams: Promise<{ copy?: string | string[] }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const { copy } = await searchParams;
  if (copy !== undefined && (typeof copy !== "string" || !copy || copy.length > 128)) notFound();
  const plan = copy === undefined ? null : await db.mealPlan.findFirst({
    where: { id: copy, userId: session.user.id },
  });
  if (copy !== undefined && !plan) notFound();
  const names = plan ? await db.mealPlan.findMany({ where: { userId: session.user.id }, select: { name: true } }) : [];
  const planMeals = plan ? await getPlanMeals(session.user.id, plan.id) : [];
  const columns = await getNutrientPreferences(session.user.id);
  const meals = await db.meal.findMany({ where: { userId: session.user.id }, include: mealInclude, orderBy: [{ name: "asc" }, { id: "asc" }] });
  const amounts = await getMealEntryAmounts(session.user.id);
  return (
    <main className="auth-page builder-page">
      <AppNav current="plans" documentNavigation />
      <a href="/plans" className="back-link builder-back-link">← Back to your plans</a>
      <PlanBuilder meals={meals.map((meal) => toBuilderMeal(meal, session.user.id, amounts))} columns={columns}
        plan={plan ? { id: plan.id, name: plan.name, meals: planMeals } : undefined}
        copyName={plan ? copyName(plan.name, names.map(({ name }) => name)) : undefined} />
    </main>
  );
}
