import { FieldError } from "@/components/action-form";

export function RoleCheckboxes({
  roles,
  checked = [],
}: {
  roles: { id: string; name: string; description: string }[];
  checked?: string[];
}) {
  return (
    <fieldset className="field">
      <span>Rôles (une personne peut en cumuler plusieurs)</span>
      <div className="grid gap-2 sm:grid-cols-2">
        {roles.map((r) => (
          <label key={r.id} className="flex gap-3 rounded-lg border border-line p-3 hover:border-line-strong">
            <input type="checkbox" name="roles" value={r.id} defaultChecked={checked.includes(r.id)} className="mt-1 accent-[var(--orange)]" />
            <span>
              <span className="block text-sm font-medium">{r.name}</span>
              <span className="block text-xs text-text-3">{r.description}</span>
            </span>
          </label>
        ))}
      </div>
      <FieldError name="roles" />
    </fieldset>
  );
}
