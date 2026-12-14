"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Factory, Handshake, LayoutDashboard, Moon, Ship, ShoppingBasket, Sun, Users, Warehouse, X } from "lucide-react";

const ICONS = { company: LayoutDashboard, buy: ShoppingBasket, warehouse: Warehouse, make: Factory, sell: Handshake, ship: Ship, people: Users } as const;
export type NavIcon = keyof typeof ICONS;

export interface NavGroup {
  title: string;
  icon: NavIcon;
  items: { href: string; label: string }[];
}

/** The Empire Kenya emblem, for small spaces beside the name. Decorative: the name is always written next to it. */
export function LeafMark({ size = 30 }: { size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/emblem.png" width={size} height={size} alt="" className="emblem" />;
}

/** The full Empire Kenya logo, emblem and wordmark, for sign-in pages and documents. */
export function BrandLogo({ width = 180 }: { width?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/empire-kenya-logo.png" width={width} height={Math.round((width * 256) / 354)} alt="Empire Kenya" className="brand-logo" />;
}

function isActive(path: string, href: string) {
  if (href === "/") return path === "/";
  return path === href || path.startsWith(href + "/");
}

/** Light and dark. The choice is kept in this browser; the colours cross-fade. */
export function ThemeToggle() {
  const flip = () => {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.classList.add("theme-fade");
    root.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {}
    window.setTimeout(() => root.classList.remove("theme-fade"), 350);
  };
  return (
    <button type="button" className="pill icon theme-btn" onClick={flip} aria-label="Switch between light and dark" title="Light or dark">
      <Sun size={18} className="sun" aria-hidden />
      <Moon size={18} className="moon" aria-hidden />
    </button>
  );
}

/**
 * The app shell. An icon rail with one round button per menu group; a group
 * opens a short list of its pages beside the rail. Below 760px the rail is a
 * bar along the bottom and the list opens above it. The top bar carries the
 * page's place, View as, the theme switch and the account.
 */
export function Shell({ groups, top, children, switcher, banner, home = "/" }: { groups: NavGroup[]; top: React.ReactNode; children: React.ReactNode; switcher?: React.ReactNode; banner?: React.ReactNode; home?: string }) {
  const path = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const railRef = useRef<HTMLElement>(null);
  useEffect(() => setOpen(null), [path]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    const click = (e: MouseEvent) => railRef.current && !railRef.current.contains(e.target as Node) && setOpen(null);
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", click);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", click);
    };
  }, [open]);
  const current = groups
    .flatMap((g) => g.items.map((i) => ({ ...i, group: g.title })))
    .filter((i) => isActive(path, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const flyout = groups.find((g) => g.title === open);
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main" ref={railRef}>
        <Link href={home} className="mark" aria-label="Empire Kenya, home">
          <LeafMark size={34} />
        </Link>
        <ul className="rail-groups">
          {groups.map((g) => {
            const Icon = ICONS[g.icon];
            const here = current?.group === g.title;
            const body = (
              <>
                <Icon size={20} strokeWidth={1.8} aria-hidden />
                <span className="tip" aria-hidden>
                  {g.title}
                </span>
              </>
            );
            return (
              <li key={g.title}>
                {g.items.length === 1 ? (
                  <Link href={g.items[0].href} className="rail-btn" aria-label={g.title} aria-current={here ? "page" : undefined}>
                    {body}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="rail-btn"
                    aria-label={g.title}
                    aria-expanded={open === g.title}
                    aria-controls="rail-flyout"
                    data-here={here || undefined}
                    onClick={() => setOpen((o) => (o === g.title ? null : g.title))}
                  >
                    {body}
                  </button>
                )}
                <span className="rail-name" aria-hidden>
                  {g.title.split(" ")[0]}
                </span>
              </li>
            );
          })}
        </ul>
        {flyout && (
          <div className="flyout" id="rail-flyout" role="region" aria-label={flyout.title}>
            <div className="flyout-head">
              <b>{flyout.title}</b>
              <button type="button" className="flyout-x" aria-label="Close" onClick={() => setOpen(null)}>
                <X size={16} aria-hidden />
              </button>
            </div>
            <ul>
              {flyout.items.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} aria-current={current?.href === i.href ? "page" : undefined}>
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>
      <div className="stage">
        <header className="topbar">
          <div className="crumb">
            {current ? (
              <>
                <span className="crumb-g">{current.group}</span>
                <b>{current.label}</b>
              </>
            ) : (
              <b>Empire Kenya</b>
            )}
          </div>
          {switcher}
          <ThemeToggle />
          {top}
        </header>
        {banner}
        <main id="main">{children}</main>
      </div>
    </div>
  );
}
