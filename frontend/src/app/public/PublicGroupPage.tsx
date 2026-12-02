import { useState, useEffect, useMemo } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable } from "@/components/ui/data-table";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Progress } from "@/components/ui/progress";
import {
  Wallet,
  Receipt,
  CalendarIcon,
  CheckCircle2,
  Loader2,
  Send,
  Lock,
  Search,
  Filter,
  LogOut,
  Sun,
  Moon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { fundApi, Fund } from "@/services/fund.api";
import {
  contributionApi,
  Contribution,
  ContributionWithDetails,
} from "@/services/contribution.api";
import { expenseApi, Expense } from "@/services/expense.api";
import { useToast } from "@/hooks/use-toast";
import { accountApi, Account } from "@/services/account.api";
import { memberApi } from "@/services/member.api";
import { configApi, ExpenseVisibilityLevel } from "@/services/config.api";
import {
  accountPublicPageApi,
  AccountPublicPage,
} from "@/services/account-public-page.api";
import { getThemeColors, getThemeStyles } from "@/lib/theme-utils";
import { ContributeConfirmationModal } from "@/components/modals/ContributeConfirmationModal";
import { PaystackPaymentModal } from "@/components/modals/PaystackPaymentModal";
import { BrandSymbol } from "@/components/ui/brand";
import { OtpUssdHint } from "@/components/ui/otp-ussd-hint";

const categoryColors: Record<string, string> = {
  Operations: "bg-amber/10 text-amber-dark",
  Events: "bg-gold/20 text-charcoal",
  Utilities: "bg-muted text-muted-foreground",
  Maintenance: "bg-charcoal/10 text-charcoal",
};

const SESSION_DURATION = 5 * 60 * 1000; // 5 minutes in milliseconds
const SESSION_STORAGE_KEY = "public_group_session";

function formatMemberPhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  if (digits.startsWith("233") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("0") && digits.length === 10) return `+233${digits.slice(1)}`;
  return phone;
}

