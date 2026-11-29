import { Fragment, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { AppLayout } from "@/components/layout/AppLayout";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { Loader2, Search } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { useAccount } from "@/hooks/useAccount";
import { useAuth } from "@/hooks/useAuth";
import { usePagination } from "@/hooks/usePagination";
import { auditApi, AuditLog } from "@/services/audit.api";
import { useToast } from "@/hooks/use-toast";

const ACTION_LABELS: Record<string, string> = {
  LOGIN: "Login",
  LOGOUT: "Logout",
  LOGIN_FAILED: "Login failed",
  PAYMENT_INITIALIZED: "Payment started",
  PAYMENT_VERIFIED: "Payment verified",
  PAYMENT_RECORDED: "Contribution recorded",
  PAYMENT_RECORDING_FAILED: "Recording failed",
  PAYMENT_FAILED: "Payment failed",
  CONTRIBUTION_CREATED: "Contribution created",
  CONTRIBUTION_CONFIRMED: "Contribution confirmed",
  CONTRIBUTION_REJECTED: "Contribution rejected",
  CONTRIBUTION_REVERSED: "Contribution reversed",
  CONTRIBUTION_DELETED: "Contribution deleted",
  MEMBER_CREATED: "Member added",
  MEMBER_DELETED: "Member removed",
  OTP_SENT: "Login code sent",
  OTP_VERIFIED: "Login code verified",
  SETTLEMENT_REQUEST_CREATED: "Settlement request created",
  SETTLEMENT_REQUEST_STATUS: "Settlement request updated",
};

const DETAIL_LABELS: Record<string, string> = {
  method: "Method",
  path: "Path",
  status_code: "Status code",
  full_name: "Name",
  fullName: "Name",
  member_name: "Member",
  member_id: "Member ID",
  contributor_name: "Contributor",
  email: "Email",
  role: "Role",
  amount: "Amount",
  fund_id: "Fund ID",
  fund_name: "Fund",
  payment_reference: "Payment reference",
  account_name: "Account",
  request_note: "Note",
  reason: "Reason",
};

function actionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  return action
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function statusVariant(status: AuditLog["status"]) {
  if (status === "success") return "default";
  if (status === "failed") return "secondary";
  return "destructive";
}

function detailEntries(log: AuditLog): Array<[string, string]> {
  const details = log.action_details;
  if (!details) return [];
  const hidden = new Set(["method", "path", "status_code"]);
  if (details.fund_name) hidden.add("fund_id");
  if (details.member_name) hidden.add("member_id");
  if (details.member_name && details.contributor_name === details.member_name) {
    hidden.add("contributor_name");
  }
  return Object.entries(details)
    .filter(([key, value]) => !hidden.has(key) && value != null && value !== "")
    .map(([key, value]) => {
      const label = DETAIL_LABELS[key] || key.replace(/_/g, " ");
      const text = typeof value === "number" && key === "amount" ? `GHS ${value}` : String(value);
      return [label, text] as [string, string];
    });
}

function actorLabel(log: AuditLog): string {
  return log.actor_name?.trim() || log.actor_email || "System";
}

export default function ActivityPage() {
  const { user } = useAuth();
  const { account } = useAccount(user?.id);
  const { toast } = useToast();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (!account?.account_id) return;

    setLoading(true);
    auditApi
      .getByAccount(account.account_id, {
        limit: 500,
        category: category === "all" ? undefined : (category as AuditLog["action_category"]),
      })
      .then(setLogs)
      .catch((error) => {
        toast({
          title: "Error",
          description: error instanceof Error ? error.message : "Failed to load the audit log",
          variant: "destructive",
        });
      })
      .finally(() => setLoading(false));
  }, [account?.account_id, category]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return logs;
    return logs.filter((log) => {
      const haystack = [
        actionLabel(log.action_type),
        log.action_type,
        log.action_category,
        log.status,
        actorLabel(log),
        log.actor_email,
        log.entity_type,
        log.entity_id,
        log.error_message,
        log.ip_address || "",
        ...detailEntries(log).flat(),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [logs, query]);

  const pagination = usePagination(filtered, undefined, `${category}:${query}`);
  const paymentFailures = logs.filter((log) => log.action_type === "PAYMENT_RECORDING_FAILED").length;

  return (
    <AppLayout>
      <PageHeader
        title="Audit log"
        description="System-wide activity. Login, logout, and every change."
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search actor, action, or detail"
            className="pl-9"
          />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Filter" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border">
            <SelectItem value="all">All events</SelectItem>
            <SelectItem value="PAYMENT">Payments</SelectItem>
            <SelectItem value="CONTRIBUTION">Contributions</SelectItem>
            <SelectItem value="MEMBER">Members</SelectItem>
            <SelectItem value="FUND">Funds</SelectItem>
            <SelectItem value="EXPENSE">Expenses</SelectItem>
            <SelectItem value="ACCOUNT">Account</SelectItem>
            <SelectItem value="AUTH">Sign-in</SelectItem>
            <SelectItem value="SYSTEM">System</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {paymentFailures > 0 && (
        <div className="bg-destructive/5 border border-destructive/30 rounded-lg p-4 mb-4">
          <p className="font-medium text-foreground">
            {paymentFailures} payment recording failure{paymentFailures === 1 ? "" : "s"}
          </p>
          <p className="text-sm text-muted-foreground mt-1">
            These payments may have succeeded on Paystack but were not saved. Open the row for the reference.
          </p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center min-h-[300px]">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-card border border-border rounded-lg p-8">
          <EmptyState
            illustration="empty-mailbox"
            description={query.trim() ? "No events match that search." : "No audit events yet."}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="bg-secondary/50 hover:bg-secondary/50">
                  <TableHead>When</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>IP</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Target</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagination.paginatedItems.map((log) => {
                  const open = openId === log.audit_id;
                  const details = detailEntries(log);
                  return (
                    <Fragment key={log.audit_id}>
                      <TableRow
                        className="cursor-pointer"
                        onClick={() => setOpenId(open ? null : log.audit_id)}
                      >
                        <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                          {format(new Date(log.created_at), "MMM d, yyyy h:mm a")}
                        </TableCell>
                        <TableCell>
                          <p className="font-medium text-foreground">{actorLabel(log)}</p>
                          {log.actor_email && log.actor_name && (
                            <p className="text-xs text-muted-foreground">{log.actor_email}</p>
                          )}
                        </TableCell>
                        <TableCell className="font-medium">{actionLabel(log.action_type)}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{log.action_category}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs whitespace-nowrap">
                          {log.ip_address || "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusVariant(log.status)}>{log.status}</Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {log.entity_type || "—"}
                          {log.entity_id ? (
                            <span className="block font-mono text-xs">{log.entity_id}</span>
                          ) : null}
                        </TableCell>
                      </TableRow>
                      {open && (
                        <TableRow className="bg-secondary/20 hover:bg-secondary/20">
                          <TableCell colSpan={7} className="p-4">
                            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                              <div>
                                <dt className="text-xs uppercase tracking-wide text-muted-foreground">Event</dt>
                                <dd className="font-mono text-xs">{log.action_type}</dd>
                              </div>
                              <div>
                                <dt className="text-xs uppercase tracking-wide text-muted-foreground">IP address</dt>
                                <dd className="text-sm">{log.ip_address || "—"}</dd>
                              </div>
                              <div>
                                <dt className="text-xs uppercase tracking-wide text-muted-foreground">Browser</dt>
                                <dd className="text-sm break-all">{log.user_agent || "—"}</dd>
                              </div>
                              {typeof log.action_details?.method === "string" && (
                                <div>
                                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Request</dt>
                                  <dd className="font-mono text-xs">
                                    {String(log.action_details.method)} {String(log.action_details.path || "")}
                                  </dd>
                                </div>
                              )}
                              {details.map(([label, value]) => (
                                <div key={label}>
                                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
                                  <dd className="text-sm break-all">{value}</dd>
                                </div>
                              ))}
                              {log.error_message && (
                                <div className="sm:col-span-2">
                                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Error</dt>
                                  <dd className="text-sm text-destructive">{log.error_message}</dd>
                                </div>
                              )}
                            </dl>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <TablePagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            totalItems={pagination.totalItems}
            rangeStart={pagination.rangeStart}
            rangeEnd={pagination.rangeEnd}
            onPageChange={pagination.setPage}
          />
        </div>
      )}
    </AppLayout>
  );
}
