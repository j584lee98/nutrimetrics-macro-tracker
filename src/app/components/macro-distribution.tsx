import type { PlanMeal } from "@/lib/meal-builder";
import { displayTotal, formatNumber, planTotal } from "@/lib/nutrition-totals";

const macros = [
  { id: 1005, name: "Carbohydrates", factor: 4, color: "#739b79" },
  { id: 1003, name: "Protein", factor: 4, color: "#d19a70" },
  { id: 1004, name: "Fat", factor: 9, color: "#8d82a6" },
];

export function MacroDistribution({ meals }: { meals: PlanMeal[] }) {
  const values = macros.map((macro) => ({ ...macro, grams: planTotal(meals, macro.id) }));
  const complete = values.every(({ grams }) => grams !== null && !grams.partial);
  const totalCalories = values.reduce((sum, { grams, factor }) => sum + (grams?.value ?? 0) * factor, 0);
  const overflow = !Number.isFinite(totalCalories);
  const showChart = complete && !overflow && totalCalories > 0;
  const carbEnd = showChart ? (values[0].grams?.value ?? 0) * values[0].factor / totalCalories * 100 : 0;
  const proteinEnd = showChart ? carbEnd + (values[1].grams?.value ?? 0) * values[1].factor / totalCalories * 100 : 0;

  return (
    <section className="macro-distribution" aria-label="Macro calorie distribution">
      <h3>Macro calorie distribution</h3>
      <p className="nutrient-note">Estimated from carbohydrates and protein at 4 kcal/g and fat at 9 kcal/g. These estimates can differ from reported calories.</p>
      {!complete && <p className="nutrient-note">Chart and percentages are unavailable because one or more macro values are missing or partial.</p>}
      {overflow && <p className="nutrient-note">Chart and percentages are unavailable because estimated calories exceed numeric limits.</p>}
      {complete && !overflow && !showChart && <p className="nutrient-note">No macro calories to display.</p>}
      <div className="macro-distribution-content">
        {showChart && <div className="macro-pie" aria-hidden="true" style={{
          background: `conic-gradient(${values[0].color} 0% ${carbEnd}%, ${values[1].color} ${carbEnd}% ${proteinEnd}%, ${values[2].color} ${proteinEnd}% 100%)`,
        }} />}
        <div className="table-scroll">
          <table>
            <thead><tr><th scope="col">Macro</th><th scope="col">Amount</th><th scope="col">Estimated calories</th><th scope="col">Share</th></tr></thead>
            <tbody>{values.map(({ id, name, color, factor, grams }) => {
              const calories = grams ? { value: grams.value * factor, partial: grams.partial } : null;
              const percentage = calories && showChart ? calories.value / totalCalories * 100 : null;
              return <tr key={id}>
                <th scope="row"><span className="macro-swatch" style={{ backgroundColor: color }} aria-hidden="true" />{name}</th>
                <td>{grams ? `${displayTotal(grams)} g` : "—"}</td>
                <td>{calories ? `${displayTotal(calories)} kcal` : "—"}</td>
                <td>{percentage === null ? "—" : percentage > 0 && percentage < 0.05 ? "<0.1%" : `${formatNumber(percentage)}%`}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
