import { Router, Request, Response } from 'express';
import { adminService, isDashboardTrendRange, ReportQueryError } from './admin.service.js';
import { adminCatalogService } from './admin-catalog.service.js';
import { AuthenticatedRequest } from '../../shared/middleware/auth.middleware.js';
import {
  assertStaffUser,
  assertPlatformAdmin,
  assertComplianceStaff,
  handleStaffError,
  StaffAccessError,
} from '../../shared/middleware/staff.middleware.js';
import {
  SettlementRequestError,
  settlementRequestService,
} from '../settlement-request/settlement-request.service.js';
import type { SettlementRequestStatus } from '../settlement-request/settlement-request.entity.js';
import { fundSettlementService } from '../fund-settlement/fund-settlement.service.js';
import type { FundSettlementStatus } from '../fund-settlement/fund-settlement.entity.js';
import { auditService } from '../../shared/services/audit.service.js';
import { accountRepository } from '../account/account.repository.js';
import { AccountStatus } from '../account/account.entity.js';
import { auditRepository } from '../audit/audit.repository.js';
import { staffService, StaffInviteError } from './staff.service.js';
import type { StaffRole } from '../../shared/middleware/staff.middleware.js';
import { feeService } from '../payment/fee.service.js';
import { paymentService } from '../payment/payment.service.js';
import type { PaymentStatus } from '../payment/payment.entity.js';
import { memberSuspensionService } from '../member/member-suspension.service.js';
import {
  clientAccessService,
  isClientRole,
  normalizePages,
} from './client-access.service.js';

export const adminRoutes = Router();

