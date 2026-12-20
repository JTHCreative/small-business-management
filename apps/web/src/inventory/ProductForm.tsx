import type { Product } from "@sbm/schema";
import { useBusiness } from "../business/BusinessProvider";
import { useGroups } from "../data/inventory";
import { Field } from "../ui/bits";
import { Select } from "../ui/Select";

export type ProductFields = { name: string; category: string; description: string; status: Product["status"]; groupId: string };

export function ProductFieldset({ value, onChange, nameError }: {
  value: ProductFields; onChange(v: ProductFields): void; nameError?: string | null;
}) {
  const { businessId } = useBusiness();
  const groups = useGroups(businessId);
  const set = <K extends keyof ProductFields>(k: K) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <>
      <Field label="Name" error={nameError}><input value={value.name} onChange={set("name")} maxLength={200} /></Field>
      <div className="form-grid">
        <Field label="Category" hint="Optional"><input value={value.category} onChange={set("category")} maxLength={100} /></Field>
        <Field label="Status">
          <Select value={value.status} onChange={set("status")}>
            <option value="active">Active: on sale</option>
            <option value="draft">Draft: not on sale yet</option>
            <option value="archived">Archived: no longer sold</option>
          </Select>
        </Field>
      </div>
      {groups.status === "ready" && groups.data.length > 0 && (
        <Field label="Group" hint="Optional. Where it shows on the inventory page.">
          <Select value={groups.data.some((g) => g.id === value.groupId) ? value.groupId : ""} onChange={set("groupId")}>
            <option value="">No group</option>
            {groups.data.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Description" hint="Optional"><textarea rows={2} value={value.description} onChange={set("description")} maxLength={2000} /></Field>
    </>
  );
}
