import { contributionRepository, Contribution, CreateContributionInput, UpdateContributionInput, ContributionWithDetails } from './contribution.repository.js';
import { fundRepository } from '../fund/fund.repository.js';
import { memberRepository } from '../member/member.repository.js';
import { accountRepository } from '../account/account.repository.js';
import { configRepository } from '../config/config.repository.js';
import { userRepository } from '../user/user.repository.js';
import { postmarkService } from '../../shared/services/postmark.service.js';
import { arkeselService } from '../../shared/services/arkesel.service.js';
import { memberService } from '../member/member.service.js';
import { memberSuspensionService } from '../member/member-suspension.service.js';
import { loginMessages } from '../../shared/login-access.js';

type ContributionSmsRecipient = {
  phone: string;
  name: string;
};

type ContributionEmailRecipient = {
  email: string;
  name: string;
};

type CreateContributionOptions = {
  allowBelowFundMinimum?: boolean;
  allowInactiveFund?: boolean;
  allowInvalidMember?: boolean;
  smsRecipient?: ContributionSmsRecipient;
  emailRecipient?: ContributionEmailRecipient;
};

function notificationChannel(config: { default_notification_channel?: string } | null): string {
  // Missing config should still notify — default product behavior is both.
  return config?.default_notification_channel || 'both';
}

function channelIncludesEmail(channel: string): boolean {
  return channel === 'email' || channel === 'both';
}

function channelIncludesSms(channel: string): boolean {
  return channel === 'sms' || channel === 'both';
}

/**
 * Send email notification to admins when a contribution is confirmed
 * 
 * This function sends emails to ALL account admins regardless of:
 * - Who recorded the transaction (received_by_user_id)
 * - Who confirmed the contribution
 * 
 * Emails are only sent if:
 * - Email notifications are enabled in config (default_notification_channel is 'email' or 'both')
 * - The contribution status is 'confirmed'
 */
