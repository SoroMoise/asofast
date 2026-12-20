import Link from "next/link";

import { cn } from "@/lib/utils";
import type { StorePlatform } from "@/types";

/**
 * Onglets de la page projet: la fiche (page existante) et les prix Play. Rien
 * pour un projet App Store: les prix ne se gèrent ici que sur Google Play.
 */
export function ProjectTabs({
  projectId,
  store,
  active,
}: {
  projectId: string;
  store: StorePlatform;
  active: "listing" | "prices";
}) {
  if (store !== "playstore") return null;
  const tabs = [
    { key: "listing", label: "Listing", href: `/projects/${projectId}` },
    { key: "prices", label: "Prices", href: `/projects/${projectId}/prices` },
  ] as const;
  return (
    <nav aria-label="Project sections" className="flex gap-1 border-b pb-2">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={active === tab.key ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            active === tab.key
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
