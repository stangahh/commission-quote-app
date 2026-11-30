"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./SiteNav.module.css";

type Props = { showScenarios: boolean };

export function SiteNav({ showScenarios }: Props) {
  const pathname = usePathname();
  const links = [
    { href: "/", label: "Get a quote" },
    ...(showScenarios ? [{ href: "/scenarios", label: "Scenarios" }] : []),
  ];

  return (
    <header className={styles.header}>
      <nav aria-label="Main" className={styles.nav}>
        <ul className={styles.list}>
          {links.map(({ href, label }) => (
            <li key={href}>
              <Link
                href={href}
                className={styles.link}
                aria-current={pathname === href ? "page" : undefined}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
