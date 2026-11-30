"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useUnsavedChanges } from "@/app/components/use-unsaved-changes";
import { DecimalInput } from "@/app/components/decimal-input";
import { requestJson } from "@/lib/client-request";
import { type BuilderMeal, type NutrientColumn } from "@/lib/meal-builder";
import { displayTotal, scaledMealTotal, planTotal } from "@/lib/nutrition-totals";

export function PlanBuilder({ meals, plan, copyName, columns }: {
  meals: BuilderMeal[];
  plan?: { id: string; name: string; meals: { mealId: string; quantity: number }[] };
  copyName?: string;
  columns: NutrientColumn[];
}) {
  const router = useRouter();
  const isCopy = copyName !== undefined;
  const [name, setName] = useState(copyName ?? plan?.name ?? "");
  const [items, setItems] = useState(() => plan?.meals.map(({ mealId, quantity }) => ({ mealId, quantity: String(quantity) })) ?? []);
  const [initial] = useState(() => JSON.stringify({ name, items }));
  const allowNavigation = useUnsavedChanges(isCopy || JSON.stringify({ name, items }) !== initial);
  const [choice, setChoice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const chosen = items.flatMap((item) => {
    const meal = meals.find((entry) => entry.id === item.mealId);
    return meal ? [{ meal, quantity: Number(item.quantity), quantityText: item.quantity }] : [];
  });
  const validQuantity = (quantity: number) => Number.isFinite(quantity) && quantity >= 0.000001 && quantity <= 100000000;
  const quantitiesValid = chosen.every(({ quantity }) => validQuantity(quantity));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return setError("Enter a plan name.");
    if (!items.length) return setError("Add at least one meal.");
    if (chosen.length !== items.length) return setError("A selected meal is no longer available. Reload the page.");
    if (!quantitiesValid) return setError("Enter servings between 0.000001 and 100000000 for each meal.");
    setSaving(true);
    setError("");
    try {
      const editing = plan && !isCopy;
      await requestJson(editing ? `/api/meal-plans/${encodeURIComponent(plan.id)}` : "/api/meal-plans", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), meals: items.map(({ mealId, quantity }) => ({ mealId, quantity: Number(quantity) })) }),
      });
      allowNavigation();
      window.location.replace("/plans");
    } catch (cause) {
      console.error("Could not save plan", cause);
      setError(cause instanceof Error ? cause.message : "Could not save the plan.");
      setSaving(false);
    }
  }

  return (
    <form className="builder-panel" onSubmit={save}>
      <fieldset className="builder-fields" disabled={saving}>
      <p className="eyebrow">MEAL PLAN BUILDER</p>
      <h1>{isCopy ? "Duplicate your plan." : plan ? "Edit your plan." : "Build a plan."}</h1>
      {isCopy && <p className="nutrient-note">Saving creates a new plan. Both plans use the same reusable meals, so edits to those meals affect both plans. Duplicate a meal to make an independent variation.</p>}
      <label className="builder-name">Plan name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
      <div className="plan-meal-picker">
        <label htmlFor="plan-meal">Add a meal</label>
        <div className="plan-meal-picker-row">
          <select id="plan-meal" value={choice} onChange={(event) => setChoice(event.target.value)}>
            <option value="">Choose a meal</option>
            {meals.filter((meal) => !items.some((item) => item.mealId === meal.id)).map((meal) => <option key={meal.id} value={meal.id}>{meal.name}</option>)}
          </select>
          <button type="button" className="button button-secondary" disabled={!choice || items.length >= 100} onClick={() => {
            if (meals.some((meal) => meal.id === choice) && !items.some((item) => item.mealId === choice)) setItems([...items, { mealId: choice, quantity: "1" }]);
            setChoice("");
          }}>Add meal</button>
        </div>
        <p className="nutrient-note">Need a meal? <Link href="/meals/new" target="_blank" rel="noopener noreferrer">Build one in a new tab</Link>, then refresh the meal list here.</p>
        <button type="button" className="button button-secondary button-small" onClick={() => router.refresh()}>Refresh meal list</button>
      </div>
      <p className="nutrient-note">Adjust servings to repeat or scale a meal. Values are estimates. A dash means unavailable; partial totals exclude missing values. Meal changes affect all plans using them.</p>
      {chosen.length === 0 ? <p className="planner-empty">Add at least one meal to your plan.</p> : (
        <div className="table-scroll builder-table">
          <table>
            <thead><tr><th scope="col">Meal</th><th scope="col">Servings</th>{columns.map((column) => <th key={column.id} scope="col">{column.name} ({column.unit})</th>)}<th scope="col"><span className="visually-hidden">Remove</span></th></tr></thead>
            <tbody>{chosen.map(({ meal, quantity, quantityText }) => <tr key={meal.id}>
              <th scope="row">{meal.name}</th>
              <td><DecimalInput className="plan-servings" min="0.000001" max="100000000" required aria-label={`Servings of ${meal.name}`}
                value={quantityText} onChange={(value) => setItems((current) => current.map((item) => item.mealId === meal.id ? { ...item, quantity: value } : item))} /></td>
              {columns.map((column) => <td key={column.id}>{displayTotal(validQuantity(quantity) ? scaledMealTotal(meal, quantity, column.id) : null)}</td>)}
              <td><button className="text-button" type="button" onClick={() => setItems((current) => current.filter((item) => item.mealId !== meal.id))} aria-label={`Remove ${meal.name} from plan`}>Remove</button></td>
            </tr>)}</tbody>
            <tfoot><tr><th scope="row">Total</th><td></td>{columns.map((column) => {
              return <td key={column.id}>{displayTotal(quantitiesValid ? planTotal(chosen, column.id) : null)}</td>;
            })}<td></td></tr></tfoot>
          </table>
        </div>
      )}
      {error && <p className="form-error search-message" role="alert">{error}</p>}
      <div className="builder-actions"><button className="button" disabled={saving}>{saving ? "Saving..." : "Save plan"}</button></div>
      </fieldset>
    </form>
  );
}
