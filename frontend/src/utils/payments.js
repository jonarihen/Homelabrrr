import { capital, dkk } from './energyView.js';

// Words and amounts for support payments (pages/SupportPage.jsx and pages/admin/PayPal*, Kofi*, Support*).
export const money = (ore) => (ore === null || ore === undefined ? '—' : dkk(ore));

/** What somebody typed ("50", "50,5", "50.50") as the API wants it ("50.50"), or null when it is no amount. */
export function toAmount(text) {
  const [, whole, cents = ''] = String(text ?? '').trim().match(/^(0|[1-9]\d{0,5})(?:[.,](\d{1,2}))?$/) || [];
  return whole === undefined ? null : `${whole}.${cents.padEnd(2, '0')}`;
}
/** The same in øre, without floats. */
export const toOre = (text) => { const amount = toAmount(text); return amount === null ? null : Number(amount.replace('.', '')); };

const SUBSCRIPTIONS = { APPROVAL_PENDING: ['warning', 'Not approved at PayPal yet'], APPROVED: ['warning', 'Approved, not started yet'], ACTIVE: ['ok', 'Active'], SUSPENDED: ['warning', 'Suspended by PayPal'],
  CANCELLATION_REQUESTED: ['warning', 'Cancellation not confirmed yet'], CANCELLED: ['off', 'Cancelled'], EXPIRED: ['off', 'Ended'] };
const TRANSFERS = { reported: ['warning', 'Waits for the owner'], confirmed: ['ok', 'Confirmed'], rejected: ['off', 'Rejected'], reversed: ['off', 'Reversed'] };
const words = (value) => capital(String(value || 'unknown').toLowerCase().replaceAll('_', ' '));

/** [tone, word] for a subscription and for a bank transfer. */
export const subscriptionStatus = (status) => SUBSCRIPTIONS[status] || ['off', words(status)];
export const transferStatus = (status) => TRANSFERS[status] || ['off', words(status)];
/** A subscription that is over cannot be changed or cancelled. */
export const isOver = (status) => ['CANCELLED', 'EXPIRED'].includes(status);

const POSTINGS = { gross: 'Contribution', fee: 'Payment fee', fee_credit: 'Fee returned', refund: 'Refund', reversal: 'Reversal' };
export const postingKind = (kind) => POSTINGS[kind] || words(kind);
