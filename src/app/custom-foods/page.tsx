import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppNav } from "@/app/components/app-nav";
import { DeleteItemButton } from "@/app/components/delete-item-button";
import { LibraryPagination, LibrarySearch } from "@/app/components/library-navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { foodInclude, toBuilderFood } from "@/lib/builder-food";
import { getNutrientPreferences } from "@/lib/nutrient-preferences";
import { formatNumber } from "@/lib/nutrition-totals";
import { LIBRARY_PAGE_SIZE, libraryNameFilter, libraryUrl, parseLibraryParams, type LibraryParams } from "@/lib/library-navigation";

export default async function CustomFoodsPage({ searchParams }: { searchParams: Promise<LibraryParams> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const { query, page, error } = parseLibraryParams(await searchParams);
  const where = { ownerId: session.user.id, AND: libraryNameFilter(query) };
  const [columns, total] = await Promise.all([
    getNutrientPreferences(session.user.id),
    error ? 0 : db.food.count({ where }),
  ]);
  if (!error && page > Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE))) {
    redirect(libraryUrl("/custom-foods", query, Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE))));
  }
  const foods = error ? [] : await db.food.findMany({
    where,
    include: foodInclude,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (page - 1) * LIBRARY_PAGE_SIZE,
    take: LIBRARY_PAGE_SIZE,
  });
  return (
    <main className="auth-page">
      <AppNav current="custom-foods" />
      <div className="lookup-heading"><h1>Custom foods</h1></div>
      <section className="search-panel" aria-label="Custom foods">
        <p className="search-intro">Create your own food or start with an existing food. Modified foods are saved as separate copies, so existing meals stay unchanged.</p>
        {/* Builder entry must be a document navigation for its leave-page warning. */}
        <a href="/custom-foods/new" className="button button-small">Create custom food</a>
        <LibrarySearch path="/custom-foods" label="custom foods" query={query} error={error} />
        {!error && foods.length === 0 && <p className="planner-empty">{query ? "No custom foods match your search." : "You don't have any custom foods yet."}</p>}
        {!error && <LibraryPagination path="/custom-foods" label="custom foods" query={query} page={page} total={total} />}
        {foods.map((food) => {
          const item = toBuilderFood(food);
          return (
          <article className="plan-card" key={food.id}>
            <div className="plan-heading"><h2>{food.name}</h2><DeleteItemButton id={food.id} name={food.name} kind="food" /></div>
            <p className="nutrient-note">Default: {food.defaultAmount === null ? "—" : formatNumber(food.defaultAmount)} {food.defaultUnit}</p>
            {columns.length > 0 ? <div className="table-scroll nutrient-table">
              <table>
                <thead><tr>{columns.map((column) => <th scope="col" key={column.id}>{column.name} ({column.unit})</th>)}</tr></thead>
                <tbody><tr>{columns.map((column) => {
                  const nutrient = item.nutrients.find((entry) => entry.id === column.id);
                  return <td key={column.id}>{nutrient && item.defaultAmount !== null ? formatNumber(nutrient.value * item.defaultAmount / 100) : "—"}</td>;
                })}</tr></tbody>
              </table>
            </div> : <p className="nutrient-note">No nutrients selected in Options.</p>}
            <a className="button button-secondary button-small" href={`/custom-foods/${encodeURIComponent(food.id)}/copy`}>Create modified copy<span className="visually-hidden"> of {food.name}</span></a>
          </article>
          );
        })}
      </section>
    </main>
  );
}
