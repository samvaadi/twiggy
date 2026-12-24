/** The square-and-dot mark that Indian food labels use for vegetarian, egg and non-vegetarian dishes. */
const NAMES = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

export function DietMark({ type }: { type: keyof typeof NAMES }) {
  return <span className={`mark ${type}`} role="img" aria-label={NAMES[type]} title={NAMES[type]} />;
}
