import type { ToolRun } from "@/lib/genie/results";

const LABELS: Record<string, [running: string, done: string]> = {
  search_restaurants: ["Searching restaurants", "Searched restaurants"], get_menu: ["Reading the menu", "Read the menu"],
  add_to_cart: ["Adding to cart", "Added to cart"], view_cart: ["Checking the cart", "Checked the cart"],
  update_cart_item: ["Changing the quantity", "Changed the quantity"], remove_from_cart: ["Removing a dish", "Removed a dish"],
  clear_cart: ["Emptying the cart", "Emptied the cart"], preview_order: ["Preparing the preview", "Prepared the preview"],
  place_order: ["Placing the order", "Placed the order"], track_order: ["Checking the order", "Checked the order"],
  cancel_order: ["Cancelling the order", "Cancelled the order"], list_orders: ["Looking at past orders", "Looked at past orders"],
  get_profile: ["Reading your profile", "Read your profile"],
};

/** Search filters in words. Ids say nothing to a reader, so they stay in the details. */
function describe(input: Record<string, unknown>): string {
  return Object.entries(input).filter(([k, v]) => !k.endsWith("_id") && v !== null && v !== "" && !["limit", "open_now", "high_value_ack"].includes(k))
    .map(([k, v]) => {
      const value = Array.isArray(v) ? v.join(", ") : String(v);
      if (k === "query" || k === "cuisine") return `“${value}”`;
      if (k === "max_total" || k === "max_price") return `under ₹${value}`;
      if (k === "max_eta_minutes") return `within ${value} min`;
      if (k === "quantity") return `× ${value}`;
      return `${k.replaceAll("_", " ")} ${value}`;
    }).join(", ");
}

export function ToolStep({ run }: { run: ToolRun }) {
  const [running, done] = LABELS[run.name] ?? [run.name, run.name];
  const title = { running: `${running}…`, ok: done, error: `${running}: not done`, stopped: `${running}: stopped` }[run.state];
  const outcome = run.error?.message ?? (typeof run.data?.message === "string" ? run.data.message : "");
  return (
    <details className={`step ${run.state}`}>
      <summary>
        <span className="step-title">{title}</span>
        <span className="step-args">{describe(run.input)}</span>
        {run.ms !== undefined && <span className="step-ms">{run.ms} ms</span>}
        {outcome && <span className="step-outcome">{outcome}</span>}
      </summary>
      <p><code>{run.name}</code></p>
      <pre>{JSON.stringify(run.input, null, 2)}</pre>
      {(run.data ?? run.error) && <pre>{JSON.stringify(run.data ?? run.error, null, 2)}</pre>}
    </details>
  );
}