async function sendContributionConfirmationEmail(contribution: Contribution): Promise<void> {
  try {
    const config = await configRepository.findByAccountId(contribution.account_id);
    if (!channelIncludesEmail(notificationChannel(config))) {
      return;
    }

    const account = await accountRepository.findByAccountId(contribution.account_id);
    const admins = await userRepository.findAdminsByAccountId(contribution.account_id);
    const fund = await fundRepository.findById(contribution.fund_id);
    const member = contribution.member_id ? await memberRepository.findById(contribution.member_id) : null;
    const receivedByUser = contribution.received_by_user_id ? await userRepository.findByUserId(contribution.received_by_user_id) : null;

    // Determine currency code (default GHS; no FX conversion, just formatting)
    const currencyCode = config?.currency_code || 'GHS';

    // Format amount
    const formattedAmount = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode,
      currencyDisplay: 'code',
    }).format(contribution.amount);

    // Format date
    const transactionDate = new Date(contribution.date_received);
    const formattedDate = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(transactionDate);

    // Prepare email content
    const memberName = member ? member.full_name || 'Anonymous' : 'Anonymous';
    const fundName = fund?.fund_name || 'Unknown Fund';
    const accountName = account?.account_name || 'Your Account';
    const paymentMethod = contribution.payment_method || (contribution.channel === 'online' ? 'Online Payment' : 'Manual');
    
    // Get recorded by info
    let recordedByInfo = '';
    if (contribution.channel === 'offline' && receivedByUser) {
      recordedByInfo = receivedByUser.full_name || receivedByUser.email || 'Unknown User';
    } else if (contribution.channel === 'online') {
      recordedByInfo = contribution.payment_method || 'Online Payment';
    }

    const subject = `Contribution Confirmed - ${formattedAmount} - ${memberName}`;

    // Use email template from config if available, otherwise use default
    let htmlBody = '';
    let textBody = '';

    if (config?.email_template) {
      // Use custom template with placeholders
      htmlBody = config.email_template
        .replace(/\{\{member_name\}\}/g, memberName)
        .replace(/\{\{amount\}\}/g, formattedAmount)
        .replace(/\{\{fund_name\}\}/g, fundName)
        .replace(/\{\{payment_method\}\}/g, paymentMethod)
        .replace(/\{\{transaction_date\}\}/g, formattedDate)
        .replace(/\{\{recorded_by\}\}/g, recordedByInfo || 'N/A')
        .replace(/\{\{account_name\}\}/g, accountName);
      
      textBody = htmlBody.replace(/<[^>]*>/g, ''); // Strip HTML tags for text version
    } else {
      // Default template
      htmlBody = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #2563eb;">Contribution Confirmed</h2>
          <p>Hello,</p>
          <p>A contribution has been confirmed for <strong>${accountName}</strong>:</p>
          <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; margin: 20px 0;">
            <p style="margin: 5px 0;"><strong>Contributor Name:</strong> ${memberName}</p>
            <p style="margin: 5px 0;"><strong>Amount:</strong> ${formattedAmount}</p>
            <p style="margin: 5px 0;"><strong>Fund:</strong> ${fundName}</p>
            <p style="margin: 5px 0;"><strong>Mode of Payment:</strong> ${paymentMethod}</p>
            <p style="margin: 5px 0;"><strong>Transaction Date:</strong> ${formattedDate}</p>
            ${contribution.channel === 'offline' && recordedByInfo ? `<p style="margin: 5px 0;"><strong>Recorded By:</strong> ${recordedByInfo}</p>` : ''}
            ${contribution.channel === 'online' ? `<p style="margin: 5px 0;"><strong>Payment Mode:</strong> ${recordedByInfo}</p>` : ''}
            ${contribution.comment ? `<p style="margin: 5px 0;"><strong>Comment:</strong> ${contribution.comment}</p>` : ''}
          </div>
          <p style="margin-top: 20px;">Thank you for using Pollean!</p>
        </body>
        </html>
      `;

      textBody = `
Contribution Confirmed

A contribution has been confirmed for ${accountName}:

Contributor Name: ${memberName}
Amount: ${formattedAmount}
Fund: ${fundName}
Mode of Payment: ${paymentMethod}
Transaction Date: ${formattedDate}
${contribution.channel === 'offline' && recordedByInfo ? `Recorded By: ${recordedByInfo}` : ''}
${contribution.channel === 'online' ? `Payment Mode: ${recordedByInfo}` : ''}
${contribution.comment ? `Comment: ${contribution.comment}` : ''}

Thank you for using Pollean!
      `.trim();
    }

    const recipients = admins
      .map((admin) => admin.email?.trim())
      .filter((email): email is string => Boolean(email));

    if (recipients.length === 0) {
      console.warn(
        `[Contribution] No admin emails for account ${contribution.account_id}; skipping admin confirmation email`
      );
      return;
    }

    const results = await Promise.allSettled(
      recipients.map((email) =>
        postmarkService.sendEmail(email, subject, htmlBody, textBody, 'contribution-confirmed')
      )
    );

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(`[Contribution] Admin email failed for ${recipients[index]}:`, result.reason);
        return;
      }
      if (!result.value.success) {
        console.error(
          `[Contribution] Admin email failed for ${recipients[index]}:`,
          result.value.error
        );
      }
    });
  } catch (error) {
    // Don't fail contribution confirmation if email fails
    console.error('Error sending contribution confirmation emails:', error);
  }
}

/**
 * Send a receipt email to the contributor (member or Paystack payer).
 * Paystack's own receipt is dashboard-controlled; Pollean always sends this when email is available.
 */
async function sendContributorReceiptEmail(
  contribution: Contribution,
  emailRecipient?: ContributionEmailRecipient
): Promise<void> {
  try {
    const config = await configRepository.findByAccountId(contribution.account_id);
    if (!channelIncludesEmail(notificationChannel(config))) {
      return;
    }

    const member = contribution.member_id
      ? await memberRepository.findById(contribution.member_id)
      : null;
    const to =
      emailRecipient?.email?.trim() ||
      member?.email?.trim() ||
      '';
    if (!to) {
      console.warn(
        `[Contribution] No contributor email for ${contribution.contribution_id}; skipping receipt`
      );
      return;
    }

    const account = await accountRepository.findByAccountId(contribution.account_id);
    const fund = await fundRepository.findById(contribution.fund_id);
    const { groupPageUrl } = await memberService.resolveAccountMessageContext(
      contribution.account_id
    );

    const currencyCode = config?.currency_code || 'GHS';
    const formattedAmount = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode,
      currencyDisplay: 'code',
    }).format(contribution.amount);
    const transactionDate = new Date(contribution.date_received);
    const formattedDate = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(transactionDate);

    const contributorName =
      emailRecipient?.name?.trim() ||
      member?.full_name?.trim() ||
      'there';
    const fundName = fund?.fund_name || 'your fund';
    const accountName = account?.account_name || 'Pollean';
    const paymentMethod =
      contribution.payment_method ||
      (contribution.channel === 'online' ? 'Paystack' : 'Manual');
    const reference = contribution.payment_reference || '—';

    const subject = `Payment receipt - ${formattedAmount} to ${fundName}`;
    const htmlBody = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #2563eb;">Payment received</h2>
        <p>Hi ${contributorName},</p>
        <p>We've received your contribution to <strong>${accountName}</strong>.</p>
        <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; margin: 20px 0;">
          <p style="margin: 5px 0;"><strong>Amount:</strong> ${formattedAmount}</p>
          <p style="margin: 5px 0;"><strong>Fund:</strong> ${fundName}</p>
          <p style="margin: 5px 0;"><strong>Payment method:</strong> ${paymentMethod}</p>
          <p style="margin: 5px 0;"><strong>Date:</strong> ${formattedDate}</p>
          <p style="margin: 5px 0;"><strong>Reference:</strong> ${reference}</p>
          ${contribution.comment ? `<p style="margin: 5px 0;"><strong>Note:</strong> ${contribution.comment}</p>` : ''}
        </div>
        <p>Track your giving here: <a href="${groupPageUrl}">${groupPageUrl}</a></p>
        <p style="margin-top: 20px;">Thank you!<br/>${accountName}<br/><span style="color:#6b7280;">Powered by Pollean</span></p>
      </body>
      </html>
    `;
    const textBody = `
Payment received

Hi ${contributorName},

We've received your contribution to ${accountName}.

Amount: ${formattedAmount}
Fund: ${fundName}
Payment method: ${paymentMethod}
Date: ${formattedDate}
Reference: ${reference}
${contribution.comment ? `Note: ${contribution.comment}` : ''}

Track your giving here: ${groupPageUrl}

Thank you!
${accountName}
Powered by Pollean
    `.trim();

    const result = await postmarkService.sendEmail(
      to,
      subject,
      htmlBody,
      textBody,
      'contributor-receipt'
    );
    if (!result.success) {
      console.error(`[Contribution] Contributor receipt failed for ${to}:`, result.error);
    }
  } catch (error) {
    console.error('Error sending contributor receipt email:', error);
  }
}

