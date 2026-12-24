"use client";
import { useEffect, useState } from "react";
import { call } from "@/lib/client";
import { ALLERGENS, DIETS, type Profile } from "@/lib/types";

/** Diet, allergens, city, address and budget. Used by sign-up and the profile page; read it with readProfile(). */
export function ProfileFields({ initial }: { initial?: Profile }) {
  const [cities, setCities] = useState<string[]>([]);
  useEffect(() => { call<{ cities: string[] }>("/api/twiggy/cities").then((r) => setCities(r.cities), () => {}); }, []);
  const known = new Set<string>(ALLERGENS.map((a) => a.id));
  const other = initial?.allergens.filter((a) => !known.has(a)).join(", ");
  return (
    <>
      <fieldset>
        <legend>Diet</legend>
        <div className="chips">
          {DIETS.map((d) => (
            <label key={d.id} className="chip"><input type="radio" name="diet" value={d.id} defaultChecked={d.id === (initial?.diet ?? "veg")} />{d.label}</label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="chips">
          {ALLERGENS.map((a) => (
            <label key={a.id} className="chip danger"><input type="checkbox" name="allergen" value={a.id} defaultChecked={initial?.allergens.includes(a.id)} />{a.label}</label>
          ))}
        </div>
        <label className="field">Any others<input name="other" maxLength={300} defaultValue={other} placeholder="mustard, sesame" /></label>
      </fieldset>
      <div className="row">
        <label className="field">City
          {/* Falls back to typing when the list cannot be loaded; the server checks the name either way. */}
          {cities.length
            ? <select name="city" key="list" required defaultValue={initial?.city ?? ""}><option value="" disabled>Choose a city</option>{cities.map((c) => <option key={c}>{c}</option>)}</select>
            : <input name="city" key="text" required defaultValue={initial?.city} />}
        </label>
        <label className="field">Budget per order (₹)<input name="budget" type="number" min={1} max={1000000} required defaultValue={initial?.budget ?? 500} /></label>
      </div>
      <label className="field">Delivery address<input name="address" minLength={3} maxLength={300} required autoComplete="street-address" defaultValue={initial?.address} placeholder="12 MG Road, 2nd floor" /></label>
    </>
  );
}

export function readProfile(form: FormData) {
  const text = (k: string) => String(form.get(k) ?? "").trim();
  return {
    diet: text("diet"), allergens: [...form.getAll("allergen").map(String), ...text("other").split(",").map((s) => s.trim()).filter(Boolean)],
    city: text("city"), budget: Number(text("budget")), address: text("address"),
  };
}
