import type { Product } from "@sbm/schema";
import { Field } from "../ui/bits";

export type ProductFields = { name: string; category: string; description: string; status: Product["status"] };

export function ProductFieldset({ value, onChange, nameError }: {
  value: ProductFields; onChange(v: ProductFields): void; nameError?: string | null;
}) {
  const set = <K extends keyof ProductFields>(k: K) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <>
      <Field label="Name" error={nameError}><input value={value.name} onChange={set("name")} maxLength={200} /></Field>
      <div className="form-grid">
        <Field label="Category" hint="Optional"><input value={value.category} onChange={set("category")} maxLength={100} /></Field>
        <Field label="Status">
          <select value={value.status} onChange={set("status")}>
            <option value="active">Active: on sale</option>
            <option value="draft">Draft: not on sale yet</option>
            <option value="archived">Archived: no longer sold</option>
          </select>
        </Field>
      </div>
      <Field label="Description" hint="Optional"><textarea rows={2} value={value.description} onChange={set("description")} maxLength={2000} /></Field>
    </>
  );
}
