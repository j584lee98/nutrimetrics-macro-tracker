import { type BuilderMeal, type NutrientColumn, type PlanMeal } from "@/lib/meal-builder";
import { displayTotal, entryValue, formatNumber, planTotal, scaledMealTotal } from "@/lib/nutrition-totals";

export function NutrientBreakdown(props: ({ kind: "meal"; meal: BuilderMeal } | { kind: "plan"; name: string; meals: PlanMeal[] }) & { columns: NutrientColumn[] }) {
  const meals = props.kind === "meal" ? [{ meal: props.meal, quantity: 1 }] : props.meals;
  const name = props.kind === "meal" ? props.meal.name : props.name;
  const columns = props.columns;
  if (props.kind === "meal" ? props.meal.entries.length === 0 : props.meals.length === 0) {
    return <p className="planner-empty">{props.kind === "meal" ? "No foods in this meal." : "No meals in this plan."}</p>;
  }

  return (
    <div className="nutrient-breakdown">
      <div className="table-scroll nutrient-table" role="region" aria-label={`${name} nutrient table`} tabIndex={0}>
        <table>
          <caption className="visually-hidden">{name} nutrient breakdown</caption>
          <thead><tr>
            <th scope="col">{props.kind === "meal" ? "Food" : "Meal"}</th>
            {props.kind === "meal" && <><th scope="col">Amount</th><th scope="col">Unit</th></>}
            {props.kind === "plan" && <th scope="col">Servings</th>}
            {columns.map((column) => <th scope="col" key={column.id}>{column.name} ({column.unit})</th>)}
          </tr></thead>
          <tbody>
            {props.kind === "meal" ? props.meal.entries.map((entry) => (
              <tr key={entry.key}>
                <th scope="row">{entry.food.name}</th>
                <td>{formatNumber(entry.quantity)}</td><td>{entry.unitLabel}</td>
                {columns.map((column) => {
                  const value = entryValue(entry, column.id);
                  return <td key={column.id}>{displayTotal(value === null ? null : { value, partial: false })}</td>;
                })}
              </tr>
            )) : props.meals.map(({ meal, quantity }) => (
              <tr key={meal.id}>
                <th scope="row">{meal.name}</th>
                <td>{formatNumber(quantity)}</td>
                {columns.map((column) => <td key={column.id}>{displayTotal(scaledMealTotal(meal, quantity, column.id))}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot><tr>
            <th scope="row">Total</th>
            {props.kind === "meal" && <><td></td><td></td></>}
            {props.kind === "plan" && <td></td>}
            {columns.map((column) => <td key={column.id}>{displayTotal(planTotal(meals, column.id))}</td>)}
          </tr></tfoot>
        </table>
      </div>
    </div>
  );
}
