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

export default async function MealsPage({ searchParams }: { searchParams: Promise<LibraryParams> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const { query, page, error } = parseLibraryParams(await searchParams);
  const where = { userId: session.user.id, AND: libraryNameFilter(query) };
  const [columns, total] = await Promise.all([
    getNutrientPreferences(session.user.id),
    error ? 0 : db.meal.count({ where }),
  ]);
  if (!error && page > Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE))) {
    redirect(libraryUrl("/meals", query, Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE))));
  }
  const meals = error ? [] : await db.meal.findMany({
    where,
    include: { ...mealInclude, _count: { select: { plans: true } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (page - 1) * LIBRARY_PAGE_SIZE,
    take: LIBRARY_PAGE_SIZE,
  });
  const amounts = await getMealEntryAmounts(session.user.id, meals.map((meal) => meal.id));
  return (
    <main className="auth-page">
      <AppNav current="meals" />
      <div className="lookup-heading"><h1>Meals</h1></div>
      <section className="search-panel" aria-label="Meals">
        <p className="search-intro">Meals can be used in multiple plans. Editing a meal updates every plan that includes it.</p>
        {/* Builder entry must be a document navigation for its leave-page warning. */}
        <a href="/meals/new" className="button button-small">Create meal</a>
        <p className="nutrient-note">Values are estimates. A dash means unavailable; partial totals exclude missing values.</p>
        <LibrarySearch path="/meals" label="meals" query={query} error={error} />
        {!error && meals.length === 0 && <p className="planner-empty">{query ? "No meals match your search." : "You don't have any meals yet."}</p>}
        {!error && <LibraryPagination path="/meals" label="meals" query={query} page={page} total={total} />}
        {meals.map((meal) => {
          const builderMeal = toBuilderMeal(meal, session.user.id, amounts);
          return (
          <article className="plan-card" key={meal.id}>
            <div className="plan-heading">
              <h2>{meal.name}</h2>
              <DeleteItemButton id={meal.id} name={meal.name} kind="meal" planCount={meal._count.plans} />
            </div>
            {meal._count.plans > 0 && <p className="meal-usage">Used in {meal._count.plans} {meal._count.plans === 1 ? "plan" : "plans"}</p>}
            <MacroSummary meals={[{ meal: builderMeal, quantity: 1 }]} />
            <MacroDistribution meals={[{ meal: builderMeal, quantity: 1 }]} />
            <NutrientBreakdown kind="meal" meal={builderMeal} columns={columns} />
            <div className="library-card-actions">
              <a className="button button-secondary button-small" href={`/meals/${encodeURIComponent(meal.id)}/edit`}>Edit meal<span className="visually-hidden"> {meal.name}</span></a>
              <a className="button button-secondary button-small" href={`/meals/new?copy=${encodeURIComponent(meal.id)}`}>Duplicate meal<span className="visually-hidden"> {meal.name}</span></a>
            </div>
          </article>
          );
        })}
      </section>
    </main>
  );
}
