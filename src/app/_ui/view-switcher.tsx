"use client";
import { useRef } from "react";

/** The director's "View as" picker. Choosing an option submits the form. */
export function ViewSwitcher({ action, current, roles, customers }: { action: (fd: FormData) => void; current: string; roles: { value: string; label: string }[]; customers: { id: number; name: string }[] }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="viewas">
      <label htmlFor="viewas">View as</label>
      <select id="viewas" name="view" defaultValue={current} onChange={() => form.current?.requestSubmit()}>
        {roles.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
        <optgroup label="Customer">
          {customers.map((c) => (
            <option key={c.id} value={`customer:${c.id}`}>
              {c.name}
            </option>
          ))}
        </optgroup>
      </select>
      <noscript>
        <button className="secondary small">Show</button>
      </noscript>
    </form>
  );
}
