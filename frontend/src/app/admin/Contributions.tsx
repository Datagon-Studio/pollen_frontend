import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, Column, SortDirection } from "@/components/ui/data-table";
import { TablePagination } from "@/components/ui/table-pagination";
import { usePagination } from "@/hooks/usePagination";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HandCoins, Search, Download, MoreHorizontal, Check, X, FolderOpen, Monitor, User, Trash2, Clock, RotateCcw, CalendarIcon } from "lucide-react";
import { format, startOfDay, endOfDay, isWithinInterval } from "date-fns";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { RecordContributionModal } from "@/components/modals/RecordContributionModal";
import { EditContributionModal } from "@/components/modals/EditContributionModal";
import { DeleteContributionModal } from "@/components/modals/DeleteContributionModal";
import { ReverseContributionModal } from "@/components/modals/ReverseContributionModal";
import { contributionApi, ContributionWithDetails } from "@/services/contribution.api";
import { useAccount } from "@/hooks/useAccount";
import { useAuth } from "@/hooks/useAuth";
import { useRoles } from "@/hooks/useRoles";
import { configApi } from "@/services/config.api";
import { useToast } from "@/hooks/use-toast";
import { StatCard } from "@/components/ui/stat-card";
import {
  managerApi,
  ManagerContribution,
  ManagerFund,
} from "@/services/manager.api";
import { sortByColumn } from "@/lib/table-sort";

// Simple cache with TTL
const cache = {
  contributions: null as ManagerContribution[] | null,
  contributionsTimestamp: 0,
  funds: null as ManagerFund[] | null,
  fundsTimestamp: 0,
  CACHE_TTL: 5 * 60 * 1000, // 5 minutes
};

interface ContributionRow {
  contribution_id: string;
  dateReceived: string;
  dateValue: Date;
  memberName: string;
  accountName: string;
  accountId: string;
  fundName: string;
  fundId: string;
  amount: string;
  amountValue: number;
  channel: "offline" | "online";
  paymentMethod: string | null;
  status: "pending" | "confirmed" | "failed" | "reversed" | "pledge";
  comment: string;
  paymentReference: string | null;
}

function contributionSortValue(row: ContributionRow, column: string) {
  switch (column) {
    case "dateReceived":
      return row.dateValue;
    case "memberName":
      return row.memberName;
    case "accountName":
      return row.accountName;
    case "fundName":
      return row.fundName;
    case "amount":
      return row.amountValue;
    case "comment":
      return row.comment;
    case "channel":
      return row.paymentMethod || (row.channel === "online" ? "Online" : "Offline");
    case "status":
      return row.status;
    default:
      return "";
  }
}

// Columns will be defined inside component to access handlers

