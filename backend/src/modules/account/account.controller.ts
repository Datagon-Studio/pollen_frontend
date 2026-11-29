/**
 * Account Controller
 * 
 * Handles Express req and res.
 * Calls service methods.
 * Converts thrown errors into HTTP responses.
 * No Supabase usage here.
 */

import { Request, Response } from 'express';
import { accountService } from './account.service.js';
import { UpdateAccountInput } from './account.entity.js';
import { accountKYCService } from './account-kyc.service.js';
import { CreateAccountKYCInput, UpdateAccountKYCInput } from './account-kyc.entity.js';
import { AuthenticatedRequest } from '../../shared/middleware/auth.middleware.js';
import {
  assertStaffUser,
  assertComplianceStaff,
  handleStaffError,
} from '../../shared/middleware/staff.middleware.js';
import { LoginAccessError } from '../../shared/login-access.js';
import { userRepository } from '../user/user.repository.js';
import { adminCatalogService } from '../admin/admin-catalog.service.js';
import {
  clientAccessService,
  isClientRole,
  normalizePages,
} from '../admin/client-access.service.js';

export class AccountController {
  /**
   * GET /api/v1/accounts/me
   * Get current user's account
   */
  async getMyAccount(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
        return;
      }

      const preferredAccountId =
        typeof req.query.accountId === 'string' ? req.query.accountId : null;
      const account = await accountService.resolveForSession(userId, preferredAccountId);

