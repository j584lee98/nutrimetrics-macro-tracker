"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { FoodPicker } from "@/app/components/food-picker";
import { CustomFoodPicker } from "@/app/components/custom-food-picker";
import { DecimalInput } from "@/app/components/decimal-input";
import { requestJson } from "@/lib/client-request";
import { isLogSnapshot, parseGoals, previousLogDate, validLogDate, type DailyGoals, type LogItem } from "@/lib/daily-log";
import { defaultNutrients, type BuilderFood } from "@/lib/meal-builder";
import { displayTotal, formatNumber, planTotal, scaledMealTotal } from "@/lib/nutrition-totals";
import type { FoodType } from "@/lib/food-types";

function localDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function isLogItem(item: unknown): item is LogItem {
  return typeof item === "object" && item !== null && "id" in item && typeof item.id === "string" &&
    "snapshot" in item && isLogSnapshot(item.snapshot);
}

export function DailyTracker({ meals, initialFoodTypes }: {
  meals: { id: string; name: string }[];
  initialFoodTypes: FoodType[];
}) {
  const [date, setDate] = useState("");
  const [items, setItems] = useState<LogItem[]>([]);
  const [recentFoods, setRecentFoods] = useState<LogItem[]>([]);
  const [goals, setGoals] = useState<DailyGoals | null>(null);
  const [goalInputs, setGoalInputs] = useState<Record<number, string>>({});
  const [mealId, setMealId] = useState("");
  const [servings, setServings] = useState("1");
  const [food, setFood] = useState<BuilderFood | null>(null);
  const [amount, setAmount] = useState("");
  const [basis, setBasis] = useState<"g" | "ml" | "unit" | "">("");
  const [unitLabel, setUnitLabel] = useState("");
  const [conversion, setConversion] = useState("1");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [version, setVersion] = useState(0);
  const goalsInitialized = useRef(false);

  useEffect(() => { setDate(localDate()); }, []);
  useEffect(() => {
    if (!validLogDate(date)) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setItems([]);
    async function load() {
      try {
        const data = await requestJson(`/api/daily-log?${new URLSearchParams({ date })}`, { signal: controller.signal });
        if (typeof data !== "object" || data === null || !("goals" in data) || !("items" in data) ||
            !Array.isArray(data.items) || !data.items.every(isLogItem) ||
            !("recentFoods" in data) || !Array.isArray(data.recentFoods) ||
            !data.recentFoods.every((item: unknown) => isLogItem(item) && item.snapshot.kind === "food")) {
          throw new Error("Invalid food log response.");
        }
        const parsedGoals = parseGoals(data.goals);
        if (!parsedGoals) throw new Error("Invalid daily goals response.");
        if (!controller.signal.aborted) {
          setItems(data.items);
          setRecentFoods(data.recentFoods);
          setGoals(parsedGoals);
          if (!goalsInitialized.current) {
            setGoalInputs(Object.fromEntries(defaultNutrients.map(({ id }) => [id, parsedGoals[id] === null ? "" : String(parsedGoals[id])])));
            goalsInitialized.current = true;
          }
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        console.error("Could not load food log", cause);
        setGoals(null);
        setError(cause instanceof Error ? cause.message : "Could not load food log.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [date, version]);

  function selectFood(selected: BuilderFood) {
    setFood(selected);
    setAmount(String(selected.defaultAmount ?? 100));
    const nextBasis = selected.basis === "unknown" ? "" : selected.basis;
    setBasis(nextBasis);
    setUnitLabel(selected.defaultUnit ?? nextBasis);
    setConversion("1");
  }

  async function mutate(url: string, method: "POST" | "PUT" | "DELETE", body?: unknown, onSuccess?: (data: unknown) => void) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await requestJson(url, {
        method,
        ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      onSuccess?.(data);
      setVersion((current) => current + 1);
      return true;
    } catch (cause) {
      console.error("Could not update daily tracker", cause);
      setError(cause instanceof Error ? cause.message : "Could not update daily tracker.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function logMeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validLogDate(date) || !mealId || !servings.trim() || !Number.isFinite(Number(servings)) ||
        Number(servings) < 0.000001 || Number(servings) > 100000000) {
      setError("Choose a date and meal, and enter servings between 0.000001 and 100000000.");
      return;
    }
    await mutate("/api/daily-log", "POST", { date, kind: "meal", id: mealId, servings: Number(servings) });
  }

  async function logFood(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validLogDate(date) || !food || !basis || !unitLabel.trim() || !amount.trim() || !conversion.trim() ||
        !Number.isFinite(Number(amount)) || Number(amount) < 0 || !Number.isFinite(Number(conversion)) || Number(conversion) <= 0) {
      setError("Choose a date and food, then enter a non-negative amount and positive unit conversion.");
      return;
    }
    if (await mutate("/api/daily-log", "POST", { date, kind: "food", id: food.id, quantity: Number(amount), basis, unitLabel, basisPerUnit: Number(conversion) })) setFood(null);
  }

  async function saveGoals(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(defaultNutrients.map(({ id }) => [id, goalInputs[id]?.trim() ? Number(goalInputs[id]) : null]));
    if (!parseGoals(values)) {
      setError("Enter a positive goal up to 100000000, or leave it blank.");
      return;
    }
    await mutate("/api/daily-goals", "PUT", values);
  }

  async function copyPrevious() {
    await mutate("/api/daily-log/copy-previous", "POST", { date }, (data) => {
      if (typeof data !== "object" || data === null || !("count" in data) ||
          typeof data.count !== "number" || !Number.isSafeInteger(data.count) || data.count < 0) {
        throw new Error("Invalid copy response.");
      }
      setMessage(data.count ? `Copied ${data.count} ${data.count === 1 ? "entry" : "entries"} from the previous day.`
        : "There are no entries on the previous day to copy.");
    });
  }

  async function copyEntry(id: string) {
    if (await mutate(`/api/daily-log/${encodeURIComponent(id)}/copy`, "POST", { date })) {
      setMessage("Entry added to the selected date.");
    }
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>, item: LogItem) {
    event.preventDefault();
    const value = Number(editValue);
    if (!editValue.trim() || !Number.isFinite(value) || value < 0 ||
        (item.snapshot.kind === "meal" && (value < 0.000001 || value > 100000000))) {
      setError(item.snapshot.kind === "meal"
        ? "Enter servings between 0.000001 and 100000000."
        : "Enter a non-negative food amount.");
      return;
    }
    if (await mutate(`/api/daily-log/${encodeURIComponent(item.id)}`, "PUT", { value })) {
      setEditingId(null);
      setMessage("Entry updated.");
    }
  }

  const loggedMeals = items.map(({ snapshot }) => ({ meal: snapshot.meal, quantity: snapshot.servings }));
  return <section className="search-panel daily-tracker" aria-labelledby="daily-tracker-heading">
    <p className="eyebrow">DAILY TRACKING</p>
    <h2 id="daily-tracker-heading">Food log and goals.</h2>
    <p className="nutrient-note">Log what you ate. Logged foods and meals are snapshots; later edits do not change your history. Goals apply to all dates.</p>
    <label className="daily-date">Date <input type="date" value={date} onChange={(event) => {
      setDate(event.target.value); setEditingId(null); setMessage("");
    }} disabled={busy} /></label>
    {error && <p className="form-error search-message" role="alert">{error}</p>}
    {message && <p className="nutrient-note" role="status">{message}</p>}
    {loading && <p className="nutrient-note" role="status">Loading food log...</p>}
    {!loading && !goals && error && validLogDate(date) && <button type="button" className="button button-secondary button-small" onClick={() => setVersion((current) => current + 1)}>Retry loading</button>}
    {!loading && goals && validLogDate(date) && <>
      <h3>Daily totals</h3>
      <p className="nutrient-note">A dash means unavailable; partial totals exclude missing nutrients. Values too large to calculate exceed numeric limits.</p>
      <div className="table-scroll nutrient-table"><table>
        <thead><tr><th scope="col">Nutrient</th><th scope="col">Eaten</th><th scope="col">Daily goal</th><th scope="col">Compared with goal</th></tr></thead>
        <tbody>{defaultNutrients.map(({ id, name, unit }) => {
          const total = items.length ? planTotal(loggedMeals, id) : { value: 0, partial: false };
          const goal = goals[id];
          const difference = total && !total.partial && Number.isFinite(total.value) && goal !== null ? goal - total.value : null;
          return <tr key={id}>
            <th scope="row">{name} ({unit})</th><td>{displayTotal(total)}</td>
            <td>{goal === null ? "Not set" : formatNumber(goal)}</td>
            <td>{goal === null ? "—" : difference === null ? "Unavailable" : difference < 0
              ? `${formatNumber(-difference)} over` : `${formatNumber(difference)} remaining`}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <form className="daily-section" onSubmit={saveGoals}>
        <h3>Daily goals</h3>
        <p className="nutrient-note">Leave a goal blank if you do not want to set one.</p>
        <div className="daily-inputs">{defaultNutrients.map(({ id, name, unit }) => <label key={id}>{name} goal ({unit})
          <DecimalInput min="0" max="100000000" value={goalInputs[id] ?? ""} onChange={(value) => setGoalInputs((current) => ({ ...current, [id]: value }))} />
        </label>)}</div>
        <button className="button button-small" disabled={busy}>Save goals</button>
      </form>
      <form className="daily-section" onSubmit={logMeal}>
        <h3>Log a saved meal</h3>
        <div className="daily-inputs">
          <label>Meal<select value={mealId} onChange={(event) => setMealId(event.target.value)} required>
            <option value="">Choose a meal</option>{meals.map((meal) => <option key={meal.id} value={meal.id}>{meal.name}</option>)}
          </select></label>
          <label>Servings<DecimalInput value={servings} onChange={setServings} min="0.000001" max="100000000" required /></label>
        </div>
        <button className="button button-small" disabled={busy || !meals.length}>Log meal</button>
        {!meals.length && <p className="nutrient-note">Create a meal first, or log an individual food below.</p>}
      </form>
      <div className="daily-section">
        <h3>Log an individual food</h3>
        {recentFoods.length > 0 && <>
          <h4>Recent foods</h4>
          <p className="nutrient-note">Log a copy of a recently logged individual food, using its saved snapshot.</p>
          <ul className="daily-recent">{recentFoods.map(({ id, snapshot }) => <li key={id}>
            <span>{snapshot.meal.name} ({formatNumber(snapshot.meal.entries[0].quantity)} {snapshot.meal.entries[0].unitLabel})</span>
            <button type="button" className="button button-secondary button-small" disabled={busy}
              onClick={() => void copyEntry(id)} aria-label={`Log ${snapshot.meal.name} again`}>Log again</button>
          </li>)}</ul>
        </>}
        <FoodPicker onAdd={selectFood} initialFoodTypes={initialFoodTypes} />
        <CustomFoodPicker onAdd={selectFood} />
        {food && <form onSubmit={logFood}>
          <p>Selected: <strong>{food.name}</strong></p>
          {food.basis === "unknown" && food.fdcId && <p className="nutrient-note"><a href={`https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`} target="_blank" rel="noopener noreferrer">Check USDA details <span className="visually-hidden">(opens in a new tab)</span>↗</a></p>}
          <div className="daily-inputs">
            {food.basis === "unknown" && <label>Nutrient basis per 100<select value={basis} required onChange={(event) => {
              const next = event.target.value === "g" ? "g" : event.target.value === "ml" ? "ml" : "";
              setBasis(next); setUnitLabel(next); setConversion("1");
            }}><option value="">Check USDA details</option><option value="g">100 g</option><option value="ml">100 mL</option></select></label>}
            <label>Amount<DecimalInput value={amount} onChange={setAmount} min="0" required /></label>
            <label>Unit name<input value={unitLabel} onChange={(event) => setUnitLabel(event.target.value)} maxLength={100} required /></label>
            <label>{basis === "unit" ? food.defaultUnit : basis || "Basis"} per unit<DecimalInput value={conversion} onChange={setConversion} min="0" required /></label>
          </div>
          <button className="button button-small" disabled={busy}>Log food</button>
        </form>}
      </div>
      <div className="daily-section">
        <h3>Logged for {date}</h3>
        <button type="button" className="button button-secondary button-small" disabled={busy || !previousLogDate(date)}
          onClick={() => void copyPrevious()}>Copy previous day</button>
        <p className="nutrient-note">Copies are added to this date without replacing existing entries.</p>
        {!items.length && <p className="nutrient-note">Nothing logged for this date.</p>}
        <ul className="meal-list">{items.map((item) => {
          const { id, snapshot } = item;
          return <li key={id}>
          <div><strong>{snapshot.meal.name}</strong><span>{snapshot.kind === "meal"
            ? `${formatNumber(snapshot.servings)} servings`
            : `${formatNumber(snapshot.meal.entries[0].quantity)} ${snapshot.meal.entries[0].unitLabel}`}</span>
            {editingId === id && <form className="daily-edit" onSubmit={(event) => void saveEdit(event, item)}>
              <label>{snapshot.kind === "meal" ? "Servings" : `Amount (${snapshot.meal.entries[0].unitLabel})`}
                <DecimalInput value={editValue} onChange={setEditValue} min={snapshot.kind === "meal" ? "0.000001" : "0"}
                  max={snapshot.kind === "meal" ? "100000000" : undefined} required disabled={busy} />
              </label>
              <button className="button button-small" disabled={busy}>Save</button>
              <button type="button" className="button button-secondary button-small" disabled={busy}
                onClick={() => setEditingId(null)}>Cancel</button>
            </form>}
            <details className="daily-snapshot"><summary>View snapshot details</summary>
              <p className="nutrient-note">{snapshot.kind === "meal" ? "Food amounts per meal serving:" : "Food amount and conversion:"}</p>
              <ul>{snapshot.meal.entries.map((entry) => <li key={entry.key}>
                {entry.food.name}: {formatNumber(entry.quantity)} {entry.unitLabel} ({formatNumber(entry.basisPerUnit)} {entry.basis === "unit" ? entry.food.defaultUnit : entry.basis} per unit)
              </li>)}</ul>
              <p className="nutrient-note">Nutrients for this logged {snapshot.kind}{snapshot.kind === "meal" ? ", including servings" : ""}:</p>
              <div className="table-scroll nutrient-table"><table>
                <thead><tr><th scope="col">Nutrient</th><th scope="col">Amount</th></tr></thead>
                <tbody>{defaultNutrients.map(({ id: nutrientId, name, unit }) => <tr key={nutrientId}>
                  <th scope="row">{name} ({unit})</th><td>{displayTotal(scaledMealTotal(snapshot.meal, snapshot.servings, nutrientId))}</td>
                </tr>)}</tbody>
              </table></div>
            </details>
          </div>
          <div className="daily-actions">
            <button type="button" className="text-button" disabled={busy} onClick={() => {
              setEditingId(id);
              setEditValue(String(snapshot.kind === "meal" ? snapshot.servings : snapshot.meal.entries[0].quantity));
              setError("");
            }} aria-label={`Edit ${snapshot.meal.name} in log`}>Edit</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => void copyEntry(id)}
              aria-label={`Duplicate ${snapshot.meal.name} in log`}>Duplicate</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => void mutate(`/api/daily-log/${encodeURIComponent(id)}`, "DELETE")}
              aria-label={`Remove ${snapshot.meal.name} from log`}>Remove</button>
          </div>
        </li>;
        })}</ul>
      </div>
    </>}
    {!loading && !validLogDate(date) && date !== "" && <p className="form-error">Enter a valid date.</p>}
  </section>;
}
