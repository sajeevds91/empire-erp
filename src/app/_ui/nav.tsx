"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export interface NavGroup {
  title: string;
  items: { href: string; label: string }[];
}

/** Leaf mark: a two-leaf bud, drawn once. */
export function LeafMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#B8651B" />
      <path d="M16 26c0-7 1-12 7-17-1 7-3 11-7 17Z" fill="#F7EBDD" />
      <path d="M15.5 26C11 21 9 16 10 10c4 4 6 9 5.5 16Z" fill="#F7EBDD" opacity=".75" />
    </svg>
  );
}

function isActive(path: string, href: string) {
  if (href === "/") return path === "/";
  return path === href || path.startsWith(href + "/");
}

/** The app shell: grouped sidebar plus a slim top bar. The sidebar is a drawer below 960px. */
export function Shell({ groups, top, children, switcher, banner, home = "/" }: { groups: NavGroup[]; top: React.ReactNode; children: React.ReactNode; switcher?: React.ReactNode; banner?: React.ReactNode; home?: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const current = groups.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title }))).filter((i) => isActive(path, i.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return (
    <div className="shell" data-open={open}>
      <nav className="side" aria-label="Main">
        {switcher}
        <Link href={home} className="brandmark">
          <LeafMark />
          <span>
            <b>Empire Kenya</b>
            <small>Tea blending and export</small>
          </span>
        </Link>
        {groups.map((g) => (
          <div className="navgroup" key={g.title}>
            <h4>{g.title}</h4>
            <ul>
              {g.items.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} aria-current={current?.href === i.href ? "page" : undefined}>
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div>
        <header className="topbar">
          <button className="secondary small menu-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Menu
          </button>
          <span className="crumb">{current ? `${current.group} / ${current.label}` : ""}</span>
          {top}
        </header>
        <main id="main">
          {banner}
          {children}
        </main>
      </div>
      {open && <button className="link" aria-label="Close menu" onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, opacity: 0, zIndex: 15 }} />}
    </div>
  );
}
