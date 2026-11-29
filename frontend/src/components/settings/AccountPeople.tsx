import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataTable, type Column } from "@/components/ui/data-table";
import { TablePagination } from "@/components/ui/table-pagination";
import { accountApi, type AccountPerson } from "@/services/account.api";
import { useRoles } from "@/hooks/useRoles";
import { usePagination } from "@/hooks/usePagination";
import { CLIENT_PAGES, defaultPagesForRole, type ClientPageId } from "@/lib/client-pages";

const ROLES = [
  { id: "admin", label: "Admin" },
  { id: "officer", label: "Officer" },
  { id: "collector", label: "Collector" },
] as const;

type ClientRole = (typeof ROLES)[number]["id"];

function roleLabel(role: string): string {
  return ROLES.find((item) => item.id === role)?.label ?? role;
}

function pageSummary(person: AccountPerson): string {
  const assigned = (person.pages ?? []).filter((page) =>
    CLIENT_PAGES.some((item) => item.id === page)
  );
  const ids = assigned.length > 0
    ? assigned
    : person.account_role === "admin"
      ? CLIENT_PAGES.map((page) => page.id)
      : [];
  if (ids.length === CLIENT_PAGES.length) return "All pages";
  const labels = CLIENT_PAGES.filter((page) => ids.includes(page.id)).map((page) => page.label);
  return labels.join(", ") || "None";
}

export function AccountPeople() {
  const { accountRole, loading: rolesLoading } = useRoles();
  const [people, setPeople] = useState<AccountPerson[]>([]);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ClientRole>("admin");
  const [pages, setPages] = useState<ClientPageId[]>(defaultPagesForRole("admin"));
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (rolesLoading || accountRole !== "admin") return;
    let cancelled = false;
    accountApi.listPeople()
      .then((access) => {
        if (!cancelled) setPeople(access);
      })
      .catch(() => {
        if (!cancelled) setPeople([]);
      });
    return () => {
      cancelled = true;
    };
  }, [rolesLoading, accountRole]);

  const editPerson = (person: AccountPerson) => {
    const nextRole = ROLES.some((item) => item.id === person.account_role)
      ? (person.account_role as ClientRole)
      : "admin";
    setEditing(true);
    setFullName(person.full_name || "");
    setEmail(person.email);
    setRole(nextRole);
    setPages(
      person.pages?.length
        ? (person.pages.filter((page) => CLIENT_PAGES.some((item) => item.id === page)) as ClientPageId[])
        : defaultPagesForRole(nextRole)
    );
    setError(null);
    setNotice(null);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return people;
    return people.filter((person) => {
      const haystack = [
        person.full_name,
        person.email,
        roleLabel(person.account_role),
        pageSummary(person),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [people, query]);

  const pagination = usePagination(filtered, undefined, query);

  const columns = useMemo<Column<AccountPerson>[]>(() => [
    {
      key: "full_name",
      header: "Name",
      sortValue: (person) => person.full_name || person.email,
      render: (person) => (
        <span className="font-medium text-foreground">{person.full_name || "—"}</span>
      ),
    },
    {
      key: "email",
      header: "Email",
      render: (person) => (
        <span className="text-sm text-muted-foreground">{person.email}</span>
      ),
    },
    {
      key: "account_role",
      header: "Role",
      className: "w-[8rem]",
      sortValue: (person) => roleLabel(person.account_role),
      render: (person) => (
        <span className="inline-flex rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-foreground">
          {roleLabel(person.account_role)}
        </span>
      ),
    },
    {
      key: "pages",
      header: "Can see",
      sortable: false,
      render: (person) => (
        <span className="text-sm text-muted-foreground whitespace-normal">{pageSummary(person)}</span>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "w-20 text-right",
      render: (person) => (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => editPerson(person)}
        >
          Edit
        </Button>
      ),
    },
  ], [saving]);

  const togglePage = (pageId: ClientPageId) => {
    setPages((currentPages) =>
      currentPages.includes(pageId)
        ? currentPages.filter((id) => id !== pageId)
        : [...currentPages, pageId]
    );
  };

  if (rolesLoading || accountRole !== "admin") return null;

  const saveRole = async () => {
    if (!fullName.trim() || !email.includes("@")) {
      setNotice(null);
      setError("Enter a name and a valid email.");
      return;
    }
    if (pages.length === 0) {
      setNotice(null);
      setError("Choose at least one page they can see.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const message = await accountApi.addPerson({
        fullName: fullName.trim(),
        email: email.trim(),
        role,
        pages,
      });
      setNotice(message);
      setPeople(await accountApi.listPeople());
      setEditing(false);
      setFullName("");
      setEmail("");
      setRole("admin");
      setPages(defaultPagesForRole("admin"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add this person");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-8">
      <div ref={formRef} className="max-w-3xl space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="admin-name">Name</Label>
            <Input
              id="admin-name"
              value={fullName}
              disabled={saving}
              onChange={(e) => setFullName(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="admin-email">Email</Label>
            <Input
              id="admin-email"
              type="email"
              value={email}
              disabled={saving}
              onChange={(e) => {
                setEmail(e.target.value);
                setEditing(false);
              }}
            />
          </div>
        </div>

        <div className="space-y-2 sm:max-w-xs">
          <Label htmlFor="admin-role">Role</Label>
          <select
            id="admin-role"
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={role}
            disabled={saving}
            onChange={(e) => {
              const next = e.target.value as ClientRole;
              setRole(next);
              setPages(defaultPagesForRole(next));
            }}
          >
            {ROLES.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </div>

        <fieldset className="rounded-md border px-3 py-2">
          <legend className="px-1 text-sm font-medium">Can see</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
            {CLIENT_PAGES.map((page) => (
              <label key={page.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={pages.includes(page.id)}
                  disabled={saving}
                  onChange={() => togglePage(page.id)}
                />
                {page.label}
              </label>
            ))}
          </div>
        </fieldset>

        {error && <p className="text-sm text-destructive">{error}</p>}
        {notice && <p className="text-sm text-muted-foreground">{notice}</p>}

        <Button disabled={saving} onClick={() => void saveRole()}>
          {saving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </>
          ) : (
            editing ? "Save changes" : "Add person"
          )}
        </Button>
      </div>

      <div className="space-y-3">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search admins"
            className="pl-9"
          />
        </div>
        <DataTable
          columns={columns}
          data={pagination.paginatedItems}
          emptyMessage={query.trim() ? "No admins match that search" : "No admins yet"}
          rowClassName={(person) =>
            editing && person.email.toLowerCase() === email.trim().toLowerCase()
              ? "bg-secondary/40"
              : ""
          }
        />
        <TablePagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          rangeStart={pagination.rangeStart}
          rangeEnd={pagination.rangeEnd}
          onPageChange={pagination.setPage}
        />
      </div>
    </section>
  );
}