export default function PublicGroupPage() {
  const { accountId: pathAccountId } = useParams<{ accountId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const accountId = pathAccountId || searchParams.get("accountId") || searchParams.get("groupId") || "";
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<Account | null>(null);
  const [publicFunds, setPublicFunds] = useState<Fund[]>([]);
  const [fundStats, setFundStats] = useState<
    Record<string, { totalCollected: number; contributorCount: number }>
  >({});
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [contributions, setContributions] = useState<
    (Contribution | ContributionWithDetails)[]
  >([]);
  const [activeTab, setActiveTab] = useState("funds");
  const [expenseVisibilityLevel, setExpenseVisibilityLevel] =
    useState<ExpenseVisibilityLevel>("summary");
  const [publicPage, setPublicPage] = useState<AccountPublicPage | null>(null);
  const [currencyCode, setCurrencyCode] = useState<string>("GHS");

  // Filter states for contributions
  const [contributionSearch, setContributionSearch] = useState("");
  const [contributionFundFilter, setContributionFundFilter] = useState("all");
  const [contributionStatusFilter, setContributionStatusFilter] =
    useState("all");
  const [contributionStartDate, setContributionStartDate] = useState<
    Date | undefined
  >(undefined);
  const [contributionEndDate, setContributionEndDate] = useState<
    Date | undefined
  >(undefined);

  // Filter states for expenses
  const [expenseSearch, setExpenseSearch] = useState("");
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState("all");

  // OTP verification states
  const [showOtpVerification, setShowOtpVerification] = useState(false);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [phoneUssdCode, setPhoneUssdCode] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [memberName, setMemberName] = useState<string | null>(null);
  const [memberEmail, setMemberEmail] = useState<string | null>(null);
  const [membershipNumber, setMembershipNumber] = useState<string | null>(null);
  const [memberActive, setMemberActive] = useState(true);

  // Contribution/Payment states
  const [selectedFund, setSelectedFund] = useState<Fund | null>(null);
  const [showConfirmationDialog, setShowConfirmationDialog] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  // Session management
  const saveSession = (
    memberId: string,
    memberName: string,
    phone: string,
    email?: string | null,
    membershipNumber?: string | null,
    active?: boolean,
  ) => {
    const sessionData = {
      memberId,
      memberName,
      phone,
      email: email || null,
      membershipNumber: membershipNumber ?? null,
      active: active ?? true,
      accountId: accountId || "",
      expiresAt: Date.now() + SESSION_DURATION,
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessionData));
  };

  const loadSession = () => {
    try {
      const sessionData = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!sessionData) return null;

      const session = JSON.parse(sessionData);

      // Check if session is expired
      if (Date.now() > session.expiresAt) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        return null;
      }

      // Check if session is for the current account
      if (session.accountId !== accountId) {
        return null;
      }

      return session;
    } catch (error) {
      console.error("Error loading session:", error);
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
  };

  const clearSession = () => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setIsVerified(false);
    setMemberId(null);
    setMemberName(null);
    setMemberEmail(null);
    setMembershipNumber(null);
    setMemberActive(true);
    setContributions([]);
    setPhone("");
    setOtp("");
    setOtpSent(false);
  };

  useEffect(() => {
    if (accountId) {
      loadData();

      // Restore session on mount
      const session = loadSession();
      if (session) {
        setMemberId(session.memberId);
        setMemberName(session.memberName);
        setMemberEmail(session.email || null);
        setPhone(session.phone || "");
        setMembershipNumber(session.membershipNumber ?? null);
        setMemberActive(session.active ?? true);
        setIsVerified(true);
        loadMemberData(session.memberId);
        if (session.phone) {
          memberApi
            .getPublicCard(accountId, session.memberId, session.phone)
            .then((card) => {
              if (!card.success || !card.data) return;
              setMemberName(card.data.full_name);
              setMembershipNumber(card.data.membership_number);
              setMemberActive(card.data.active);
              setPhone(card.data.phone);
              saveSession(
                card.data.member_id,
                card.data.full_name,
                card.data.phone,
                session.email || null,
                card.data.membership_number,
                card.data.active,
              );
            })
            .catch(() => {});
        }
      }

      // Check session timeout every 30 seconds (only for public page, not admin)
      const timeoutInterval = setInterval(() => {
        // Only check if we're still on the public page
        if (window.location.pathname.startsWith("/group")) {
          const currentSession = loadSession();
          if (!currentSession && isVerified) {
            clearSession();
            toast({
              title: "Session Expired",
              description:
                "Your session has expired. Please verify again to continue.",
              variant: "destructive",
            });
          }
        }
      }, 30000);

      return () => clearInterval(timeoutInterval);
    }
  }, [accountId, isVerified, toast]);

  // Read tab query parameter and set active tab
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam && ["funds", "contributions", "expenses"].includes(tabParam)) {
      setActiveTab(tabParam);
      // Remove tab from URL after setting it
      const newSearchParams = new URLSearchParams(searchParams);
      newSearchParams.delete("tab");
      setSearchParams(newSearchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams]);

  // Reload fund stats when user verifies (to ensure progress bars are up to date)
  useEffect(() => {
    if (isVerified && publicFunds.length > 0) {
      reloadFundStats();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVerified]);

  // Reload contributions when switching to contributions tab and user is verified
  useEffect(() => {
    if (activeTab === "contributions" && isVerified && memberId) {
      // Check if we just completed a payment and need to force reload
      const paymentCompleted = localStorage.getItem("payment_completed_reload");
      if (paymentCompleted) {
        localStorage.removeItem("payment_completed_reload");
        // Wait a bit longer for webhook to process, then reload
        setTimeout(async () => {
          await loadMemberData(memberId);
          await reloadFundStats();
        }, 2000);
      } else {
        loadMemberData(memberId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, isVerified, memberId]);

  // Switch to funds tab if expenses tab is hidden and user is on expenses tab
  useEffect(() => {
    if (activeTab === "expenses" && expenseVisibilityLevel === "none") {
      setActiveTab("funds");
    }
  }, [expenseVisibilityLevel, activeTab]);

  const loadData = async () => {
    if (!accountId) return;
    try {
      setLoading(true);

      // Parallelize data loading for better performance
      const [
        accountResult,
        fundsResult,
        expensesResult,
        configResult,
        publicPageResult,
      ] = await Promise.allSettled([
        accountApi.getPublic(accountId),
        fundApi.getPublicByAccount(accountId),
        expenseApi.getPublicByAccount(accountId),
        configApi.getPublicConfig(accountId),
        accountPublicPageApi.getPublicPage(accountId),
      ]);

      // Handle account data
      if (accountResult.status === "fulfilled") {
        setAccount(accountResult.value);
      } else {
        console.error("Failed to load account:", accountResult.reason);
        toast({
          title: "Error",
          description: "Group not found",
          variant: "destructive",
        });
        return;
      }

      // Handle funds data
      if (fundsResult.status === "fulfilled") {
        const funds = fundsResult.value;
        setPublicFunds(funds);

        // Fetch stats for each fund
        const statsMap: Record<
          string,
          { totalCollected: number; contributorCount: number }
        > = {};
        await Promise.all(
          funds.map(async (fund) => {
            try {
              const statsResponse = await contributionApi.getFundStats(
                fund.fund_id,
              );
              if (statsResponse.success && statsResponse.data) {
                statsMap[fund.fund_id] = {
                  totalCollected: statsResponse.data.totalCollected || 0,
                  contributorCount: statsResponse.data.contributorCount || 0,
                };
              } else {
                statsMap[fund.fund_id] = {
                  totalCollected: 0,
                  contributorCount: 0,
                };
              }
            } catch (error) {
              console.error(
                `Failed to load stats for fund ${fund.fund_id}:`,
                error,
              );
              statsMap[fund.fund_id] = {
                totalCollected: 0,
                contributorCount: 0,
              };
            }
          }),
        );
        setFundStats(statsMap);

        // Debug: Log fund_goal values
      } else {
        console.error("Failed to load funds:", fundsResult.reason);
      }

      // Handle expenses data
      if (expensesResult.status === "fulfilled") {
        setExpenses(expensesResult.value.filter((e) => e.member_visible));
      } else {
        console.error("Failed to load expenses:", expensesResult.reason);
      }

      // Handle config data
      if (configResult.status === "fulfilled") {
        setExpenseVisibilityLevel(configResult.value.expense_visibility_level);
        setCurrencyCode(configResult.value.currency_code || "GHS");
      } else {
        console.error("Failed to load config:", configResult.reason);
        // Default to 'summary' if config fails to load
        setExpenseVisibilityLevel("summary");
      }

      // Handle public page data
      if (publicPageResult.status === "fulfilled") {
        setPublicPage(publicPageResult.value);
      } else {
        console.error("Failed to load public page:", publicPageResult.reason);
      }
    } catch (error) {
      console.error("[PublicGroupPage] Error loading group:", error);
      const errorMessage =
        error instanceof Error ? error.message : "Group not found";
      toast({
        title: "Error",
        description: errorMessage,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const loadMemberData = async (memberId: string) => {
    try {
      const contributionsData = await contributionApi.getByMember(memberId);
      if (
        contributionsData.error === "This account has been suspended." ||
        contributionsData.error === "This account has been deactivated." ||
        contributionsData.error === "This membership has been suspended."
      ) {
        clearSession();
        toast({
          title: "Cannot continue",
          description: contributionsData.error,
          variant: "destructive",
        });
        return;
      }
      if (contributionsData.success && contributionsData.data) {
        setContributions(contributionsData.data);
      } else {
        setContributions([]);
      }
    } catch (error) {
      console.error("[PublicGroupPage] Failed to load contributions:", error);
      setContributions([]);
    }
  };

  const reloadFundStats = async () => {
    if (!publicFunds.length) return;

    try {
      const statsMap: Record<
        string,
        { totalCollected: number; contributorCount: number }
      > = {};
      await Promise.all(
        publicFunds.map(async (fund) => {
          try {
            const statsResponse = await contributionApi.getFundStats(
              fund.fund_id,
            );
            if (statsResponse.success && statsResponse.data) {
              statsMap[fund.fund_id] = {
                totalCollected: statsResponse.data.totalCollected || 0,
                contributorCount: statsResponse.data.contributorCount || 0,
              };
            } else {
              statsMap[fund.fund_id] = {
                totalCollected: 0,
                contributorCount: 0,
              };
            }
          } catch (error) {
            console.error(
              `Failed to reload stats for fund ${fund.fund_id}:`,
              error,
            );
            statsMap[fund.fund_id] = { totalCollected: 0, contributorCount: 0 };
          }
        }),
      );
      setFundStats(statsMap);
    } catch (error) {
      console.error("[PublicGroupPage] Failed to reload fund stats:", error);
    }
  };

  const handleSendOtp = async () => {
    if (!phone.trim()) {
      toast({
        title: "Error",
        description: "Please enter your phone number",
        variant: "destructive",
      });
      return;
    }

    if (!account?.account_id) {
      toast({
        title: "Error",
        description: "Account information not available",
        variant: "destructive",
      });
      return;
    }

    setSendingOtp(true);
    try {
      const response = await memberApi.sendOTP(phone, account.account_id);
      if (response.success) {
        setOtpSent(true);
        setPhoneUssdCode(response.ussd_code ?? null);
        toast({
          title: "OTP Sent",
          description: `Verification code sent to ${phone}`,
        });
      } else {
        throw new Error(response.error || "Failed to send OTP");
      }
    } catch (error) {
      toast({
        title: "Error",
        description:
          error instanceof Error ? error.message : "Failed to send OTP",
        variant: "destructive",
      });
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otp.trim()) {
      toast({
        title: "Error",
        description: "Please enter the OTP code",
        variant: "destructive",
      });
      return;
    }

    if (!account?.account_id) {
      toast({
        title: "Error",
        description: "Account information not available",
        variant: "destructive",
      });
      return;
    }

    setVerifying(true);
    try {
      const response = await memberApi.verifyOTP(
        phone,
        otp,
        account.account_id,
      );
      if (response.success && response.data) {
        const memberId = response.data.member_id;
        const memberName = response.data.full_name;
        const email = response.data.email || null;
        const memberPhone = response.data.phone || phone;
        const memberNumber = response.data.membership_number ?? null;
        const active = response.data.active ?? true;

        setMemberId(memberId);
        setMemberName(memberName);
        setMemberEmail(email);
        setPhone(memberPhone);
        setMembershipNumber(memberNumber);
        setMemberActive(active);
        setIsVerified(true);
        setShowOtpVerification(false);

        // Save session to localStorage
        saveSession(memberId, memberName, memberPhone, email, memberNumber, active);

        // Load member data (contributions)
        await loadMemberData(memberId);

        // Reload fund stats to update progress bars
        await reloadFundStats();

        // Set contributions tab as default after verification
        setActiveTab("contributions");

        toast({
          title: `Welcome, ${memberName}!`,
          description: "Your phone is verified. You can now view contributions and contribute to group funds.",
        });

        // If they started from Contribute, continue into confirmation
        if (selectedFund) {
          setShowConfirmationDialog(true);
        }
      } else {
        throw new Error(response.error || "Invalid OTP");
      }
    } catch (error) {
      toast({
        title: "Error",
        description:
          error instanceof Error
            ? error.message
            : "Invalid OTP. Please try again.",
        variant: "destructive",
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleLogout = () => {
    clearSession();
    toast({
      title: "Logged Out",
      description: "You have been logged out successfully",
    });
  };

  const handleRequestAccess = () => {
    setSelectedFund(null);
    setShowOtpVerification(true);
  };

  const handleContributeClick = (fund: Fund) => {
    if (!isVerified) {
      setSelectedFund(fund);
      setShowOtpVerification(true);
      toast({
        title: "Verify your phone",
        description: "Enter the phone number used when you joined to verify with OTP before contributing.",
      });
      return;
    }

    setSelectedFund(fund);
    setShowConfirmationDialog(true);
  };

  const [isDark, setIsDark] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("theme");
      if (saved) return saved === "dark";
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
    return false;
  });

  const toggleTheme = () => {
    setIsDark((prev) => {
      const newVal = !prev;
      localStorage.setItem("theme", newVal ? "dark" : "light");
      return newVal;
    });
  };

  // All hooks must be called before any conditional returns
  // Use resolved custom theme colors
  const themeColors = useMemo(() => getThemeColors(publicPage), [publicPage]);
  const themeStyles = useMemo(() => getThemeStyles(themeColors), [themeColors]);

  const primaryColor = themeColors.primary;
  const secondaryColor = isDark ? themeColors.secondaryDark : themeColors.secondaryLight;
  const backgroundColor = isDark ? themeColors.backgroundDark : themeColors.secondaryLight;
  const foregroundColor = isDark ? themeColors.textColorDark : themeColors.textColorLight;

  // Get unique funds and categories for filters
  const uniqueFunds = useMemo(() => {
    const fundMap = new Map(publicFunds.map((f) => [f.fund_id, f.fund_name]));
    const fundNames = contributions
      .map((c) => fundMap.get(c.fund_id) || c.fund_id)
      .filter((name, index, self) => self.indexOf(name) === index);
    return fundNames;
  }, [contributions, publicFunds]);

  const uniqueCategories = useMemo(() => {
    const categories = new Set(expenses.map((e) => e.expense_category));
    return Array.from(categories);
  }, [expenses]);

  // Filter contributions
  const filteredContributions = useMemo(() => {
    return contributions.filter((contribution) => {
      const fundName =
        (contribution as ContributionWithDetails).fund_name ||
        publicFunds.find((f) => f.fund_id === contribution.fund_id)
          ?.fund_name ||
        contribution.fund_id;
      const query = contributionSearch.toLowerCase();
      const matchesSearch =
        fundName.toLowerCase().includes(query) ||
        contribution.amount.toString().includes(query) ||
        (contribution.comment || "").toLowerCase().includes(query);
      const matchesFund =
        contributionFundFilter === "all" || fundName === contributionFundFilter;
      const matchesStatus =
        contributionStatusFilter === "all" ||
        contribution.status === contributionStatusFilter;

      // Date filtering
      let matchesDate = true;
      if (contributionStartDate || contributionEndDate) {
        const contributionDate = new Date(contribution.date_received);
        if (contributionStartDate) {
          const start = new Date(contributionStartDate);
          start.setHours(0, 0, 0, 0);
          if (contributionDate < start) matchesDate = false;
        }
        if (contributionEndDate) {
          const end = new Date(contributionEndDate);
          end.setHours(23, 59, 59, 999);
          if (contributionDate > end) matchesDate = false;
        }
      }

      return matchesSearch && matchesFund && matchesStatus && matchesDate;
    });
  }, [
    contributions,
    contributionSearch,
    contributionFundFilter,
    contributionStatusFilter,
    contributionStartDate,
    contributionEndDate,
    publicFunds,
  ]);

  // Filter expenses
  const filteredExpenses = useMemo(() => {
    return expenses.filter((expense) => {
      const matchesSearch =
        expense.expense_name
          .toLowerCase()
          .includes(expenseSearch.toLowerCase()) ||
        expense.expense_category
          .toLowerCase()
          .includes(expenseSearch.toLowerCase()) ||
        expense.amount.toString().includes(expenseSearch.toLowerCase());
      const matchesCategory =
        expenseCategoryFilter === "all" ||
        expense.expense_category === expenseCategoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [expenses, expenseSearch, expenseCategoryFilter]);

  // Contribution table columns
  const contributionColumns = useMemo(
    () => [
      {
        key: "date",
        header: "Date",
        className: "text-muted-foreground",
        sortValue: (item: Record<string, unknown>) =>
          (item as unknown as Contribution).date_received,
        render: (item: Record<string, unknown>) => {
          const contribution = item as unknown as Contribution;
          return format(new Date(contribution.date_received), "MMM d, yyyy");
        },
      },
      {
        key: "fund",
        header: "Fund",
        sortValue: (item: Record<string, unknown>) => {
          const contribution = item as unknown as Contribution | ContributionWithDetails;
          return (
            (contribution as ContributionWithDetails).fund_name ||
            publicFunds.find((f) => f.fund_id === contribution.fund_id)?.fund_name ||
            contribution.fund_id
          );
        },
        render: (item: Record<string, unknown>) => {
          const contribution = item as unknown as
            | Contribution
            | ContributionWithDetails;
          // Use fund_name from API if available, otherwise lookup in publicFunds, fallback to fund_id
          const fundName =
            (contribution as ContributionWithDetails).fund_name ||
            publicFunds.find((f) => f.fund_id === contribution.fund_id)
              ?.fund_name ||
            contribution.fund_id;
          return (
            <span className="font-medium text-foreground">{fundName}</span>
          );
        },
      },
      {
        key: "amount",
        header: "Amount",
        className: "text-right font-semibold",
        sortValue: (item: Record<string, unknown>) =>
          Number((item as unknown as Contribution).amount),
        render: (item: Record<string, unknown>) => {
          const contribution = item as unknown as Contribution;
          const prefix = `${currencyCode} `;
          return (
            <span className="text-foreground">
              {prefix}{contribution.amount.toFixed(2)}
            </span>
          );
        },
      },
      {
        key: "comment",
        header: "Comment",
        sortValue: (item: Record<string, unknown>) =>
          (item as unknown as Contribution).comment || "",
        render: (item: Record<string, unknown>) => {
          const contribution = item as unknown as Contribution;
          return (
            <span
              className="block max-w-[220px] truncate text-sm text-muted-foreground"
              title={contribution.comment || undefined}
            >
              {contribution.comment || "—"}
            </span>
          );
        },
      },
      {
        key: "status",
        header: "Status",
        sortValue: (item: Record<string, unknown>) =>
          (item as unknown as Contribution).status,
        render: (item: Record<string, unknown>) => {
          const contribution = item as unknown as Contribution;
          const status = contribution.status as string;
          const isPending = status === "pending";
          const isConfirmed = status === "confirmed";
          const isFailed = status === "failed";
          const isReversed = status === "reversed";
          const isPledge = status === "pledge";

          let iconColor = "text-success";
          let textColor = "text-success";

          if (isPending) {
            iconColor = "text-amber";
            textColor = "text-amber";
          } else if (isPledge) {
            iconColor = "text-blue-500";
            textColor = "text-blue-500";
          } else if (isFailed || isReversed) {
            iconColor = "text-destructive";
            textColor = "text-destructive";
          }

          return (
            <div className="flex items-center justify-end gap-1">
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 text-amber animate-spin" />
              ) : isConfirmed ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
              ) : (
                <CheckCircle2 className={`h-3.5 w-3.5 ${iconColor}`} />
              )}
              <span className={`text-xs ${textColor} capitalize`}>
                {contribution.status}
              </span>
            </div>
          );
        },
      },
    ],
    [publicFunds, currencyCode],
  );

  // Expense table columns
  const expenseColumns = useMemo(
    () => [
      {
        key: "date",
        header: "Date",
        className: "text-muted-foreground",
        sortValue: (item: Record<string, unknown>) =>
          (item as unknown as Expense).date,
        render: (item: Record<string, unknown>) => {
          const expense = item as unknown as Expense;
          const dateValue = expense.date ? new Date(expense.date) : new Date();
          return format(dateValue, "MMM d, yyyy");
        },
      },
      {
        key: "category",
        header: "Category",
        sortValue: (item: Record<string, unknown>) =>
          (item as unknown as Expense).expense_category,
        render: (item: Record<string, unknown>) => {
          const expense = item as unknown as Expense;
          return (
            <span
              className={cn(
                "inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full",
                categoryColors[expense.expense_category] ||
                  "bg-secondary text-secondary-foreground",
              )}
            >
              {expense.expense_category}
            </span>
          );
        },
      },
      {
        key: "description",
        header: "Description",
        sortValue: (item: Record<string, unknown>) =>
          (item as unknown as Expense).expense_name,
        render: (item: Record<string, unknown>) => {
          const expense = item as unknown as Expense;
          return (
            <span className="text-foreground">{expense.expense_name}</span>
          );
        },
      },
      {
        key: "amount",
        header: "Amount",
        className: "text-right font-semibold",
        sortValue: (item: Record<string, unknown>) =>
          Number((item as unknown as Expense).amount),
        render: (item: Record<string, unknown>) => {
          const expense = item as unknown as Expense;
          const prefix = `${currencyCode} `;
          return (
            <span className="text-foreground">
              {prefix}{Number(expense.amount).toFixed(2)}
            </span>
          );
        },
      },
    ],
    [currencyCode],
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!account) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6">
            <EmptyState
              illustration="files-missing"
              description="Group not found"
              action={
                <Button onClick={() => navigate("/group")} className="w-full">
                  Go Back
                </Button>
              }
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div
      className={cn("min-h-screen transition-colors duration-200", isDark && "dark")}
      style={{ backgroundColor, color: foregroundColor }}
    >
      <style dangerouslySetInnerHTML={{ __html: themeStyles }} />
      {/* OTP Verification Modal */}
      {showOtpVerification && !isVerified && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
          <Card className="w-full max-w-md rounded-b-none sm:rounded-lg bg-card border-border max-h-[90dvh] overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0">
            <CardHeader className="px-4 sm:px-6">
              <CardTitle>Verify Your Phone</CardTitle>
              <CardDescription>
                Enter the phone number used when you were added to this group.
                We&apos;ll send an OTP to verify it so you can view contributions and contribute.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 px-4 sm:px-6">
              {account.status === "suspended" || account.status === "inactive" ? (
                <p className="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md p-3">
                  {account.status === "suspended"
                    ? "This account has been suspended."
                    : "This account has been deactivated."}
                </p>
              ) : (
              <>
              <div className="space-y-2">
                <Label htmlFor="phone">Phone Number</Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    id="phone"
                    placeholder="XXX XXX XXXX"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      setPhoneUssdCode(null);
                    }}
                    disabled={otpSent}
                    className="min-h-11 text-base sm:text-sm"
                    inputMode="tel"
                    autoComplete="tel"
                  />
                  {!otpSent && (
                    <Button
                      type="button"
                      onClick={handleSendOtp}
                      disabled={sendingOtp || !phone.trim()}
                      className="min-h-11 w-full sm:w-auto shrink-0"
                    >
                      {sendingOtp ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Send className="h-4 w-4 mr-2" />
                          Send OTP
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {otpSent && (
                <div className="space-y-2">
                  <Label htmlFor="otp">Enter OTP Code</Label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      id="otp"
                      placeholder="000000"
                      value={otp}
                      onChange={(e) =>
                        setOtp(e.target.value.replace(/\D/g, ""))
                      }
                      maxLength={6}
                      className="min-h-11 text-center text-2xl tracking-widest font-mono"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                    />
                    <Button
                      type="button"
                      onClick={handleVerifyOtp}
                      disabled={verifying || !otp.trim()}
                      className="min-h-11 w-full sm:w-auto shrink-0"
                    >
                      {verifying ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        "Verify"
                      )}
                    </Button>
                  </div>
                  <OtpUssdHint ussdCode={phoneUssdCode} />
                </div>
              )}

              <div className="flex gap-2 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowOtpVerification(false);
                    setOtpSent(false);
                    setPhone("");
                    setOtp("");
                    setPhoneUssdCode(null);
                    setSelectedFund(null);
                  }}
                  className="flex-1 min-h-11"
                >
                  Cancel
                </Button>
              </div>
              </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Main Content */}
      <div className="max-w-4xl mx-auto px-4 py-4 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* Theme Toggle */}
        <div className="flex justify-end mb-3 sm:mb-4">
          <Button
            variant="outline"
            size="icon"
            onClick={toggleTheme}
            className="rounded-full h-11 w-11 sm:h-9 sm:w-9 bg-card border-border text-foreground hover:bg-secondary/50"
            title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {isDark ? (
              <Sun className="h-[1.2rem] w-[1.2rem]" />
            ) : (
              <Moon className="h-[1.2rem] w-[1.2rem]" />
            )}
          </Button>
        </div>

        <div className="mb-6 sm:mb-8">
          <div className="flex items-center gap-3 sm:gap-4 mb-4">
            {account?.account_logo ? (
              <img
                src={account.account_logo}
                alt={account.account_name || "Logo"}
                className="h-12 w-12 sm:h-16 sm:w-16 rounded-xl object-cover shadow-lg border-2 shrink-0"
                style={{ borderColor: foregroundColor + "20" }}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <div
                className="h-12 w-12 sm:h-16 sm:w-16 rounded-xl flex items-center justify-center shadow-lg border-2 bg-card shrink-0"
                style={{
                  borderColor: foregroundColor + "20",
                }}
              >
                <BrandSymbol className="h-6 w-6 sm:h-8 sm:w-8" alt="Pollean" />
              </div>
            )}
            <h1
              className="text-xl sm:text-3xl font-bold leading-tight break-words min-w-0"
              style={{ color: foregroundColor }}
            >
              {account?.account_name || "Community Group"}
            </h1>
          </div>

          {isVerified && memberName ? (
            <div
              className="relative rounded-2xl border bg-card px-4 py-4 sm:px-5"
              style={{ borderColor: foregroundColor + "22" }}
            >
              <Button
                onClick={handleLogout}
                size="sm"
                variant="outline"
                className="absolute top-3 right-3 h-9 px-3"
              >
                <LogOut className="h-4 w-4 mr-1.5" />
                Leave
              </Button>
              <div className="pr-[5.5rem] sm:pr-28">
                <p
                  className="text-[11px] font-semibold tracking-wider uppercase opacity-60"
                  style={{ color: foregroundColor }}
                >
                  Name
                </p>
                <p
                  className="text-base sm:text-lg font-semibold leading-tight mt-0.5 break-words"
                  style={{ color: foregroundColor }}
                >
                  {memberName}
                </p>
                {membershipNumber?.trim() ? (
                  <>
                    <p
                      className="text-[11px] font-semibold tracking-wider uppercase opacity-60 mt-4"
                      style={{ color: foregroundColor }}
                    >
                      Member ID
                    </p>
                    <p
                      className="text-sm sm:text-base font-medium mt-0.5 break-all"
                      style={{ color: foregroundColor }}
                    >
                      {membershipNumber}
                    </p>
                  </>
                ) : null}
              </div>
              <div className="mt-4 flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className="text-[11px] font-semibold tracking-wider uppercase opacity-60"
                    style={{ color: foregroundColor }}
                  >
                    Phone
                  </p>
                  <p
                    className="text-sm sm:text-base font-medium mt-0.5 break-all"
                    style={{ color: foregroundColor }}
                  >
                    {formatMemberPhone(phone)}
                  </p>
                </div>
                <span
                  className={cn(
                    "text-xs font-medium px-2.5 py-1 rounded-full shrink-0",
                    memberActive
                      ? isDark
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-emerald-500/15 text-emerald-700"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {memberActive ? "Active" : "Inactive"}
                </span>
              </div>
            </div>
          ) : (
            <p
              className="text-sm sm:text-base opacity-80 leading-relaxed"
              style={{ color: foregroundColor }}
            >
              Support our community by contributing to our active funds
            </p>
          )}
        </div>

        {/* Tabs — equal grid, compact labels on phone */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="mb-6">
          <TabsList
            className={cn(
              "w-full h-auto p-1 gap-1",
              expenseVisibilityLevel !== "none"
                ? "grid grid-cols-3"
                : "grid grid-cols-2",
            )}
            style={{ backgroundColor: secondaryColor + "80" }}
          >
            <TabsTrigger
              value="contributions"
              aria-label="My Contributions"
              className="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-0 min-h-11 px-1.5 sm:px-3 text-[11px] leading-tight sm:text-sm whitespace-normal"
            >
              <Receipt className="h-4 w-4 sm:mr-2 shrink-0" />
              <span className="sm:hidden text-center">Mine</span>
              <span className="hidden sm:inline">My Contributions</span>
            </TabsTrigger>
            <TabsTrigger
              value="funds"
              className="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-0 min-h-11 px-1.5 sm:px-3 text-[11px] leading-tight sm:text-sm whitespace-normal"
            >
              <Wallet className="h-4 w-4 sm:mr-2 shrink-0" />
              Contribute
            </TabsTrigger>
            {expenseVisibilityLevel !== "none" && (
              <TabsTrigger
                value="expenses"
                className="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-0 min-h-11 px-1.5 sm:px-3 text-[11px] leading-tight sm:text-sm whitespace-normal"
              >
                <Receipt className="h-4 w-4 sm:mr-2 shrink-0" />
                Expenses
              </TabsTrigger>
            )}
          </TabsList>

          {/* Funds Tab */}
          <TabsContent value="funds" className="mt-4">
            {!isVerified ? (
              <Card>
                <CardContent className="pt-6 text-center">
                  <Lock className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                  <p className="text-muted-foreground mb-4">
                    Login to contribute
                  </p>
                  <Button onClick={handleRequestAccess}>
                    <Lock className="h-4 w-4 mr-2" />
                    Login
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {publicFunds.length === 0 ? (
                  <Card>
                    <CardContent className="pt-6">
                      <p className="text-center text-muted-foreground">
                        No Funds available
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  publicFunds.map((f) => {
                    const stats = fundStats[f.fund_id] || {
                      totalCollected: 0,
                      contributorCount: 0,
                    };

                    // Extract numeric value from fund_goal (handles number, string, object/Decimal types)
                    let fundGoal: number | null = null;
                    if (f.fund_goal != null) {
                      if (typeof f.fund_goal === "number") {
                        fundGoal = f.fund_goal;
                      } else if (typeof f.fund_goal === "string") {
                        fundGoal = parseFloat(f.fund_goal);
                      } else if (typeof f.fund_goal === "object") {
                        // Handle Decimal/object types from database - try multiple extraction methods
                        const obj = f.fund_goal as {
                          valueOf?: () => unknown;
                          toString?: () => string;
                          [key: string]: unknown;
                        };
                        if (obj.valueOf) {
                          const value = obj.valueOf();
                          fundGoal =
                            typeof value === "number" ? value : Number(value);
                        } else if (obj.toString) {
                          fundGoal = parseFloat(obj.toString());
                        } else {
                          // Try direct conversion
                          fundGoal = Number(f.fund_goal);
                        }
                      }
                    }

                    // Debug log for fund calculation
                    if (f.fund_goal != null) {
                    }

                    const hasGoal =
                      fundGoal != null && !isNaN(fundGoal) && fundGoal > 0;
                    const totalCollected = stats.totalCollected || 0;
                    const progressPercent = hasGoal
                      ? (totalCollected / fundGoal!) * 100
                      : null;
                    const progressBarWidth =
                      progressPercent !== null
                        ? Math.min(progressPercent, 100)
                        : 0;

                    return (
                      <Card
                        key={f.fund_id}
                        style={{ borderColor: "transparent" }}
                        className="hover:border-opacity-50 transition-colors"
                        onMouseEnter={(e) =>
                          (e.currentTarget.style.borderColor =
                            primaryColor + "50")
                        }
                        onMouseLeave={(e) =>
                          (e.currentTarget.style.borderColor = "transparent")
                        }
                      >
                        <CardContent className="pt-5 sm:pt-6">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <Wallet
                                className="h-5 w-5 shrink-0"
                                style={{ color: primaryColor }}
                              />
                              <span className="font-medium break-words">
                                {f.fund_name}
                              </span>
                            </div>
                            {account && account.kyc_status === "verified" && (
                              <Button
                                size="sm"
                                onClick={() => handleContributeClick(f)}
                                className="w-full sm:w-auto min-h-11 sm:min-h-9"
                              >
                                Contribute →
                              </Button>
                            )}
                          </div>
                          {f.description && (
                            <p className="text-sm text-muted-foreground mb-3">
                              {f.description}
                            </p>
                          )}
                          {hasGoal && (
                            <div className="mt-3">
                              <div className="relative h-2 mb-1 bg-muted rounded-full overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${progressBarWidth}%`,
                                    backgroundColor: primaryColor,
                                  }}
                                />
                              </div>
                              <p className="text-xs text-muted-foreground text-right">
                                {progressPercent !== null ? progressPercent.toFixed(0) : 0}%
                                of goal reached
                              </p>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })
                )}
              </div>
            )}
          </TabsContent>

          {/* My Contributions Tab */}
          <TabsContent value="contributions" className="mt-4">
            {!isVerified ? (
              <Card>
                <CardContent className="pt-6 text-center">
                  <Lock className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                  <p className="text-muted-foreground mb-4">
                    Login to see your contributions
                  </p>
                  <Button onClick={handleRequestAccess}>
                    <Lock className="h-4 w-4 mr-2" />
                    Login
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {/* Filters — stack on phone so controls stay full-width and tappable */}
                <div className="space-y-2 sm:space-y-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search contributions..."
                      value={contributionSearch}
                      onChange={(e) => setContributionSearch(e.target.value)}
                      className="pl-9 h-10 sm:min-h-11 text-base sm:text-sm"
                      style={{
                        backgroundColor: backgroundColor,
                        color: foregroundColor,
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    <Select
                      value={contributionFundFilter}
                      onValueChange={setContributionFundFilter}
                    >
                      <SelectTrigger
                        className="w-full h-10 sm:min-h-11 min-w-0 px-2 sm:px-3"
                        style={{ backgroundColor: backgroundColor }}
                      >
                        <Filter className="h-4 w-4 mr-1.5 sm:mr-2 shrink-0" />
                        <SelectValue placeholder="Fund" />
                      </SelectTrigger>
                      <SelectContent className="bg-card border-border">
                        <SelectItem value="all">All Funds</SelectItem>
                        {uniqueFunds.map((fund) => (
                          <SelectItem key={fund} value={fund}>
                            {fund}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={contributionStatusFilter}
                      onValueChange={setContributionStatusFilter}
                    >
                      <SelectTrigger
                        className="w-full h-10 sm:min-h-11 min-w-0 px-2 sm:px-3"
                        style={{ backgroundColor: backgroundColor }}
                      >
                        <Filter className="h-4 w-4 mr-1.5 sm:mr-2 shrink-0" />
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent className="bg-card border-border">
                        <SelectItem value="all">All Status</SelectItem>
                        <SelectItem value="confirmed">Confirmed</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="pledge">Pledge</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          className={cn(
                            "w-full h-10 sm:min-h-11 font-normal justify-start gap-1.5 px-2.5 sm:px-3 min-w-0",
                            !contributionStartDate && "text-muted-foreground",
                          )}
                          style={{
                            backgroundColor: backgroundColor,
                            color: foregroundColor,
                          }}
                        >
                          <CalendarIcon className="h-4 w-4 shrink-0" />
                          <span className="truncate">
                            {contributionStartDate
                              ? format(contributionStartDate, "MMM d, yyyy")
                              : "Start date"}
                          </span>
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        className="w-auto p-0 bg-card border-border"
                        align="start"
                      >
                        <Calendar
                          mode="single"
                          selected={contributionStartDate}
                          onSelect={setContributionStartDate}
                          initialFocus
                          className="p-3"
                        />
                      </PopoverContent>
                    </Popover>

                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          className={cn(
                            "w-full h-10 sm:min-h-11 font-normal justify-start gap-1.5 px-2.5 sm:px-3 min-w-0",
                            !contributionEndDate && "text-muted-foreground",
                          )}
                          style={{
                            backgroundColor: backgroundColor,
                            color: foregroundColor,
                          }}
                        >
                          <CalendarIcon className="h-4 w-4 shrink-0" />
                          <span className="truncate">
                            {contributionEndDate
                              ? format(contributionEndDate, "MMM d, yyyy")
                              : "End date"}
                          </span>
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        className="w-auto p-0 bg-card border-border"
                        align="start"
                      >
                        <Calendar
                          mode="single"
                          selected={contributionEndDate}
                          onSelect={setContributionEndDate}
                          initialFocus
                          className="p-3"
                        />
                      </PopoverContent>
                    </Popover>
                  </div>

                  {/* Clear dates - Full width row */}
                  {(contributionStartDate || contributionEndDate) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setContributionStartDate(undefined);
                        setContributionEndDate(undefined);
                      }}
                      className="w-full min-h-11"
                      style={{
                        backgroundColor: backgroundColor,
                        color: foregroundColor,
                      }}
                    >
                      Clear dates
                    </Button>
                  )}
                </div>

                {/* Table */}
                <DataTable
                  columns={contributionColumns}
                  data={
                    filteredContributions as unknown as Record<
                      string,
                      unknown
                    >[]
                  }
                  emptyMessage="No contributions found"
                />
              </div>
            )}
          </TabsContent>

          {/* Expenses Tab */}
          {expenseVisibilityLevel !== "none" && (
            <TabsContent value="expenses" className="mt-4">
              {!isVerified ? (
                <Card>
                  <CardContent className="pt-6 text-center">
                    <Lock className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                    <p className="text-muted-foreground mb-4">
                      Login to see expenses
                    </p>
                    <Button onClick={handleRequestAccess}>
                      <Lock className="h-4 w-4 mr-2" />
                      Login
                    </Button>
                  </CardContent>
                </Card>
              ) : expenseVisibilityLevel === "summary" ? (
                <Card>
                  <CardHeader>
                    <CardTitle>Expense Summary</CardTitle>
                    <CardDescription>
                      Total expenses and contributions overview
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:items-center p-4 border rounded-lg">
                        <span className="text-sm text-muted-foreground">
                          Total Contributions
                        </span>
                        <span className="text-lg font-semibold font-mono text-green-600 tabular-nums">
                          {currencyCode}
                          {Object.values(fundStats)
                            .reduce(
                              (sum, stats) => sum + stats.totalCollected,
                              0,
                            )
                            .toFixed(2)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:items-center p-4 border rounded-lg">
                        <span className="text-sm text-muted-foreground">
                          Total Expenses
                        </span>
                        <span className="text-lg font-semibold font-mono text-red-600 tabular-nums">
                          {currencyCode}
                          {expenses
                            .reduce((sum, e) => sum + Number(e.amount), 0)
                            .toFixed(2)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:items-center p-4 border rounded-lg bg-muted">
                        <span className="font-medium">Net Position</span>
                        <span
                          className={`text-lg font-semibold font-mono tabular-nums ${
                            Object.values(fundStats).reduce(
                              (sum, stats) => sum + stats.totalCollected,
                              0,
                            ) -
                              expenses.reduce(
                                (sum, e) => sum + Number(e.amount),
                                0,
                              ) >=
                            0
                              ? "text-green-600"
                              : "text-red-600"
                          }`}
                        >
                          {currencyCode}
                          {(
                            Object.values(fundStats).reduce(
                              (sum, stats) => sum + stats.totalCollected,
                              0,
                            ) -
                            expenses.reduce(
                              (sum, e) => sum + Number(e.amount),
                              0,
                            )
                          ).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-4">
                  {/* Filters */}
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Search expenses..."
                        value={expenseSearch}
                        onChange={(e) => setExpenseSearch(e.target.value)}
                        className="pl-9 min-h-11 text-base sm:text-sm"
                        style={{
                          backgroundColor: backgroundColor,
                          color: foregroundColor,
                        }}
                      />
                    </div>
                    <Select
                      value={expenseCategoryFilter}
                      onValueChange={setExpenseCategoryFilter}
                    >
                      <SelectTrigger
                        className="w-full sm:w-[180px] min-h-11"
                        style={{ backgroundColor: backgroundColor }}
                      >
                        <Filter className="h-4 w-4 mr-2 shrink-0" />
                        <SelectValue placeholder="Filter by category" />
                      </SelectTrigger>
                      <SelectContent className="bg-card border-border">
                        <SelectItem value="all">All Categories</SelectItem>
                        {uniqueCategories.map((category) => (
                          <SelectItem key={category} value={category}>
                            {category}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Table */}
                  <DataTable
                    columns={expenseColumns}
                    data={
                      filteredExpenses as unknown as Record<string, unknown>[]
                    }
                    emptyMessage="No expenses found"
                  />
                </div>
              )}
            </TabsContent>
          )}
        </Tabs>

        <p
          className="text-center text-xs opacity-60 mt-8"
          style={{ color: foregroundColor }}
        >
          Powered by{" "}
          <a
            href="https://pollean.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:opacity-100"
            style={{ color: foregroundColor }}
          >
            Pollean
          </a>
        </p>
      </div>

      {/* Contribution Confirmation Dialog */}
      <ContributeConfirmationModal
        open={showConfirmationDialog}
        onOpenChange={setShowConfirmationDialog}
        fund={selectedFund}
        onConfirm={() => {
          setShowConfirmationDialog(false);
          setShowPaymentModal(true);
        }}
      />

      {/* Paystack Payment Modal */}
      {account && (
        <PaystackPaymentModal
          open={showPaymentModal}
          onOpenChange={setShowPaymentModal}
          fund={selectedFund}
          accountId={account.account_id}
          memberId={memberId}
          memberName={memberName}
          memberPhone={phone}
          memberEmail={memberEmail}
          onSuccess={async () => {
            setShowPaymentModal(false);
            setSelectedFund(null);
            // Reload fund stats to update progress bars immediately
            await reloadFundStats();
            // Reload data to show updated contributions
            await loadData();
            toast({
              title: "Success",
              description: "Your contribution has been processed successfully",
            });
          }}
        />
      )}
    </div>
  );
}
