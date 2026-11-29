import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { CLIENT_PAGES } from "@/lib/client-pages";
import { Analytics } from "@vercel/analytics/react";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import SignIn from "./app/auth/SignIn";
import SignUp from "./app/auth/SignUp";
import VerifyOTP from "./app/auth/VerifyOTP";
import ResetPassword from "./app/auth/ResetPassword";
import Index from "./app/Index";
import Members from "./app/admin/Members";
import Funds from "./app/admin/Funds";
import Contributions from "./app/admin/Contributions";
import Expenses from "./app/admin/Expenses";
import Settlements from "./app/admin/Settlements";
import PublicSettings from "./app/admin/PublicSettings";
import PublicGroupLanding from "./app/public/PublicGroupLanding";
import PublicGroupPage from "./app/public/PublicGroupPage";
import JoinGroupPage from "./app/public/JoinGroupPage";
import VerifyMemberEmail from "./app/public/VerifyMemberEmail";
import PaymentCallback from "./app/public/PaymentCallback";
import Reports from "./app/admin/Reports";
import Settings from "./app/admin/Settings";
import AdminManagement from "./app/admin/AdminManagement";
import Activity from "./app/admin/Activity";
import KYCVerification from "./app/admin/KYCVerification";
import UserProfile from "./app/admin/UserProfile";
import NotFound from "./app/NotFound";
import LandingPage from "./app/marketing/LandingPage";
import RedirectToApp from "./app/marketing/RedirectToApp";
import { useAuth } from "./hooks/useAuth";
import { useRoles } from "./hooks/useRoles";
import { isMarketingHost } from "./lib/hosts";

const queryClient = new QueryClient();

// Protected route wrapper
const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  return user ? <>{children}</> : <Navigate to="/signin" replace />;
};

// Superadmin-only route wrapper
const SuperAdminRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  const { isSuperAdmin, loading: rolesLoading } = useRoles();

  if (loading || rolesLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/signin" replace />;
  }

  if (!isSuperAdmin) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};

const AccountAdminRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  const { accountRole, loading: rolesLoading } = useRoles();

  if (loading || rolesLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!user) return <Navigate to="/signin" replace />;
  if (accountRole !== "admin") return <Navigate to="/" replace />;
  return <>{children}</>;
};

const VisibleRoute = ({
  page,
  children,
}: {
  page: string;
  children: React.ReactNode;
}) => {
  const { user, loading } = useAuth();
  const { canSee, loading: rolesLoading } = useRoles();

  if (loading || rolesLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/signin" replace />;
  }

  if (canSee(page)) return <>{children}</>;
  const next = CLIENT_PAGES.find((item) => canSee(item.id));
  if (next) return <Navigate to={next.href} replace />;
  return (
    <div className="min-h-screen flex items-center justify-center p-6 text-sm text-muted-foreground">
      You do not have access to this page.
    </div>
  );
};

const AppRoutes = () => {
  // Marketing host (pollean.com): landing only; everything else goes to the app.
  if (isMarketingHost()) {
    return (
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="*" element={<RedirectToApp />} />
      </Routes>
    );
  }

  // App host (app.pollean.com / local): product + member portal.
  return (
    <Routes>
      <Route path="/signin" element={<SignIn />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/verify-otp" element={<VerifyOTP />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      {/* Local/preview of the marketing page without switching hosts */}
      <Route path="/landing" element={<LandingPage />} />
      <Route
        path="/"
        element={
          <VisibleRoute page="dashboard">
            <Index />
          </VisibleRoute>
        }
      />
      <Route
        path="/members"
        element={
          <VisibleRoute page="members">
            <Members />
          </VisibleRoute>
        }
      />
      <Route
        path="/funds"
        element={
          <VisibleRoute page="funds">
            <Funds />
          </VisibleRoute>
        }
      />
      <Route
        path="/contributions"
        element={
          <VisibleRoute page="contributions">
            <Contributions />
          </VisibleRoute>
        }
      />
      <Route
        path="/expenses"
        element={
          <VisibleRoute page="expenses">
            <Expenses />
          </VisibleRoute>
        }
      />
      <Route
        path="/settlements"
        element={
          <VisibleRoute page="settlements">
            <Settlements />
          </VisibleRoute>
        }
      />
      <Route
        path="/public-settings"
        element={
          <VisibleRoute page="public-settings">
            <PublicSettings />
          </VisibleRoute>
        }
      />
      <Route path="/group" element={<PublicGroupLanding />} />
      <Route path="/group/:accountId" element={<PublicGroupPage />} />
      <Route path="/group/:accountId/join" element={<JoinGroupPage />} />
      <Route path="/verify-member-email" element={<VerifyMemberEmail />} />
      <Route path="/payment/callback" element={<PaymentCallback />} />
      <Route
        path="/reports"
        element={
          <VisibleRoute page="reports">
            <Reports />
          </VisibleRoute>
        }
      />
      <Route
        path="/activity"
        element={
          <SuperAdminRoute>
            <Activity />
          </SuperAdminRoute>
        }
      />
      <Route
        path="/admins"
        element={
          <AccountAdminRoute>
            <AdminManagement />
          </AccountAdminRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <VisibleRoute page="settings">
            <Settings />
          </VisibleRoute>
        }
      />
      <Route
        path="/kyc-verification"
        element={
          <SuperAdminRoute>
            <KYCVerification />
          </SuperAdminRoute>
        }
      />
      <Route
        path="/user-profile"
        element={
          <ProtectedRoute>
            <UserProfile />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

const App = () => {
  // Don't call useAuth here - it's called inside ProtectedRoute and other components
  // This prevents the hook from running before Router context is available

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        enableSystem={false}
        disableTransitionOnChange
      >
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
          <Analytics />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

export default App;
