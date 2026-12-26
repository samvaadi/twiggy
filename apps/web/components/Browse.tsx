"use client";
import { useEffect, useMemo, useState } from "react";
import { browse, CHEAP_RUPEES, type Dish, etaRange, type Filters, NO_FILTERS, type Place, QUICK_MINUTES, type Sort, toPlace } from "@/lib/browse";
import { call, RequestError, rupees } from "@/lib/client";
import type { Cart, Me } from "@/lib/types";
import type { MenuOutput, SearchOutput } from "../../api/src/schemas";
import { DietMark } from "./Dish";

/** Dishes shown per restaurant before "Show all". */
const FEW = 6;
/** Menus loaded at the same time. */
const AT_ONCE = 5;
const TOGGLES = [["quick", `Within ${QUICK_MINUTES} min`], ["cheap", `Up to ₹${CHEAP_RUPEES}`], ["spicy", "Spicy"], ["mild", "Mild"]] as const;

interface Props { me: Me; cart: Cart | null; busy: boolean; onCart: (cart: Cart) => void }

/** Everything the user can order now: open restaurants in their city, with the dishes that fit their diet and allergies. */
export function Browse({ me, cart, busy, onCart }: Props) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [attempt, setAttempt] = useState(0);
  const set = (f: Partial<Filters>) => setFilters((old) => ({ ...old, ...f }));

  useEffect(() => {
    let stopped = false;
    setLoading(true);
    setError("");
    setPlaces([]);
    (async () => {
      const { restaurants } = await call<SearchOutput>("/api/twiggy/restaurants?limit=20&sort_by=eta");
      const waiting = restaurants.map((r) => r.restaurant_id);
      const worker = async () => {
        for (let id = waiting.shift(); id && !stopped; id = waiting.shift()) {
          const menu = await call<MenuOutput>(`/api/twiggy/restaurants/${encodeURIComponent(id)}/menu`);
          if (!stopped) setPlaces((p) => [...p, toPlace(menu)]);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
    })().catch((e: Error) => { if (!stopped) setError(e.message); }).finally(() => { if (!stopped) setLoading(false); });
    return () => { stopped = true; };
  }, [attempt]);

  const cuisines = useMemo(() => [...new Set(places.map((p) => p.cuisine))].sort(), [places]);
  const shown = useMemo(() => browse(places, filters), [places, filters]);
  const count = shown.reduce((n, p) => n + p.dishes.length, 0);
  const hidden = places.reduce((n, p) => n + p.hidden, 0);

  return (
    <section className="browse" aria-label={`Food in ${me.profile.city}`}>
      <div className="browse-head">
        <h1>Food in {me.profile.city}</h1>
        <p className="muted">Open now, with the delivery time to you.{hidden > 0 && ` ${hidden} dishes that do not fit your diet or allergies are hidden.`}</p>
        <div className="browse-filters">
          <input type="search" aria-label="Search dishes and restaurants" placeholder="Search a dish or restaurant" value={filters.text} onChange={(e) => set({ text: e.target.value })} />
          <select aria-label="Cuisine" value={filters.cuisine} onChange={(e) => set({ cuisine: e.target.value })}><option value="">All cuisines</option>{cuisines.map((c) => <option key={c}>{c}</option>)}</select>
          <select aria-label="Sort by" value={filters.sort} onChange={(e) => set({ sort: e.target.value as Sort })}><option value="fastest">Fastest first</option><option value="cheapest">Cheapest first</option><option value="rated">Top rated first</option></select>
        </div>
        <div className="chips">
          {TOGGLES.map(([key, label]) => (
            <label key={key} className="chip"><input type="checkbox" checked={filters[key]} onChange={(e) => set({ [key]: e.target.checked, ...(e.target.checked && key === "spicy" && { mild: false }), ...(e.target.checked && key === "mild" && { spicy: false }) })} />{label}</label>
          ))}
        </div>
        <p className="muted" role="status">{loading ? "Loading menus…" : `${count} dishes from ${shown.length} restaurants`}</p>
        {error && <div className="error" role="alert"><p>{error}</p><button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button></div>}
      </div>
      {!loading && !error && !count && <p className="muted">Nothing matches. <button type="button" className="link" onClick={() => setFilters(NO_FILTERS)}>Clear the filters</button></p>}
      {shown.map((p) => <Restaurant key={p.id} place={p} cart={cart} busy={busy} onCart={onCart} />)}
    </section>
  );
}

function Restaurant({ place, cart, busy, onCart }: { place: Place } & Pick<Props, "cart" | "busy" | "onCart">) {
  const [all, setAll] = useState(false);
  const dishes = all ? place.dishes : place.dishes.slice(0, FEW);
  return (
    <article className="place">
      <header>
        <h2>{place.name}</h2>
        <p className="muted">{place.cuisine} · ★ {place.rating.toFixed(1)} · {place.distanceKm} km</p>
        <span className="eta">{etaRange(place.dishes)}</span>
      </header>
      <ul className="dishes">{dishes.map((d) => <DishCard key={d.dish_id} dish={d} cart={cart} busy={busy} onCart={onCart} />)}</ul>
      {place.dishes.length > FEW && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${place.dishes.length} dishes`}</button>}
    </article>
  );
}

function DishCard({ dish, cart, busy, onCart }: { dish: Dish } & Pick<Props, "cart" | "busy" | "onCart">) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [otherCart, setOtherCart] = useState(false);
  const quantity = cart?.items.find((i) => i.dish_id === dish.dish_id)?.quantity ?? 0;

  async function add(emptyFirst = false) {
    setSaving(true);
    setError("");
    setOtherCart(false);
    try {
      if (emptyFirst) onCart(await call<Cart>("/api/twiggy/cart", "DELETE"));
      onCart(await call<Cart>("/api/twiggy/cart", "POST", { dish_id: dish.dish_id, quantity: 1 }));
    } catch (e) {
      if ((e as RequestError).code === "CART_RESTAURANT_MISMATCH") setOtherCart(true);
      else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="dish">
      <span className="dish-name"><DietMark type={dish.veg_type} />{dish.name}</span>
      <span className="dish-facts">
        <strong>{rupees(dish.price)}</strong>
        <span className="eta">{dish.eta_minutes} min</span>
        <span>★ {dish.rating.toFixed(1)}</span>
        <span role="img" aria-label={`Spice ${dish.spice_level} of 5`} title={`Spice ${dish.spice_level} of 5`} className="spice">{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= dish.spice_level ? "on" : ""} />)}</span>
      </span>
      {otherCart ? (
        <span className="dish-other" role="alert">Your cart has food from {cart?.restaurant?.name ?? "another restaurant"}. Replace it?
          <span className="actions"><button type="button" disabled={busy || saving} onClick={() => add(true)}>Replace</button><button type="button" className="link" onClick={() => setOtherCart(false)}>Keep it</button></span>
        </span>
      ) : <button type="button" disabled={busy || saving} aria-label={`Add ${dish.name} to cart`} onClick={() => add()}>{saving ? "Adding…" : quantity ? `Add another (${quantity} in cart)` : "Add"}</button>}
      {error && <span className="error" role="alert">{error}</span>}
    </li>
  );
}