/** GET /api/v1/admin/dashboard/trend?range= — collections for a dashboard range */
adminRoutes.get('/dashboard/trend', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const range = typeof req.query.range === 'string' ? req.query.range : '12m';
    if (!isDashboardTrendRange(range)) {
      res.status(400).json({ success: false, error: 'Choose a supported range' });
      return;
    }
    const data = await adminService.getCollectionTrend(range);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/dashboard — platform-wide metrics */
adminRoutes.get('/dashboard', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminService.getPlatformDashboard();
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/reports — collections and records for a duration */
adminRoutes.get('/reports', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminService.getPlatformReport({
      duration: typeof req.query.duration === 'string' ? req.query.duration : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      month: typeof req.query.month === 'string' ? req.query.month : undefined,
      years: typeof req.query.years === 'string' ? req.query.years : undefined,
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      channel: typeof req.query.channel === 'string' ? req.query.channel : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    if (error instanceof ReportQueryError) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/accounts — all accounts with summary stats */
adminRoutes.get('/accounts', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminService.listAccounts();
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/accounts/:accountId/team — managers + officers */
adminRoutes.get('/accounts/:accountId/team', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const account = await accountRepository.findByAccountId(req.params.accountId);
    if (!account) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    const data = await adminCatalogService.getAccountTeam(req.params.accountId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/accounts/:accountId/team — add a person to the client account */
adminRoutes.post('/accounts/:accountId/team', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const admin = await assertPlatformAdmin(authReq.user?.id);
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const role = typeof req.body?.role === 'string' ? req.body.role : '';
    if (!fullName || !email || !email.includes('@')) {
      res.status(400).json({ success: false, error: 'Name and a valid email are required' });
      return;
    }
    if (!isClientRole(role)) {
      res.status(400).json({ success: false, error: 'Choose admin, officer, or collector' });
      return;
    }
    const account = await accountRepository.findByAccountId(req.params.accountId);
    if (!account) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    const pages = normalizePages(req.body?.pages, role);
    const data = await clientAccessService.addPerson({
      accountId: req.params.accountId,
      fullName,
      email,
      role,
      pages,
      updatedBy: admin.user_id,
      origin: typeof req.body?.origin === 'string' ? req.body.origin : undefined,
    });
    await auditService.log({
      actionType: 'client_person_added',
      actionCategory: 'ACCOUNT',
      userId: admin.user_id,
      accountId: req.params.accountId,
      entityType: 'user',
      entityId: data.user_id,
      actionDetails: { email, role, pages },
    });
    res.status(200).json({
      success: true,
      data,
      message: 'They will get an email to set a password.',
    });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/accounts/:accountId/kyc */
adminRoutes.get('/accounts/:accountId/kyc', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminCatalogService.getAccountKyc(req.params.accountId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/accounts/:accountId */
adminRoutes.get('/accounts/:accountId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminService.getAccountDetail(req.params.accountId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/audit-logs — platform-wide; system admin only */
adminRoutes.get('/audit-logs', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);
    const parsedLimit = parseInt(req.query.limit as string, 10);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : undefined;
    const category =
      typeof req.query.category === 'string' ? req.query.category : undefined;
    const accountId =
      typeof req.query.accountId === 'string' ? req.query.accountId : undefined;

    const data = await auditRepository.findForAdmin({
      accountId,
      limit,
      category,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/accounts/:accountId/deactivate */
adminRoutes.post('/accounts/:accountId/deactivate', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);

    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      res.status(400).json({ success: false, error: 'Reason is required' });
      return;
    }

    const existing = await accountRepository.findByAccountId(req.params.accountId);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }

    const account = await accountRepository.update(req.params.accountId, {
      status: AccountStatus.INACTIVE,
    });

    res.status(200).json({
      success: true,
      data: account,
      message: 'Account deactivated',
    });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/members — all memberships across accounts */
adminRoutes.get('/members', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const verified = req.query.verified;
    const data = await adminCatalogService.listMembers({
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      verified:
        verified === 'true' ? true : verified === 'false' ? false : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/members/:memberId */
adminRoutes.get('/members/:memberId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const scope = req.query.scope === 'all' ? 'all' : 'account';
    const data = await adminCatalogService.getMember(req.params.memberId, scope);
    if (!data) {
      res.status(404).json({ success: false, error: 'Member not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/funds */
adminRoutes.get('/funds', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const isActive = req.query.isActive;
    const isPublic = req.query.isPublic;
    const data = await adminCatalogService.listFunds({
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      isActive:
        isActive === 'true' ? true : isActive === 'false' ? false : undefined,
      isPublic:
        isPublic === 'true' ? true : isPublic === 'false' ? false : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/funds/:fundId */
adminRoutes.get('/funds/:fundId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminCatalogService.getFund(req.params.fundId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Fund not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/contributions */
adminRoutes.get('/contributions', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const channel = req.query.channel;
    const data = await adminCatalogService.listContributions({
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      fundId: typeof req.query.fundId === 'string' ? req.query.fundId : undefined,
      channel: channel === 'online' || channel === 'offline' ? channel : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/contributions/:contributionId */
adminRoutes.get('/contributions/:contributionId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await adminCatalogService.getContribution(req.params.contributionId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Contribution not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

const PAYMENT_STATUSES: PaymentStatus[] = [
  'pending',
  'successful',
  'failed',
  'abandoned',
  'needs_review',
];

/** GET /api/v1/admin/payments */
adminRoutes.get('/payments', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const data = await paymentService.listAdminPayments({
      status: status && PAYMENT_STATUSES.includes(status as PaymentStatus)
        ? (status as PaymentStatus)
        : undefined,
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/payments/:paymentId */
adminRoutes.get('/payments/:paymentId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await paymentService.getAdminPayment(req.params.paymentId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Payment not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/payments/:paymentId/verify */
adminRoutes.post('/payments/:paymentId/verify', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const result = await paymentService.verifyAdminPayment(
      req.params.paymentId,
      auditService.extractRequestInfo(req)
    );
    if (!result.success) {
      res.status(result.error === 'Payment not found' ? 404 : 400).json({
        success: false,
        error: result.error,
        data: result.payment ?? undefined,
      });
      return;
    }
    res.status(200).json({ success: true, data: result.payment });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/accounts/:accountId/reactivate */
adminRoutes.post('/accounts/:accountId/reactivate', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);

    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      res.status(400).json({ success: false, error: 'Reason is required' });
      return;
    }

    const existing = await accountRepository.findByAccountId(req.params.accountId);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }

    const account = await accountRepository.update(req.params.accountId, {
      status: AccountStatus.ACTIVE,
    });

    res.status(200).json({
      success: true,
      data: account,
      message: 'Account reactivated',
    });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/accounts/:accountId/suspend */
adminRoutes.post('/accounts/:accountId/suspend', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const admin = await assertPlatformAdmin(authReq.user?.id);
    const reason = readReason(req, res);
    if (!reason) return;

    const existing = await accountRepository.findByAccountId(req.params.accountId);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }

    const account = await accountRepository.update(req.params.accountId, {
      status: AccountStatus.SUSPENDED,
    });
    await auditService.log({
      actionType: 'account_suspended',
      actionCategory: 'ACCOUNT',
      userId: admin.user_id,
      accountId: req.params.accountId,
      entityType: 'account',
      entityId: req.params.accountId,
      actionDetails: { reason },
    });

    res.status(200).json({
      success: true,
      data: account,
      message: 'Account suspended',
    });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/accounts/:accountId/unsuspend */
adminRoutes.post('/accounts/:accountId/unsuspend', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const admin = await assertPlatformAdmin(authReq.user?.id);
    const reason = readReason(req, res);
    if (!reason) return;

    const existing = await accountRepository.findByAccountId(req.params.accountId);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }

    const account = await accountRepository.update(req.params.accountId, {
      status: AccountStatus.ACTIVE,
    });
    await auditService.log({
      actionType: 'account_unsuspended',
      actionCategory: 'ACCOUNT',
      userId: admin.user_id,
      accountId: req.params.accountId,
      entityType: 'account',
      entityId: req.params.accountId,
      actionDetails: { reason },
    });

    res.status(200).json({
      success: true,
      data: account,
      message: 'Account suspension lifted',
    });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/members/:memberId/suspend */
adminRoutes.post('/members/:memberId/suspend', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const admin = await assertPlatformAdmin(authReq.user?.id);
    const reason = readReason(req, res);
    if (!reason) return;

    await memberSuspensionService.setSuspended(req.params.memberId, true, admin.user_id);
    await auditService.log({
      actionType: 'member_suspended',
      actionCategory: 'MEMBER',
      userId: admin.user_id,
      entityType: 'member',
      entityId: req.params.memberId,
      actionDetails: { reason },
    });
    res.status(200).json({ success: true, message: 'Membership suspended' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to suspend membership';
    if (message === 'Member not found') {
      res.status(404).json({ success: false, error: message });
      return;
    }
    handleStaffError(error, res);
  }
});

/** POST /api/v1/admin/members/:memberId/unsuspend */
adminRoutes.post('/members/:memberId/unsuspend', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const admin = await assertPlatformAdmin(authReq.user?.id);
    const reason = readReason(req, res);
    if (!reason) return;

    await memberSuspensionService.setSuspended(req.params.memberId, false, admin.user_id);
    await auditService.log({
      actionType: 'member_unsuspended',
      actionCategory: 'MEMBER',
      userId: admin.user_id,
      entityType: 'member',
      entityId: req.params.memberId,
      actionDetails: { reason },
    });
    res.status(200).json({ success: true, message: 'Membership suspension lifted' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to lift membership suspension';
    if (message === 'Member not found') {
      res.status(404).json({ success: false, error: message });
      return;
    }
    handleStaffError(error, res);
  }
});

function readReason(req: Request, res: Response): string | null {
  const reason = req.body?.reason;
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    res.status(400).json({ success: false, error: 'Reason is required' });
    return null;
  }
  return reason.trim();
}

const SETTLEMENT_STATUSES: SettlementRequestStatus[] = [
  'pending',
  'approved',
  'rejected',
  'disbursed',
];

function isSettlementStatus(value: string): value is SettlementRequestStatus {
  return SETTLEMENT_STATUSES.includes(value as SettlementRequestStatus);
}

function handleSettlementError(error: unknown, res: Response): void {
  if (error instanceof SettlementRequestError) {
    res.status(error.statusCode).json({ success: false, error: error.message });
    return;
  }
  handleStaffError(error, res);
}

/** GET /api/v1/admin/settlement-requests */
adminRoutes.get('/settlement-requests', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const statusQuery = typeof req.query.status === 'string' ? req.query.status : undefined;
    let status: SettlementRequestStatus | undefined;
    if (statusQuery) {
      if (!isSettlementStatus(statusQuery)) {
        res.status(400).json({ success: false, error: 'Invalid settlement status' });
        return;
      }
      status = statusQuery;
    }
    const data = await settlementRequestService.listForAdmin({
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      fundId: typeof req.query.fundId === 'string' ? req.query.fundId : undefined,
      status,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleSettlementError(error, res);
  }
});

/** GET /api/v1/admin/settlement-requests/:requestId */
adminRoutes.get('/settlement-requests/:requestId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const data = await settlementRequestService.getForAdmin(req.params.requestId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Settlement request not found' });
      return;
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleSettlementError(error, res);
  }
});

/** POST /api/v1/admin/settlement-requests/:requestId/status */
adminRoutes.post('/settlement-requests/:requestId/status', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertComplianceStaff(authReq.user?.id);
    const status = req.body?.status;
    if (status !== 'approved' && status !== 'rejected' && status !== 'disbursed') {
      res.status(400).json({ success: false, error: 'Invalid settlement status' });
      return;
    }
    const data = await settlementRequestService.updateStatus(staff.user_id, req.params.requestId, {
      status,
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      disbursement_reference:
        typeof req.body?.disbursement_reference === 'string'
          ? req.body.disbursement_reference
          : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleSettlementError(error, res);
  }
});

const FUND_SETTLEMENT_STATUSES: FundSettlementStatus[] = ['pending', 'successful', 'canceled'];

function isFundSettlementStatus(value: string): value is FundSettlementStatus {
  return FUND_SETTLEMENT_STATUSES.includes(value as FundSettlementStatus);
}

function handleFundSettlementError(error: unknown, res: Response): void {
  if (error instanceof StaffAccessError) {
    handleStaffError(error, res);
    return;
  }
  const message = error instanceof Error ? error.message : 'Settlement failed';
  const statusCode = /not found/i.test(message) ? 404 : 400;
  res.status(statusCode).json({ success: false, error: message });
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** GET /api/v1/admin/fund-settlements — recorded payouts across accounts */
adminRoutes.get('/fund-settlements', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertStaffUser(authReq.user?.id);
    const statusQuery = typeof req.query.status === 'string' ? req.query.status : undefined;
    let status: FundSettlementStatus | undefined;
    if (statusQuery) {
      if (!isFundSettlementStatus(statusQuery)) {
        res.status(400).json({ success: false, error: 'Invalid settlement status' });
        return;
      }
      status = statusQuery;
    }
    const data = await fundSettlementService.listForAdmin({
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      fundId: typeof req.query.fundId === 'string' ? req.query.fundId : undefined,
      status,
      includeArchived: req.query.includeArchived === 'true',
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleFundSettlementError(error, res);
  }
});

/** GET /api/v1/admin/fund-settlements/availability?accountId=&fundId= */
adminRoutes.get('/fund-settlements/availability', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertComplianceStaff(authReq.user?.id);
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : '';
    const fundId = typeof req.query.fundId === 'string' ? req.query.fundId : '';
    if (!accountId || !fundId) {
      res.status(400).json({ success: false, error: 'Account and fund are required' });
      return;
    }
    const data = await fundSettlementService.getAvailability(accountId, fundId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleFundSettlementError(error, res);
  }
});

/** POST /api/v1/admin/fund-settlements — start a pending payout or record one already paid */
adminRoutes.post('/fund-settlements', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertComplianceStaff(authReq.user?.id);
    const status = req.body?.status ?? 'pending';
    if (status !== 'pending' && status !== 'successful') {
      res.status(400).json({ success: false, error: 'New settlements must be pending or successful' });
      return;
    }
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ success: false, error: 'Valid amount is required (must be greater than 0)' });
      return;
    }
    const accountId = typeof req.body?.account_id === 'string' ? req.body.account_id : '';
    const fundId = typeof req.body?.fund_id === 'string' ? req.body.fund_id : '';
    if (!accountId || !fundId) {
      res.status(400).json({ success: false, error: 'Account and fund are required' });
      return;
    }

    const created = await fundSettlementService.createSettlement({
      account_id: accountId,
      fund_id: fundId,
      recorded_by_user_id: staff.user_id,
      amount,
      settlement_date:
        typeof req.body?.settlement_date === 'string' && req.body.settlement_date
          ? req.body.settlement_date
          : new Date().toISOString().split('T')[0],
      status,
      reference: optionalText(req.body?.reference),
      notes: optionalText(req.body?.notes),
    });

    await auditService.log({
      actionType: 'FUND_SETTLEMENT_RECORDED',
      actionCategory: 'PAYMENT',
      userId: staff.user_id,
      accountId,
      entityType: 'fund_settlement',
      entityId: created.settlement_id,
      actionDetails: {
        fund_id: fundId,
        amount,
        status,
        reference: created.reference,
      },
    });

    const data = await fundSettlementService.presentForAdmin(created);
    res.status(201).json({ success: true, data, message: 'Settlement recorded' });
  } catch (error) {
    handleFundSettlementError(error, res);
  }
});

/** POST /api/v1/admin/fund-settlements/:settlementId/status */
adminRoutes.post('/fund-settlements/:settlementId/status', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertComplianceStaff(authReq.user?.id);
    const status = req.body?.status;
    if (status !== 'successful' && status !== 'canceled') {
      res.status(400).json({ success: false, error: 'Status must be successful or canceled' });
      return;
    }
    const updated = await fundSettlementService.setStatusForAdmin(req.params.settlementId, status, {
      reference: optionalText(req.body?.reference),
      notes: optionalText(req.body?.notes),
    });
    await auditService.log({
      actionType: 'FUND_SETTLEMENT_STATUS',
      actionCategory: 'PAYMENT',
      userId: staff.user_id,
      accountId: updated.account_id,
      entityType: 'fund_settlement',
      entityId: updated.settlement_id,
      actionDetails: { status: updated.status },
    });
    const data = await fundSettlementService.presentForAdmin(updated);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleFundSettlementError(error, res);
  }
});

/** POST /api/v1/admin/fund-settlements/:settlementId/archive */
adminRoutes.post('/fund-settlements/:settlementId/archive', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertComplianceStaff(authReq.user?.id);
    const archived = await fundSettlementService.archiveForAdmin(
      req.params.settlementId,
      staff.user_id
    );
    await auditService.log({
      actionType: 'FUND_SETTLEMENT_ARCHIVED',
      actionCategory: 'PAYMENT',
      userId: staff.user_id,
      accountId: archived.account_id,
      entityType: 'fund_settlement',
      entityId: archived.settlement_id,
      actionDetails: { status: archived.status },
    });
    const data = await fundSettlementService.presentForAdmin(archived);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleFundSettlementError(error, res);
  }
});

function handleStaffInviteError(error: unknown, res: Response): void {
  if (error instanceof StaffInviteError) {
    res.status(error.statusCode).json({ success: false, error: error.message });
    return;
  }
  handleStaffError(error, res);
}

function parseStaffRole(value: unknown): StaffRole | null {
  if (value === 'superadmin' || value === 'ops' || value === 'support') return value;
  return null;
}

function parseFeeRateInput(body: unknown): number | null | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const payload = body as { rate?: unknown; percent?: unknown; clear?: unknown };
  if (payload.clear === true || payload.rate === null) return null;
  if (typeof payload.rate === 'number') return payload.rate;
  if (typeof payload.percent === 'number') return payload.percent / 100;
  return undefined;
}

/** GET /api/v1/admin/fees — global fee + account overrides */
adminRoutes.get('/fees', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);
    const data = await feeService.getSnapshot();
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** PUT /api/v1/admin/fees/global — set platform default fee rate */
adminRoutes.put('/fees/global', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertPlatformAdmin(authReq.user?.id);
    const rate = parseFeeRateInput(req.body);
    if (rate === undefined || rate === null) {
      res.status(400).json({ success: false, error: 'Provide a fee percent or rate' });
      return;
    }
    const saved = await feeService.setGlobalRate(rate, staff.user_id);
    res.status(200).json({
      success: true,
      data: { rate: saved, percent: Math.round(saved * 10000) / 100 },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Fee rate must be')) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    handleStaffError(error, res);
  }
});

/** PUT /api/v1/admin/fees/accounts/:accountId — set or clear account override */
adminRoutes.put('/fees/accounts/:accountId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);
    const account = await accountRepository.findByAccountId(req.params.accountId);
    if (!account) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    const rate = parseFeeRateInput(req.body);
    if (rate === undefined) {
      res.status(400).json({ success: false, error: 'Provide a fee percent/rate, or clear: true' });
      return;
    }
    const saved = await feeService.setAccountOverride(req.params.accountId, rate);
    const resolved = await feeService.resolveForAccount(req.params.accountId);
    res.status(200).json({
      success: true,
      data: {
        account_id: req.params.accountId,
        overrideRate: saved,
        overridePercent: saved === null ? null : Math.round(saved * 10000) / 100,
        effectiveRate: resolved.rate,
        effectivePercent: resolved.percent,
        source: resolved.source,
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Fee rate must be')) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/settlement-fees — global settlement fee + account overrides */
adminRoutes.get('/settlement-fees', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);
    const data = await feeService.getSettlementSnapshot();
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffError(error, res);
  }
});

/** PUT /api/v1/admin/settlement-fees/global */
adminRoutes.put('/settlement-fees/global', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertPlatformAdmin(authReq.user?.id);
    const rate = parseFeeRateInput(req.body);
    if (rate === undefined || rate === null) {
      res.status(400).json({ success: false, error: 'Provide a fee percent or rate' });
      return;
    }
    const saved = await feeService.setGlobalSettlementRate(rate, staff.user_id);
    res.status(200).json({
      success: true,
      data: { rate: saved, percent: Math.round(saved * 10000) / 100 },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Fee rate must be')) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    handleStaffError(error, res);
  }
});

/** PUT /api/v1/admin/settlement-fees/accounts/:accountId */
adminRoutes.put('/settlement-fees/accounts/:accountId', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertPlatformAdmin(authReq.user?.id);
    const account = await accountRepository.findByAccountId(req.params.accountId);
    if (!account) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    const rate = parseFeeRateInput(req.body);
    if (rate === undefined) {
      res.status(400).json({ success: false, error: 'Provide a fee percent/rate, or clear: true' });
      return;
    }
    const saved = await feeService.setAccountSettlementOverride(req.params.accountId, rate, staff.user_id);
    const resolved = await feeService.resolveSettlementForAccount(req.params.accountId);
    res.status(200).json({
      success: true,
      data: {
        account_id: req.params.accountId,
        overrideRate: saved,
        overridePercent: saved === null ? null : Math.round(saved * 10000) / 100,
        effectiveRate: resolved.rate,
        effectivePercent: resolved.percent,
        source: resolved.source,
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Fee rate must be')) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    handleStaffError(error, res);
  }
});

/** GET /api/v1/admin/staff — platform staff roster */
adminRoutes.get('/staff', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await assertPlatformAdmin(authReq.user?.id);
    const data = await staffService.list();
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleStaffInviteError(error, res);
  }
});

/** POST /api/v1/admin/staff/invite */
adminRoutes.post('/staff/invite', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertPlatformAdmin(authReq.user?.id);
    const role = parseStaffRole(req.body?.role);
    const signIn = req.body?.signIn === 'password' ? 'password' : req.body?.signIn === 'email' ? 'email' : null;
    if (!role || !signIn || typeof req.body?.email !== 'string') {
      res.status(400).json({ success: false, error: 'Email, role, and sign-in setup are required' });
      return;
    }
    const portalOrigin =
      typeof req.body?.portalOrigin === 'string'
        ? req.body.portalOrigin
        : typeof req.headers.origin === 'string'
          ? req.headers.origin
          : null;
    const data = await staffService.invite({
      email: req.body.email,
      fullName: typeof req.body.fullName === 'string' ? req.body.fullName : undefined,
      role,
      signIn,
      password: typeof req.body.password === 'string' ? req.body.password : undefined,
      autoConfirm: req.body.autoConfirm !== false,
      actorUserId: staff.user_id,
      portalOrigin,
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    handleStaffInviteError(error, res);
  }
});

/** PATCH /api/v1/admin/staff/:userId/role */
adminRoutes.patch('/staff/:userId/role', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertPlatformAdmin(authReq.user?.id);
    const role = parseStaffRole(req.body?.role);
    if (!role) {
      res.status(400).json({ success: false, error: 'Choose ops, support, or super admin' });
      return;
    }
    await staffService.changeRole(staff.user_id, req.params.userId, role);
    res.status(200).json({ success: true });
  } catch (error) {
    handleStaffInviteError(error, res);
  }
});

/** POST /api/v1/admin/staff/:userId/revoke */
adminRoutes.post('/staff/:userId/revoke', async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const staff = await assertPlatformAdmin(authReq.user?.id);
    await staffService.revoke(staff.user_id, req.params.userId);
    res.status(200).json({ success: true });
  } catch (error) {
    handleStaffInviteError(error, res);
  }
});