/**
 * Send SMS confirmation to the contributor when a contribution is recorded.
 *
 * SMS is sent when:
 * - The contribution status is 'confirmed'
 * - A recipient phone is available (linked member or Paystack metadata fallback)
 */
async function sendContributionConfirmationSMS(
  contribution: Contribution,
  smsRecipient?: ContributionSmsRecipient
): Promise<void> {
  try {
    const config = await configRepository.findByAccountId(contribution.account_id);
    if (!channelIncludesSms(notificationChannel(config))) {
      return;
    }

    const member = contribution.member_id
      ? await memberRepository.findById(contribution.member_id)
      : null;

    const phone = member?.phone?.trim() || smsRecipient?.phone?.trim();
    if (!phone) {
      console.warn(
        `[Contribution] No phone for contribution ${contribution.contribution_id}; skipping SMS`
      );
      return;
    }

    const fund = await fundRepository.findById(contribution.fund_id);
    const { accountName, groupPageUrl } = await memberService.resolveAccountMessageContext(
      contribution.account_id
    );

    const currencyCode = config?.currency_code || 'GHS';
    const formattedAmount = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode,
      currencyDisplay: 'code',
    }).format(contribution.amount);

    const transactionDate = new Date(contribution.date_received);
    const formattedDate = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(transactionDate);
    const formattedTime = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(transactionDate);

    const memberName = member?.full_name?.trim() || smsRecipient?.name?.trim() || 'there';
    const fundName = fund?.fund_name || 'your fund';

    let message = config?.sms_template
      ? config.sms_template
          .replace(/\{\{member_name\}\}/g, memberName)
          .replace(/\{\{amount\}\}/g, formattedAmount)
          .replace(/\{\{fund_name\}\}/g, fundName)
          .replace(/\{\{transaction_date\}\}/g, `${formattedDate} at ${formattedTime}`)
          .replace(/\{\{group_page_url\}\}/g, groupPageUrl)
          .replace(/\{\{account_name\}\}/g, accountName)
      : `Hi ${memberName}! Your ${formattedAmount} contribution to ${fundName} was received and recorded on ${formattedDate} at ${formattedTime}. Thank you for giving!\nGive, contribute and track here: ${groupPageUrl}\n\n~ ${accountName}\n\nPowered by Pollean! Your welfare and contributions platform.`;

    const result = await arkeselService.sendSMS(phone, message);
    if (!result.success) {
      console.error('[Contribution] Failed to send confirmation SMS:', result.error);
      return;
    }

  } catch (error) {
    console.error('Error sending contribution confirmation SMS:', error);
  }
}

