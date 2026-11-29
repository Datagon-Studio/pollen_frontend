export const CLIENT_PAGES = [
  { id: "dashboard", href: "/", label: "Dashboard" },
  { id: "members", href: "/members", label: "Members" },
  { id: "funds", href: "/funds", label: "Funds" },
  { id: "contributions", href: "/contributions", label: "Contributions" },
  { id: "expenses", href: "/expenses", label: "Expenses" },
  { id: "settlements", href: "/settlements", label: "Settlements" },
  { id: "public-settings", href: "/public-settings", label: "Public settings" },
  { id: "reports", href: "/reports", label: "Reports" },
  { id: "activity", href: "/activity", label: "Activity" },
  { id: "settings", href: "/settings", label: "Settings" },
] as const;

export type ClientPageId = (typeof CLIENT_PAGES)[number]["id"];

export function defaultPagesForRole(role: string | null): ClientPageId[] {
  if (role === "admin" || role === "superadmin") return CLIENT_PAGES.map((page) => page.id);
  if (role === "officer") {
    return [
      "dashboard",
      "members",
      "funds",
      "contributions",
      "expenses",
      "settlements",
      "reports",
      "activity",
    ];
  }
  if (role === "collector" || role === "officer") {
    return ["dashboard", "members", "contributions", "expenses"];
  }
  return CLIENT_PAGES.map((page) => page.id);
}

export function pageIdForPath(pathname: string): ClientPageId | null {
  if (pathname === "/") return "dashboard";
  const match = CLIENT_PAGES.find((page) => page.href !== "/" && pathname.startsWith(page.href));
  return match?.id ?? null;
}
