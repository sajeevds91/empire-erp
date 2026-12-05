"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export interface NavGroup {
  title: string;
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
          <LeafMark size={38} />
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