export const contributionService = {
  async getContribution(id: string): Promise<Contribution | null> {
    return contributionRepository.findById(id);
  },

  async getContributionsByAccount(accountId: string): Promise<ContributionWithDetails[]> {
    return contributionRepository.findByAccountId(accountId);
  },

  async getContributionsByMember(memberId: string): Promise<ContributionWithDetails[]> {
    const contributions = await contributionRepository.findByMemberId(memberId);
    // Map to ContributionWithDetails format (fund_name is already included from repository)
    return contributions.map(c => ({
      ...c,
      member_name: '', // Not needed for member's own contributions
      fund_name: (c as any).fund_name || '',
    })) as ContributionWithDetails[];
  },

  async getContributionsByFund(fundId: string): Promise<ContributionWithDetails[]> {
    return contributionRepository.findByFundId(fundId);
  },

  async getPendingContributions(accountId: string): Promise<ContributionWithDetails[]> {
    return contributionRepository.findPendingByAccountId(accountId);
  },

  /**
   * @param options.allowBelowFundMinimum Set for payments already captured by a gateway.
   * The money has left the contributor's account, so the record must be kept even if the
   * fund minimum was not met.
   */
  async createContribution(
    input: CreateContributionInput,
    userId?: string,
    options: CreateContributionOptions = {}
  ): Promise<Contribution> {
    // Validate required fields
    if (!input.fund_id) {
      throw new Error('Fund ID is required');
    }
    if (!input.account_id) {
      throw new Error('Account ID is required');
    }
    if (!input.amount || input.amount <= 0) {
      throw new Error('Valid amount is required');
    }

    // Validate member exists if provided (member_id is nullable for anonymous donations)
    // Handle empty string as null
    const memberId = input.member_id && input.member_id.trim() !== '' ? input.member_id : null;
    if (memberId) {
      const member = await memberRepository.findById(memberId);
      if (!member) {
        if (options.allowInvalidMember) {
          input = { ...input, member_id: null };
        } else {
          throw new Error('Member not found');
        }
      } else if (member.account_id !== input.account_id) {
        if (options.allowInvalidMember) {
          input = { ...input, member_id: null };
        } else {
          throw new Error(loginMessages.notAMember);
        }
      } else if (await memberSuspensionService.isSuspended(member.member_id)) {
        throw new Error(loginMessages.membershipSuspended);
      }
    }

    const account = await accountRepository.findByAccountId(input.account_id);
    if (account?.status === 'suspended') {
      throw new Error(loginMessages.accountSuspended);
    }
    if (account?.status === 'inactive') {
      throw new Error(loginMessages.accountDeactivated);
    }

    // Validate fund exists
    const fund = await fundRepository.findById(input.fund_id);
    if (!fund) {
      throw new Error('Fund not found');
    }

    if (fund.account_id !== input.account_id) {
      throw new Error('Fund does not belong to this account');
    }

    if (!fund.is_active && !options.allowInactiveFund) {
      throw new Error(`Fund "${fund.fund_name}" is inactive and cannot accept contributions`);
    }

    // Check minimum amount if fund has default
    if (!options.allowBelowFundMinimum && fund.default_amount && input.amount < fund.default_amount) {
      // Use a generic message without hardcoded currency symbol
      throw new Error(`Minimum contribution for ${fund.fund_name} is ${fund.default_amount}`);
    }

    // Business rule: For offline contributions, received_by_user_id is required
    if (input.channel === 'offline' && !input.received_by_user_id && !userId) {
      throw new Error('Received by user ID is required for offline contributions');
    }

    // Business rule: For online contributions, payment_reference should be provided
    if (input.channel === 'online' && !input.payment_reference) {
      // Allow it but log warning - might be pending webhook confirmation
    }

    // Set defaults
    const contributionData: CreateContributionInput = {
      ...input,
      member_id: input.member_id && input.member_id.trim() !== '' ? input.member_id : null,
      channel: input.channel || 'offline',
      status: input.status || 'pending',
      date_received: input.date_received || new Date().toISOString(),
      received_by_user_id: input.received_by_user_id || (input.channel === 'offline' ? userId : null) || null,
    };

    const contribution = await contributionRepository.create(contributionData);
    if (!contribution) {
      throw new Error('Failed to save contribution to the database');
    }

    // Notify admins and contributor when contribution is confirmed
    if (contribution && contribution.status === 'confirmed') {
      await sendContributionConfirmationEmail(contribution);
      await sendContributorReceiptEmail(contribution, options.emailRecipient);
      await sendContributionConfirmationSMS(contribution, options.smsRecipient);
    }

    return contribution;
  },

  async updateContribution(id: string, input: UpdateContributionInput): Promise<Contribution | null> {
    const existing = await contributionRepository.findById(id);
    if (!existing) {
      throw new Error('Contribution not found');
    }

    if (input.status === 'reversed') {
      throw new Error('Use reverse to record a reversal.');
    }
    if (existing.status === 'confirmed' && input.status && input.status !== 'confirmed') {
      throw new Error('Confirmed contributions cannot change status. Reverse them instead.');
    }
    if (existing.status === 'reversed' && input.status) {
      throw new Error('Reversed contributions stay on the record.');
    }

    return contributionRepository.update(id, input);
  },

  async confirmContribution(id: string): Promise<Contribution | null> {
    const existing = await contributionRepository.findById(id);
    if (!existing) {
      throw new Error('Contribution not found');
    }

    // Only send email if status is changing from non-confirmed to confirmed
    const wasConfirmed = existing.status === 'confirmed';
    
    const contribution = await contributionRepository.update(id, { status: 'confirmed' });

    // Notify admins and contributor when contribution is confirmed
    if (contribution && !wasConfirmed && contribution.status === 'confirmed') {
      await sendContributionConfirmationEmail(contribution);
      await sendContributorReceiptEmail(contribution);
      await sendContributionConfirmationSMS(contribution);
    }

    // Note: total_contributed is calculated from contributions, not stored on member
    // If you need to store it, add total_contributed field to members table and member entity

    return contribution;
  },

  async rejectContribution(id: string): Promise<Contribution | null> {
    const existing = await contributionRepository.findById(id);
    if (!existing) {
      throw new Error('Contribution not found');
    }

    return contributionRepository.update(id, { status: 'failed' });
  },

  async reverseContribution(id: string, userId: string, reason: string): Promise<Contribution> {
    const existing = await contributionRepository.findById(id);
    if (!existing) {
      throw new Error('Contribution not found');
    }
    if (existing.status !== 'confirmed') {
      throw new Error('Only confirmed contributions can be reversed.');
    }

    const reversalReason = reason.trim();
    if (!reversalReason) {
      throw new Error('A reason is required to reverse a contribution.');
    }

    return contributionRepository.reverse(id, {
      reversal_reason: reversalReason,
      reversed_at: new Date().toISOString(),
      reversed_by_user_id: userId,
    });
  },

  async deleteContribution(id: string): Promise<boolean> {
    const existing = await contributionRepository.findById(id);
    if (!existing) {
      throw new Error('Contribution not found');
    }
    if (existing.status === 'confirmed') {
      throw new Error('Confirmed contributions cannot be deleted. Reverse them instead.');
    }
    if (existing.status === 'reversed') {
      throw new Error('Reversed contributions are kept as a record and cannot be deleted.');
    }

    const deleted = await contributionRepository.delete(id);

    // Note: total_contributed is calculated from contributions, not stored on member
    // If you need to store it, add total_contributed field to members table and member entity

    return deleted;
  },

  async getContributionStats(accountId: string): Promise<{
    pendingCount: number;
    pendingAmount: number;
  }> {
    const [pendingCount, pendingAmount] = await Promise.all([
      contributionRepository.getPendingCount(accountId),
      contributionRepository.getPendingAmount(accountId),
    ]);

    return {
      pendingCount,
      pendingAmount,
    };
  },

  async getFundContributionStats(fundId: string): Promise<{
    totalCollected: number;
    contributorCount: number;
  }> {
    const [totalCollected, contributorCount] = await Promise.all([
      contributionRepository.getTotalByFund(fundId),
      contributionRepository.getContributorCountByFund(fundId),
    ]);

    return {
      totalCollected,
      contributorCount,
    };
  },
};

