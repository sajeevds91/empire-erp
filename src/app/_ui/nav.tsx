"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BellRing, ClipboardList, FlaskConical, Landmark, LayoutDashboard, Moon, Package, Settings, Sun, Users, Warehouse } from "lucide-react";

const ICONS = {
  dashboard: LayoutDashboard,
  directors: Landmark,
  orders: ClipboardList,
  followUps: BellRing,
  stock: Warehouse,
  blends: FlaskConical,
  customers: Users,
  samples: Package,
  settings: Settings,
} as const;

export type NavItem = { href: string; label: string; icon: keyof typeof ICONS };

/** Icon rail. The label shows as a tooltip on hover or keyboard focus, and is the link's accessible name. */
export function Rail({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="rail" aria-label="Main">
      <span className="mark" aria-hidden>EK</span>
      {items.map((it) => {
        const Icon = ICONS[it.icon];
        const active = it.href === "/" ? path === "/" : path === it.href || path.startsWith(it.href + "/");
        return (
          <Link key={it.href} href={it.href} aria-label={it.label} aria-current={active ? "page" : undefined}>
            <Icon size={19} strokeWidth={1.8} aria-hidden />
            <span className="tip" aria-hidden>{it.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Light/dark switch. The choice is kept in this browser; the colours cross-fade. */
export function ThemeToggle() {
  const flip = () => {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.classList.add("theme-fade");
    root.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch {}
    window.setTimeout(() => root.classList.remove("theme-fade"), 350);
  };
  return (
    <button type="button" className="pill icon" onClick={flip} aria-label="Switch between light and dark">
      <Sun size={18} className="sun" aria-hidden />
      <Moon size={18} className="moon" aria-hidden />
    </button>
  );
}
