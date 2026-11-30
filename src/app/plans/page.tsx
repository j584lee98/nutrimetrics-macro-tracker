import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppNav } from "@/app/components/app-nav";
import { DeleteItemButton } from "@/app/components/delete-item-button";
import { LibraryPagination, LibrarySearch } from "@/app/components/library-navigation";
import { MacroSummary } from "@/app/components/macro-summary";
import { MacroDistribution } from "@/app/components/macro-distribution";
import { NutrientBreakdown } from "@/app/components/nutrient-breakdown";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getMealEntryAmounts, mealInclude, toBuilderMeal } from "@/lib/builder-food";
import { getNutrientPreferences } from "@/lib/nutrient-preferences";
import { LIBRARY_PAGE_SIZE, libraryNameFilter, libraryUrl, parseLibraryParams, type LibraryParams } from "@/lib/library-navigation";

export default async function PlansPage({ searchParams }: { searchParams: Promise<LibraryParams> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const { query, page, error } = parseLibraryParams(await searchParams);
  const where = { userId: session.user.id, AND: libraryNameFilter(query) };
  const [columns, total] = await Promise.all([
    getNutrientPreferences(session.user.id),
    error ? 0 : db.mealPlan.count({ where }),
  ]);
  if (!error && page > Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE))) {
    redirect(libraryUrl("/plans", query, Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE))));
  }
  const plans = error ? [] : await db.mealPlan.findMany({
    where,
    include: { meals: { include: { meal: { include: mealInclude } }, orderBy: [{ position: "asc" }, { mealId: "asc" }] } },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * LIBRARY_PAGE_SIZE,
    take: LIBRARY_PAGE_SIZE,
  });
  const amounts = await getMealEntryAmounts(session.user.id, plans.flatMap((plan) => plan.meals.map(({ mealId }) => mealId)));
  return (
    <main className="auth-page">
      <AppNav current="plans" />
      <div className="lookup-heading"><h1>Plans</h1></div>
      <section className="search-panel" aria-label="Meal plans">
        <p className="search-intro">Create plans from your reusable meals.</p>
        {/* Builder entry must be a document navigation for its leave-page warning. */}
        <a href="/plans/new" className="button button-small">Create plan</a>
        <p className="nutrient-note">Values are estimates. A dash means unavailable; partial totals exclude missing values.</p>
        <LibrarySearch path="/plans" label="plans" query={query} error={error} />
        {!error && plans.length === 0 && <p className="planner-empty">{query ? "No plans match your search." : "You don't have any plans yet."}</p>}
        {!error && <LibraryPagination path="/plans" label="plans" query={query} page={page} total={total} />}
        {plans.map((plan) => {
          const meals = plan.meals.map(({ meal, quantity }) => ({ meal: toBuilderMeal(meal, session.user.id, amounts), quantity }));
          return (
          <article className="plan-card" key={plan.id}>
            <div className="plan-heading">
              <h2>{plan.name}</h2>
              <DeleteItemButton id={plan.id} name={plan.name} kind="plan" />
            </div>
            <MacroSummary meals={meals} />
            <MacroDistribution meals={meals} />
            <NutrientBreakdown kind="plan" name={plan.name} meals={meals} columns={columns} />
            <div className="library-card-actions">
              <a className="button button-secondary button-small" href={`/plans/${encodeURIComponent(plan.id)}/edit`}>Edit plan<span className="visually-hidden"> {plan.name}</span></a>
              <a className="button button-secondary button-small" href={`/plans/new?copy=${encodeURIComponent(plan.id)}`}>Duplicate plan<span className="visually-hidden"> {plan.name}</span></a>
            </div>
          </article>
          );
        })}
      </section>
    </main>
  );
}
