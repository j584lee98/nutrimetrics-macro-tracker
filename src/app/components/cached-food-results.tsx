"use client";

import { useEffect, useState } from "react";
import { requestJson } from "@/lib/client-request";
import { isBuilderFood, type BuilderFood, type NutrientColumn } from "@/lib/meal-builder";
import { formatNumber } from "@/lib/nutrition-totals";

type CachedFood = { food: BuilderFood; dataType: string | null; cachedAt: string; lastFetchedAt: string | null };

function isCachedFood(value: unknown): value is CachedFood {
  return typeof value === "object" && value !== null &&
    "food" in value && isBuilderFood(value.food) && value.food.fdcId !== null &&
    "dataType" in value && (typeof value.dataType === "string" || value.dataType === null) &&
    "cachedAt" in value && typeof value.cachedAt === "string" && !Number.isNaN(Date.parse(value.cachedAt)) &&
    "lastFetchedAt" in value && (value.lastFetchedAt === null ||
      (typeof value.lastFetchedAt === "string" && !Number.isNaN(Date.parse(value.lastFetchedAt))));
}

export function CachedFoodResults({ query, columns, onAdd, disabled = false }: {
  query: string;
  columns?: NutrientColumn[];
  onAdd?: (food: BuilderFood) => void;
  disabled?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [foods, setFoods] = useState<CachedFood[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setFoods([]);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, page: String(page) });
        const data = await requestJson(`/api/foods/cached?${params}`, { signal: controller.signal });
        if (typeof data !== "object" || data === null || !("foods" in data) ||
            !Array.isArray(data.foods) || !data.foods.every(isCachedFood) ||
            !("hasMore" in data) || typeof data.hasMore !== "boolean") {
          throw new Error("Invalid saved USDA food response.");
        }
        if (!controller.signal.aborted) {
          setFoods(data.foods);
          setHasMore(data.hasMore);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        console.error("Could not search saved USDA foods", cause);
        setError(cause instanceof Error ? cause.message : "Could not search saved USDA foods.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, page, version]);

  async function refresh(food: BuilderFood) {
    setRefreshing(food.id);
    setError("");
    setMessage("");
    try {
      const result = await requestJson("/api/foods/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fdcId: food.fdcId, refresh: true }),
      });
      if (!isBuilderFood(result) || result.id !== food.id || result.fdcId !== food.fdcId) {
        throw new Error("Invalid refreshed food response.");
      }
      setMessage(`${result.name} was refreshed from USDA.`);
      setVersion((current) => current + 1);
    } catch (cause) {
      console.error("Could not refresh USDA food", cause);
      setError(cause instanceof Error ? cause.message : "Could not refresh USDA food.");
    } finally {
      setRefreshing(null);
    }
  }

  return <section className="cached-food-results" aria-label="Saved USDA foods" aria-live="polite">
    <p className="nutrient-note"><strong>Saved USDA foods</strong> — cached data may be outdated. {onAdd
      ? <>Refresh saved foods in <a href="/foods">Food lookup</a>.</>
      : "Refreshing updates the shared cache for all users and may change saved meal and plan totals. Existing food-log snapshots stay unchanged."}</p>
    {loading && <p className="nutrient-note">Searching saved foods...</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p className="nutrient-note" role="status">{message}</p>}
    {!loading && !error && foods.length === 0 && <p className="nutrient-note">No saved USDA foods match this search.</p>}
    {foods.some(({ dataType }) => dataType === null) &&
      <p className="nutrient-note">Foods with an unknown type are included because their food-type filter match cannot be verified.</p>}
    {foods.map(({ food, dataType, cachedAt, lastFetchedAt }) => {
      const date = lastFetchedAt ? `last fetched ${lastFetchedAt.slice(0, 10)} UTC`
        : `last fetch unknown; initially cached ${cachedAt.slice(0, 10)} UTC`;
      const label = `${dataType ?? "Unknown type"} · ${date}`;
      return onAdd ? <button type="button" key={food.id} disabled={disabled} onClick={() => onAdd(food)}>
        <strong>{food.name}</strong><span>Saved USDA food · {label}</span>
      </button> : <article className="food-result" key={food.id}>
        <div className="food-result-heading"><div>
          <h3>{food.name}</h3>
          <p>Saved USDA food · {label} · FDC ID: {food.fdcId}</p>
        </div>
          <a href={`https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`} target="_blank" rel="noopener noreferrer">USDA details <span className="visually-hidden">(opens in a new tab)</span>↗</a>
        </div>
        <button type="button" className="button button-secondary button-small" disabled={refreshing !== null}
          aria-label={`Refresh ${food.name} from USDA`} onClick={() => void refresh(food)}>
          {refreshing === food.id ? "Refreshing..." : "Refresh from USDA"}
        </button>
        <details>
          <summary>View cached nutrients</summary>
          <p className="nutrient-note">Values are cached per 100 {food.basis === "unknown" ? "units (basis unknown)" : food.basis === "unit" ? food.defaultUnit : food.basis}. Missing nutrients are not necessarily zero.</p>
          {!columns?.length ? <p className="nutrient-note">No nutrients selected in Options.</p> : <div className="table-scroll"><table>
            <thead><tr><th scope="col">Nutrient</th><th scope="col">Amount</th><th scope="col">USDA derivation</th></tr></thead>
            <tbody>{columns.map((column) => {
              const nutrient = food.nutrients.find((item) => item.id === column.id);
              return <tr key={column.id}><th scope="row">{column.name}</th><td>{nutrient ? `${formatNumber(nutrient.value)} ${nutrient.unit}` : "—"}</td><td>{nutrient ? nutrient.derivation ?? "Not provided" : "—"}</td></tr>;
            })}</tbody>
          </table></div>}
        </details>
      </article>;
    })}
    {!loading && !error && (page > 1 || hasMore) && <nav className={onAdd ? "food-suggestion-pages" : "pagination"} aria-label="Saved USDA food pages">
      <button type="button" className={onAdd ? undefined : "button button-secondary button-small"} disabled={page === 1 || refreshing !== null} onClick={() => setPage((current) => current - 1)}>Previous</button>
      <span>Page {page}</span>
      <button type="button" className={onAdd ? undefined : "button button-secondary button-small"} disabled={!hasMore || page >= 9999 || refreshing !== null} onClick={() => setPage((current) => current + 1)}>Next</button>
    </nav>}
  </section>;
}