      res.status(200).json({
        success: true,
        data: account,
      });
    } catch (error) {
      if (error instanceof LoginAccessError) {
        res.status(error.statusCode).json({
          success: false,
          error: error.message,
          code: error.code,
        });
        return;
      }
      const message = error instanceof Error ? error.message : 'Failed to fetch account';
      res.status(500).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * GET /api/v1/accounts/me/people
   * People who can sign in to this client account.
   */
  async listMyPeople(req: Request, res: Response): Promise<void> {
    try {
      const account = await this.requireAccountAdmin(req, res);
      if (!account) return;
      const team = await adminCatalogService.getAccountTeam(account.account_id);
      res.status(200).json({
        success: true,
        data: [...team.managers, ...team.officers],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load people';
      res.status(500).json({ success: false, error: message });
    }
  }

  /**
   * POST /api/v1/accounts/me/people
   * Add an admin, officer, or collector to this client account.
   */
  async addMyPerson(req: Request, res: Response): Promise<void> {
    try {
      const account = await this.requireAccountAdmin(req, res);
      if (!account) return;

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

      const authReq = req as AuthenticatedRequest;
      const data = await clientAccessService.addPerson({
        accountId: account.account_id,
        fullName,
        email,
        role,
        pages: normalizePages(req.body?.pages, role),
        updatedBy: authReq.user?.id,
        origin: typeof req.body?.origin === 'string' ? req.body.origin : undefined,
      });
      res.status(200).json({
        success: true,
        data,
        message: data.updated
          ? 'Saved.'
          : 'They will get an email to set a password.',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to add this person';
      res.status(500).json({ success: false, error: message });
    }
  }

  private async requireAccountAdmin(req: Request, res: Response) {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return null;
    }
    const account = await accountService.resolveForSession(userId);
    const link = await userRepository.getAccountRole(userId, account.account_id);
    if (link?.role !== 'admin') {
      res.status(403).json({ success: false, error: 'Only an account admin can manage people' });
      return null;
    }
    return account;
  }

  /**
   * PUT /api/v1/accounts/me
   * Update current user's account (only account_name and account_logo)
   */
  async updateMyAccount(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
        return;
      }

      // Get user's account first
      const userAccount = await accountService.getUserAccount(userId);
      if (!userAccount) {
        res.status(404).json({
          success: false,
          error: 'Account not found',
        });
        return;
      }

      // Only allow updating account_name and account_logo
      const input: UpdateAccountInput = {
        account_name: req.body.account_name,
        account_logo: req.body.account_logo,
      };

      const account = await accountService.updateAccount(userId, userAccount.account_id, input);
      
      res.status(200).json({
        success: true,
        data: account,
        message: 'Account updated successfully',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update account';
      res.status(400).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * GET /api/v1/accounts/public/:accountId
   * Get public account info by account ID (no auth required)
   */
  async getPublicAccount(req: Request, res: Response): Promise<void> {
    try {
      const accountId = req.params.accountId;
      if (!accountId) {
        res.status(400).json({
          success: false,
          error: 'Account ID is required',
        });
        return;
      }

      const account = await accountService.getAccountById(accountId);
      if (!account) {
        res.status(404).json({
          success: false,
          error: 'Account not found',
        });
        return;
      }

      res.status(200).json({
        success: true,
        data: account,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch account';
      res.status(500).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * GET /api/v1/accounts/me/kyc
   * Get current user's account KYC information
   */
  async getMyAccountKYC(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
        return;
      }

      const userAccount = await accountService.getUserAccount(userId);
      if (!userAccount) {
        res.status(404).json({
          success: false,
          error: 'Account not found',
        });
        return;
      }

      const kyc = await accountKYCService.getKYCByAccountId(userAccount.account_id);

      res.status(200).json({
        success: true,
        data: kyc,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KYC';
      res.status(500).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * POST /api/v1/accounts/me/kyc
   * Submit or update KYC information
   */
  async submitKYC(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
        return;
      }

      const userAccount = await accountService.getUserAccount(userId);
      if (!userAccount) {
        res.status(404).json({
          success: false,
          error: 'Account not found',
        });
        return;
      }

      const input: CreateAccountKYCInput = {
        account_id: userAccount.account_id,
        account_type: req.body.account_type,
        official_name: req.body.official_name,
        business_registration_url: req.body.business_registration_url ?? null,
        passport_photo_url: req.body.passport_photo_url ?? null,
        national_id_url: req.body.national_id_url,
      };

      const kyc = await accountKYCService.submitKYC(input);

      res.status(200).json({
        success: true,
        data: kyc,
        message: 'KYC information submitted successfully',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to submit KYC';
      res.status(400).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * POST /api/v1/accounts/me/kyc/upload-url
   * Create a signed Storage upload URL for a KYC document
   */
  async createKYCUploadUrl(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
        return;
      }

      const userAccount = await accountService.getUserAccount(userId);
      if (!userAccount) {
        res.status(404).json({
          success: false,
          error: 'Account not found',
        });
        return;
      }

      const folder = typeof req.body.folder === 'string' ? req.body.folder : '';
      const fileExt = typeof req.body.fileExt === 'string' ? req.body.fileExt : '';
      const data = await accountKYCService.createDocumentUploadUrl(userId, folder, fileExt);

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to create upload URL';
      res.status(400).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * PUT /api/v1/accounts/me/kyc
   * Update KYC information
   */
  async updateKYC(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
        return;
      }

      const userAccount = await accountService.getUserAccount(userId);
      if (!userAccount) {
        res.status(404).json({
          success: false,
          error: 'Account not found',
        });
        return;
      }

      const input: UpdateAccountKYCInput = {
        account_type: req.body.account_type,
        official_name: req.body.official_name,
        business_registration_url: req.body.business_registration_url ?? null,
        passport_photo_url: req.body.passport_photo_url ?? null,
        national_id_url: req.body.national_id_url,
      };

      const kyc = await accountKYCService.updateKYC(userAccount.account_id, input);

      res.status(200).json({
        success: true,
        data: kyc,
        message: 'KYC information updated successfully',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update KYC';
      res.status(400).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * GET /api/v1/accounts/kyc/all
   * Get all KYC submissions (superadmin only)
   */
  async getAllKYC(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      await assertStaffUser(authReq.user?.id);

      const kycList = await accountKYCService.getAllKYC();

      // Enrich with account information
      const enrichedKYC = await Promise.all(
        kycList.map(async (kyc) => {
          const account = await accountService.getAccountById(kyc.account_id);
          return {
            ...kyc,
            account_name: account?.account_name || null,
            account_kyc_status: account?.kyc_status || null,
          };
        })
      );

      res.status(200).json({
        success: true,
        data: enrichedKYC,
      });
    } catch (error) {
      handleStaffError(error, res);
    }
  }

  /**
   * POST /api/v1/accounts/:accountId/kyc/verify
   * Verify a KYC submission (compliance staff)
   */
  async verifyKYC(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const profile = await assertComplianceStaff(authReq.user?.id);

      const { accountId } = req.params;

      const kyc = await accountKYCService.verifyKYC(accountId, profile.user_id);

      res.status(200).json({
        success: true,
        data: kyc,
        message: 'KYC verified successfully',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to verify KYC';
      res.status(400).json({
        success: false,
        error: message,
      });
    }
  }

  /**
   * GET /api/v1/accounts/kyc/document-url
   * Generate a signed URL for a KYC document (superadmin only)
   */
  async getKYCDocumentUrl(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      await assertStaffUser(authReq.user?.id);

      // Prefer filePath — `path` collides with Vercel's /api/:path* rewrite query.
      const rawPath = req.query.filePath ?? req.query.path;
      if (typeof rawPath !== 'string' || !rawPath.trim()) {
        res.status(400).json({
          success: false,
          error: 'Document path is required',
        });
        return;
      }

      const signedUrl = await accountKYCService.getDocumentSignedUrl(rawPath.trim());

      res.status(200).json({
        success: true,
        data: { signedUrl },
      });
    } catch (error) {
      handleStaffError(error, res);
    }
  }

  /**
   * POST /api/v1/accounts/:accountId/kyc/reject
   * Reject a KYC submission (compliance staff)
   */
  async rejectKYC(req: Request, res: Response): Promise<void> {
    try {
      const authReq = req as AuthenticatedRequest;
      const profile = await assertComplianceStaff(authReq.user?.id);

      const { accountId } = req.params;

      await accountKYCService.rejectKYC(accountId, profile.user_id);

      res.status(200).json({
        success: true,
        message: 'KYC rejected successfully',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to reject KYC';
      res.status(400).json({
        success: false,
        error: message,
      });
    }
  }
}

export const accountController = new AccountController();