export default function Contributions() {
  const { user } = useAuth();
  const { account } = useAccount(user?.id);
  const { isOfficer } = useRoles();
  const { toast } = useToast();
  const [contributions, setContributions] = useState<ManagerContribution[]>([]);
  const [funds, setFunds] = useState<ManagerFund[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("all");
  const [fundFilter, setFundFilter] = useState("all");
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [endDate, setEndDate] = useState<Date | undefined>(undefined);
  const [showRecordContribution, setShowRecordContribution] = useState(false);
  const [editingContribution, setEditingContribution] = useState<ContributionWithDetails | null>(null);
  const [deletingContribution, setDeletingContribution] = useState<ContributionWithDetails | null>(null);
  const [reversingContribution, setReversingContribution] = useState<ContributionWithDetails | null>(null);
  const [sortColumn, setSortColumn] = useState<string | null>("dateReceived");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const abortControllerRef = useRef<AbortController | null>(null);
  const [currencyCode, setCurrencyCode] = useState<string>("GHS");

  const formatAmount = useCallback((amount: number) => {
    const prefix = `${currencyCode} `;
    return `${prefix}${amount.toFixed(2)}`;
  }, [currencyCode]);

  // Load contributions with caching — always fetch the full list; tabs filter client-side.
  const loadContributions = useCallback(async (forceRefresh = false) => {
    const now = Date.now();
    
    if (!forceRefresh && cache.contributions && (now - cache.contributionsTimestamp) < cache.CACHE_TTL) {
      setContributions(cache.contributions);
      setLoading(false);
      return;
    }
    
    try {
      if (!forceRefresh) setLoading(true);
      
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();
      
      const data = await managerApi.getContributions();
      setContributions(data);
      cache.contributions = data;
      cache.contributionsTimestamp = now;
    } catch (error: any) {
      if (error.name === 'AbortError') return;
      toast({
        title: "Error",
        description: "Failed to load contributions",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  // Load funds with caching
  const loadFunds = useCallback(async (forceRefresh = false) => {
    const now = Date.now();
    
    // Use cache if valid and not forcing refresh
    if (!forceRefresh && cache.funds && (now - cache.fundsTimestamp) < cache.CACHE_TTL) {
      setFunds(cache.funds);
      return;
    }
    
    try {
      const data = await managerApi.getFunds();
      if (Array.isArray(data)) {
        setFunds(data);
        cache.funds = data;
        cache.fundsTimestamp = now;
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Failed to load funds";
      toast({
        title: "Error",
        description: errorMessage,
        variant: "destructive",
      });
    }
  }, [toast]);

  useEffect(() => {
    if (user?.id) {
      loadContributions();
      configApi.getMyConfig()
        .then((cfg) => setCurrencyCode(cfg.currency_code || "GHS"))
        .catch(() => setCurrencyCode("GHS"));
    }
  }, [user?.id, account?.account_id, loadContributions]);

  useEffect(() => {
    if (user?.id) {
      loadFunds();
    }
  }, [user?.id, loadFunds]);

  // Optimistic update handlers
  const handleConfirm = useCallback(async (id: string) => {
    const contribution = contributions.find(c => c.contribution_id === id);
    if (!contribution) return;

    const previousContributions = [...contributions];
    setContributions(prev => prev.map(c => 
      c.contribution_id === id ? { ...c, status: 'confirmed' as const } : c
    ));

    try {
      const response = await contributionApi.confirm(id);
      if (response.success) {
        cache.contributions = null;
        cache.contributionsTimestamp = 0;
        await loadContributions(true);
        setActiveTab("all");
        toast({
          title: "Confirmed",
          description: `${contribution.member_name || "Contribution"} of ${formatAmount(contribution.amount)} has been confirmed.`,
        });
      } else {
        setContributions(previousContributions);
        throw new Error(response.error || "Failed to confirm contribution");
      }
    } catch (error) {
      setContributions(previousContributions);
      const errorMessage = error instanceof Error ? error.message : "Failed to confirm contribution";
      toast({
        title: "Error",
        description: errorMessage,
        variant: "destructive",
      });
    }
  }, [contributions, loadContributions, toast, formatAmount]);

  const handleReject = useCallback(async (id: string) => {
    const contribution = contributions.find(c => c.contribution_id === id);
    if (!contribution) return;

    // Optimistic update
    const previousContributions = [...contributions];
    setContributions(prev => prev.map(c => 
      c.contribution_id === id ? { ...c, status: 'failed' as const } : c
    ));

    try {
      const response = await contributionApi.reject(id);
      if (response.success) {
        cache.contributions = null;
        cache.contributionsTimestamp = 0;
        await loadContributions(true);
      } else {
        // Rollback on error
        setContributions(previousContributions);
        throw new Error(response.error || "Failed to reject contribution");
      }
    } catch (error) {
      // Rollback on error
      setContributions(previousContributions);
      const errorMessage = error instanceof Error ? error.message : "Failed to reject contribution";
      toast({
        title: "Error",
        description: errorMessage,
        variant: "destructive",
      });
    }
  }, [contributions, loadContributions, toast]);

  const handleViewDetails = useCallback((id: string) => {
    const contribution = contributions.find(c => c.contribution_id === id);
    if (contribution) {
      toast({
        title: "Contribution Details",
        description: (
          <div className="space-y-1 text-sm">
            <p><strong>Member:</strong> {contribution.member_name || "Anonymous"}</p>
            <p><strong>Fund:</strong> {contribution.fund_name}</p>
            <p><strong>Amount:</strong> {formatAmount(contribution.amount)}</p>
            <p><strong>Payment Method:</strong> {contribution.payment_method || contribution.channel}</p>
            <p><strong>Date:</strong> {format(new Date(contribution.date_received), "PPP")}</p>
            {contribution.comment && <p><strong>Comment:</strong> {contribution.comment}</p>}
            {contribution.payment_reference && <p><strong>Reference:</strong> {contribution.payment_reference}</p>}
            {contribution.reversal_reason && <p><strong>Reversal reason:</strong> {contribution.reversal_reason}</p>}
            {contribution.reversed_at && <p><strong>Reversed:</strong> {format(new Date(contribution.reversed_at), "PPP")}</p>}
          </div>
        ),
      });
    }
  }, [contributions, formatAmount, toast]);

  const handleEdit = useCallback((id: string) => {
    const contribution = contributions.find(c => c.contribution_id === id);
    if (contribution) {
      setEditingContribution(contribution);
    }
  }, [contributions]);

  const handleDelete = useCallback((id: string) => {
    const contribution = contributions.find(c => c.contribution_id === id);
    if (contribution) {
      setDeletingContribution(contribution);
    }
  }, [contributions]);

  const handleReverse = useCallback((id: string) => {
    const contribution = contributions.find(c => c.contribution_id === id);
    if (contribution) {
      setReversingContribution(contribution);
    }
  }, [contributions]);

  const handleSort = (column: string, direction: SortDirection) => {
    setSortColumn(direction ? column : null);
    setSortDirection(direction);
  };

  // Define columns inside component to access handlers
  const columns = useMemo(() => [
    {
      key: "dateReceived",
      header: "Date Received",
      className: "text-muted-foreground",
      sortable: true,
    },
    {
      key: "memberName",
      header: "Member",
      sortable: true,
      render: (item: ContributionRow) => (
        <span className="font-medium text-foreground">{item.memberName}</span>
      ),
    },
    {
      key: "fundName",
      header: "Fund",
      sortable: true,
    },
    {
      key: "amount",
      header: "Amount",
      className: "text-right font-semibold",
      sortable: true,
    },
    {
      key: "comment",
      header: "Comment",
      render: (item: ContributionRow) => (
        <span className="block min-w-[12rem] max-w-[24rem] whitespace-normal break-words text-sm text-foreground">
          {item.comment || "—"}
        </span>
      ),
    },
    {
      key: "channel",
      header: "Payment Method",
      render: (item: ContributionRow) => (
        <div className="flex items-center gap-1.5">
          {item.paymentMethod ? (
            <span className="text-xs font-medium text-foreground">{item.paymentMethod}</span>
          ) : item.channel === "online" ? (
            <>
              <Monitor className="h-3.5 w-3.5 text-success" />
              <span className="text-xs text-success">Online</span>
            </>
          ) : (
            <>
              <User className="h-3.5 w-3.5 text-amber" />
              <span className="text-xs text-amber">Offline</span>
            </>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (item: ContributionRow) => {
        const badgeStatus =
          item.status === "confirmed"
            ? "confirmed"
            : item.status === "reversed"
              ? "reversed"
              : item.status === "pending" || item.status === "pledge"
                ? "pending"
                : "rejected";
        return <StatusBadge status={badgeStatus} />;
      },
    },
    {
      key: "actions",
      header: "",
      className: "w-12",
      render: (item: ContributionRow) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="bg-card border-border">
            <DropdownMenuItem onClick={() => handleViewDetails(item.contribution_id)}>
              View Details
            </DropdownMenuItem>
            {!isOfficer && item.accountId === account?.account_id && item.status === "pending" && (
              <>
                <DropdownMenuItem 
                  className="text-success"
                  onClick={() => handleConfirm(item.contribution_id)}
                >
                  <Check className="h-4 w-4 mr-2" />
                  Confirm
                </DropdownMenuItem>
                <DropdownMenuItem 
                  className="text-destructive"
                  onClick={() => handleReject(item.contribution_id)}
                >
                  <X className="h-4 w-4 mr-2" />
                  Reject
                </DropdownMenuItem>
              </>
            )}
            {!isOfficer && item.accountId === account?.account_id && (
              <>
                <DropdownMenuItem onClick={() => handleEdit(item.contribution_id)}>
                  Edit
                </DropdownMenuItem>
                {item.status === "confirmed" && (
                  <DropdownMenuItem onClick={() => handleReverse(item.contribution_id)}>
                    <RotateCcw className="h-4 w-4 mr-2" />
                    Reverse
                  </DropdownMenuItem>
                )}
                {(item.status === "pending" || item.status === "failed" || item.status === "pledge") && (
                  <DropdownMenuItem
                    className="text-destructive"
                    onClick={() => handleDelete(item.contribution_id)}
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ], [account?.account_id, handleViewDetails, handleConfirm, handleReject, handleEdit, handleDelete, handleReverse, isOfficer]);

  const contributionRows: ContributionRow[] = useMemo(() => {
    if (!contributions || contributions.length === 0) return [];
    
    return contributions.map((c) => {
      const dateValue = c.date_received ? new Date(c.date_received) : new Date();
      return {
        contribution_id: c.contribution_id,
        dateReceived: format(dateValue, "MMM d, yyyy"),
        dateValue: dateValue,
        memberName: c.member_name || "Anonymous",
        accountName: c.account_name,
        accountId: c.account_id,
        fundName: c.fund_name || "",
        fundId: c.fund_id,
        amount: formatAmount(c.amount),
        amountValue: c.amount || 0,
        channel: c.channel,
        paymentMethod: c.payment_method,
        status: c.status,
        comment: c.comment || "",
        paymentReference: c.payment_reference,
      };
    });
  }, [contributions, formatAmount]);

  const filteredContributions = useMemo(() => {
    if (!contributionRows || contributionRows.length === 0) return [];
    
    const filtered = contributionRows.filter((c) => {
      const matchesSearch =
        c.memberName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.fundName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.accountName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (c.comment || "").toLowerCase().includes(searchQuery.toLowerCase());
      const matchesTab =
        activeTab === "all" ||
        (activeTab === "pending" && c.status === "pending") ||
        (activeTab === "confirmed" && c.status === "confirmed");
      const matchesFund = fundFilter === "all" || c.fundId === fundFilter;

      let matchesDate = true;
      if (startDate || endDate) {
        let rangeStart = startDate ? startOfDay(startDate) : new Date(0);
        let rangeEnd = endDate ? endOfDay(endDate) : new Date(8640000000000000);
        if (rangeStart > rangeEnd) {
          [rangeStart, rangeEnd] = [rangeEnd, rangeStart];
        }
        matchesDate = isWithinInterval(c.dateValue, {
          start: rangeStart,
          end: rangeEnd,
        });
      }

      return matchesSearch && matchesTab && matchesFund && matchesDate;
    });

    // Apply sorting
    if (sortColumn && sortDirection && filtered.length > 0) {
      return sortByColumn(filtered, sortColumn, sortDirection, contributionSortValue);
    }

    return filtered;
  }, [
    contributionRows,
    searchQuery,
    activeTab,
    fundFilter,
    startDate,
    endDate,
    sortColumn,
    sortDirection,
  ]);

  const contributionsPagination = usePagination(
    filteredContributions,
    12,
    `${activeTab}|${searchQuery}|${fundFilter}|${startDate?.toISOString() ?? ""}|${endDate?.toISOString() ?? ""}|${sortColumn}|${sortDirection}`
  );

  const pendingCount = contributions.filter((c) => c.status === "pending").length;
  const confirmedCount = contributions.filter((c) => c.status === "confirmed").length;
  const pendingAmount = contributions
    .filter((c) => c.status === "pending")
    .reduce((sum, c) => sum + c.amount, 0);

  const confirmedContributions = contributions.filter((c) => c.status === "confirmed");
  const paystackPayments = confirmedContributions.filter(
    (c) => c.payment_method === "Paystack"
  );
  const manualPayments = confirmedContributions.filter(
    (c) => c.payment_method !== "Paystack"
  );
  const confirmedAmount = confirmedContributions.reduce((sum, c) => sum + c.amount, 0);
  const paystackAmount = paystackPayments.reduce((sum, c) => sum + c.amount, 0);
  const manualAmount = manualPayments.reduce((sum, c) => sum + c.amount, 0);

  const fundOptions = [
    { id: "all", fundName: "All Funds" },
    ...funds.map((f) => ({
      id: f.fund_id,
      fundName: f.fund_name,
    })),
  ];

  const handleExportToExcel = () => {
    try {
      if (!startDate && !endDate) {
        throw new Error("Select a From/To date range before exporting");
      }

      // Export only rows in the selected date range (and current filters).
      const exportData = filteredContributions.map((contribution) => ({
        "Date Received": contribution.dateReceived,
        Member: contribution.memberName,
        Fund: contribution.fundName,
        Amount: contribution.amountValue.toFixed(2),
        Comment: contribution.comment || "—",
        "Payment Method": contribution.paymentMethod || contribution.channel,
        Status: contribution.status,
        "Payment Reference": contribution.paymentReference || "—",
      }));

      if (exportData.length === 0) {
        throw new Error("No contributions in the selected date range");
      }

      const headers = Object.keys(exportData[0]);
      const escapeValue = (value: unknown) => {
        const str = String(value ?? "");
        const escaped = str.replace(/"/g, '""');
        return `"${escaped}"`;
      };

      const rangeLabel = [
        startDate ? format(startDate, "yyyy-MM-dd") : "start",
        endDate ? format(endDate, "yyyy-MM-dd") : "end",
      ].join("_to_");

      const csvRows = [
        `Currency,${currencyCode}`,
        `Date range,${startDate ? format(startDate, "yyyy-MM-dd") : "—"},${endDate ? format(endDate, "yyyy-MM-dd") : "—"}`,
        headers.join(","),
        ...exportData.map((row) =>
          headers
            .map((header) =>
              header === "Amount" ? row.Amount : escapeValue(row[header as keyof typeof row])
            )
            .join(",")
        ),
      ];

      const csvContent = csvRows.join("\r\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;
      link.setAttribute(
        "download",
        `contributions_${rangeLabel}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast({
        title: "Export Successful",
        description: `Exported ${exportData.length} contributions for ${rangeLabel.replace(/_/g, " ")}`,
      });
    } catch (error) {
      toast({
        title: "Export Failed",
        description:
          error instanceof Error ? error.message : "Failed to export contributions",
        variant: "destructive",
      });
    }
  };

  return (
    <AppLayout>
      <PageHeader
        title="Contributions"
        description={isOfficer
          ? "View contributions across your assigned accounts."
          : "Contributions across all managed accounts. Actions apply to the current account."}
        actions={
          <div className="flex gap-2">
            <Button 
              variant="outline" 
              size="sm" 
              onClick={handleExportToExcel}
              disabled={(!startDate && !endDate) || filteredContributions.length === 0}
              title={
                !startDate && !endDate
                  ? "Select a From/To date range to export"
                  : undefined
              }
            >
              <Download className="h-4 w-4 mr-2" />
              Export Excel
            </Button>
            {!isOfficer && (
              <Button size="sm" onClick={() => setShowRecordContribution(true)}>
                <HandCoins className="h-4 w-4 mr-2" />
                Record Contribution
              </Button>
            )}
          </div>
        }
      />

      {/* Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard
          title="Total Confirmed"
          value={loading ? "..." : formatAmount(confirmedAmount)}
          subtitle={`${confirmedCount} confirmed payment${confirmedCount === 1 ? "" : "s"}`}
          icon={HandCoins}
          accentBorder
        />
        <StatCard
          title="Pending"
          value={loading ? "..." : formatAmount(pendingAmount)}
          subtitle={`${pendingCount} awaiting confirmation`}
          icon={Clock}
          accentBorder
        />
        <StatCard
          title="Paystack Payments"
          value={loading ? "..." : formatAmount(paystackAmount)}
          subtitle={`${paystackPayments.length} confirmed payment${paystackPayments.length === 1 ? "" : "s"}`}
          icon={Monitor}
          accentBorder
        />
        <StatCard
          title="Manual Payments"
          value={loading ? "..." : formatAmount(manualAmount)}
          subtitle={`${manualPayments.length} confirmed payment${manualPayments.length === 1 ? "" : "s"}`}
          icon={User}
          accentBorder
        />
      </div>

      {/* Pending Alert */}
      {pendingCount > 0 && (
        <div className="bg-amber/5 border border-amber/30 rounded-lg p-4 mb-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-foreground">
                {pendingCount} contributions awaiting confirmation
              </p>
              <p className="text-sm text-muted-foreground">
                Total pending: {formatAmount(pendingAmount)}
              </p>
            </div>
            <Button 
              variant="outline" 
              size="sm" 
              className="border-amber text-amber hover:bg-amber/10"
              onClick={() => setActiveTab("pending")}
            >
              Review All
            </Button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <TabsList className="bg-secondary">
            <TabsTrigger value="all">
              All ({contributions.length})
            </TabsTrigger>
            <TabsTrigger value="pending" className="data-[state=active]:text-amber">
              Pending ({pendingCount})
            </TabsTrigger>
            <TabsTrigger value="confirmed">
              Confirmed ({confirmedCount})
            </TabsTrigger>
          </TabsList>

          <div className="flex flex-wrap items-center gap-2">
            <Select value={fundFilter} onValueChange={setFundFilter}>
              <SelectTrigger className="h-9 w-[160px]">
                <FolderOpen className="h-4 w-4 mr-2 shrink-0" />
                <SelectValue placeholder={funds.length > 0 ? "Filter by fund" : "Loading funds..."} />
              </SelectTrigger>
              <SelectContent className="bg-card border-border">
                {fundOptions.length > 0 ? (
                  fundOptions.map((fund) => (
                    <SelectItem key={fund.id} value={fund.id}>
                      {fund.fundName}
                    </SelectItem>
                  ))
                ) : (
                  <SelectItem value="no-funds" disabled>
                    No funds available
                  </SelectItem>
                )}
              </SelectContent>
            </Select>

            <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-1">
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 font-normal text-muted-foreground hover:text-foreground"
                  >
                    <CalendarIcon className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                    {startDate ? format(startDate, "MMM d, yyyy") : "From"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0 bg-card border-border" align="start">
                  <Calendar
                    mode="single"
                    selected={startDate}
                    onSelect={(date) => setStartDate(date ? startOfDay(date) : undefined)}
                    initialFocus
                    className="p-3 pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
              <span className="text-xs text-muted-foreground">–</span>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 font-normal text-muted-foreground hover:text-foreground"
                  >
                    {endDate ? format(endDate, "MMM d, yyyy") : "To"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0 bg-card border-border" align="start">
                  <Calendar
                    mode="single"
                    selected={endDate}
                    onSelect={(date) => setEndDate(date ? startOfDay(date) : undefined)}
                    initialFocus
                    className="p-3 pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
              {(startDate || endDate) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStartDate(undefined);
                    setEndDate(undefined);
                  }}
                  className="h-7 w-7 p-0 text-muted-foreground"
                  aria-label="Clear date range"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>

            <div className="relative w-[200px] sm:w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 pl-9"
              />
            </div>
          </div>
        </div>
      </Tabs>

      {loading ? (
        <div className="text-center py-8 text-muted-foreground">Loading contributions...</div>
      ) : (
        <>
          <DataTable
            columns={columns as any}
            data={contributionsPagination.paginatedItems as any}
            rowClassName={(item: any) =>
              item.status === "pending" ? "border-l-2 border-l-amber" : ""
            }
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={handleSort}
          />
          <TablePagination
            page={contributionsPagination.page}
            totalPages={contributionsPagination.totalPages}
            totalItems={contributionsPagination.totalItems}
            rangeStart={contributionsPagination.rangeStart}
            rangeEnd={contributionsPagination.rangeEnd}
            onPageChange={contributionsPagination.setPage}
          />
        </>
      )}

      {!isOfficer && (
        <>
          <RecordContributionModal
            open={showRecordContribution}
            onOpenChange={setShowRecordContribution}
            onSuccess={() => {
              cache.contributions = null;
              cache.contributionsTimestamp = 0;
              loadContributions(true);
              loadFunds(true);
            }}
          />

          <EditContributionModal
            open={!!editingContribution}
            onOpenChange={(open) => !open && setEditingContribution(null)}
            contribution={editingContribution}
            onSuccess={() => {
              cache.contributions = null;
              loadContributions(true);
              setEditingContribution(null);
            }}
          />

          <DeleteContributionModal
            open={!!deletingContribution}
            onOpenChange={(open) => !open && setDeletingContribution(null)}
            contribution={deletingContribution}
            amountLabel={deletingContribution ? formatAmount(deletingContribution.amount) : undefined}
            onSuccess={() => {
              cache.contributions = null;
              loadContributions(true);
              setDeletingContribution(null);
            }}
          />

          <ReverseContributionModal
            open={!!reversingContribution}
            onOpenChange={(open) => !open && setReversingContribution(null)}
            contribution={reversingContribution}
            amountLabel={reversingContribution ? formatAmount(reversingContribution.amount) : ""}
            onSuccess={() => {
              cache.contributions = null;
              loadContributions(true);
              loadFunds(true);
              setReversingContribution(null);
            }}
          />
        </>
      )}
    </AppLayout>
  );
}
