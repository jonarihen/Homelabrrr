// The energy and payment endpoints answer with codes (INVALID_RATE). People get a
// sentence: what happened and what to do next.
const TEXT = {
  INTERNAL: 'The portal ran into a problem. Try again in a moment.',
  INVALID_REQUEST: 'Something in the form is not right. Check the fields and try again.',
  INVALID_DATE: 'One of the dates is not right.',
  INVALID_REASON: 'Write a reason of at most 1000 characters.',
  REASON_REQUIRED: 'Write a reason of at least 3 characters.',
  REVIEW_NOTE_REQUIRED: 'Write a reason of at least 3 characters.',
  RATE_LIMITED: 'That was asked too often. Try again in a few minutes.',
  NETWORK: 'The other service did not answer. Try again in a moment.',
  MALFORMED: 'The other service gave an answer the portal does not understand. Try again later.',
  CONFIG_CHANGED: 'The settings were changed in the meantime. Reload the page and try again.',
  CONFIG_VERSION_CONFLICT: 'The settings were changed in the meantime. Reload the page and try again.',
  NOT_CONFIGURED: 'This is not set up yet.',

  // Electricity
  INVALID_TOKEN: 'The token is not right.',
  RECONNECT_REQUIRED: 'ElOverblik did not accept the refresh token. Create a new one and paste it here.',
  ACCESS_REJECTED: 'ElOverblik did not accept the refresh token. Create a new one and paste it here.',
  METER_UNAUTHORIZED: 'This meter is not linked to the token. Check the link in ElOverblik, then choose the meter again.',
  INVALID_PERIOD: 'Choose a period of at most 31 days that does not lie in the future.',
  INVALID_RATE: 'Write rates as a number with at most six decimals, for example 0,125.',
  INVALID_VAT: 'Write VAT as a fraction between 0 and 1, for example 0,25.',
  INVALID_FIXED_FEE: 'The monthly fee is a whole number of øre.',
  INVALID_FIXED_FEE_SHARE: 'The share is a fraction between 0 and 1, for example 0,4.',
  INVALID_CONTRACT: 'Check the name, the source and the dates of the contract.',
  INVALID_CONTRACT_END: 'The end has to lie after the start of the contract and before its current end.',
  INVALID_CONTRACT_NOT_ACTIVE: 'This contract is not active.',
  ACTIVE_CONTRACT_NOT_FOUND: 'This contract is not active any more.',
  OVERLAPPING_CONTRACT: 'Another active contract covers part of this period. End it first, or let the new one replace it.',
  INVALID_TARIFF: 'Check the dates and the source of the tariff.',
  INVALID_TARIFF_REVISION: 'The new rate has to start within the period of the tariff.',
  OVERLAPPING_TARIFF: 'A tariff of this kind already covers part of this period.',
  FINALIZED_PERIOD: 'This would change a month that is already finalized.',
  INVALID_BILL: 'Check the period and the amount of the bill.',
  INVALID_BILLED_KWH: 'Write the kWh as a number with a dot, for example 312.5.',
  OVERLAPPING_BILL: 'A bill of this kind already covers part of this period.',
  INVALID_PAYMENT: 'The amount has to be more than what is already recorded as paid.',
  BILL_NOT_DUE: 'This bill is already paid or void.',
  BILL_NOT_FOUND: 'This bill is gone or already void.',
  INVALID_EXTRA_LOAD: 'Check the key, the name, the source and the dates.',
  INVALID_EXTRA_LOAD_WATTS: 'Write the watts as a number with at most three decimals, for example 35.',
  INVALID_EXTRA_LOAD_PERIOD: 'The end has to lie after the start.',
  OVERLAPPING_EXTRA_LOAD: 'This key already has an estimate for part of this period.',
  EXTRA_LOAD_LIMIT: 'There are too many extra loads in this month.',
  'Cannot finalize an open month': 'This month is not over yet.',
  'Incomplete calculation cannot be finalized': 'Some measurements, prices or fees are missing. Tick the box to finalize it as partial.',
  'Calculation inputs changed; preview again': 'Something changed in the meantime. Calculate the month again.',
  'Contract not found': 'No contract covers this month.',

  // Why there is no price right now
  CONTRACT_OUTSIDE_VALIDITY: 'The contract does not cover this moment.',
  FIXED_RATE_MISSING: 'The fixed rate of the contract is missing.',
  CURRENT_SPOT_UNAVAILABLE: 'The spot price of this hour is not known.',
  RETAIL_TERMS_INCOMPLETE: 'The margin, the VAT or the charges of the contract are missing.',
  TARIFF_COMPONENTS_INVALID: 'The charges of the contract are not right.',

  // Payments
  LIVE_CONFIRMATION_REQUIRED: 'Confirm that this is the live account.',
  CHECKOUT_DISABLED: 'PayPal is switched off right now.',
  CHECKOUT_RATE_LIMIT: 'You have started too many payments in the last hour. Try again later.',
  RESYNC_RATE_LIMIT: 'The last run was less than five minutes ago. Try again in a few minutes.',
  INVALID_AMOUNT: 'Check the amount.',
  AMOUNT_OUT_OF_RANGE: 'The amount is too small or too large.',
  INVALID_CONFIG: 'Check the fields. A new client ID also needs its secret.',
  ACTIVE_SUBSCRIPTIONS: 'Members still have running subscriptions on this account. Cancel them first.',
  MONTHLY_DISABLED: 'Monthly contributions are not available right now.',
  MONTHLY_AMOUNT_NOT_OFFERED: 'This monthly amount is not offered any more. Reload the page.',
  MONTHLY_AMOUNT_UNCHANGED: 'That is already your monthly amount.',
  MONTHLY_PLAN_EXISTS: 'This amount is already offered.',
  SUBSCRIPTION_EXISTS: 'You already have a monthly contribution. Change or cancel it below.',
  SUBSCRIPTION_NOT_FOUND: 'This subscription does not exist any more.',
  SUBSCRIPTION_CANCELLATION_UNCONFIRMED: 'PayPal has not confirmed the cancellation yet. Try again later.',
  BANK_TRANSFER_DISABLED: 'Bank transfer reports are switched off right now, so this transfer was not reported.',
  PRODUCT_REQUIRED: 'Create the product first.',
  WEBHOOK_NOT_CONFIGURED: 'Register the webhook and save its ID first.',
  WEBHOOK_URL_MISMATCH: 'The webhook at PayPal points to another address.',
  WEBHOOK_EVENTS_MISSING: 'The webhook at PayPal does not send every event the portal needs.',
  RETURN_ORIGIN_NOT_CONFIGURED: 'The address of the portal (PORTAL_BASE_URL or ALLOWED_ORIGIN) is not set on the backend.',
  WEBHOOK_ORIGIN_INVALID: 'The address of the portal on the backend does not start with https.',
  EXPORT_TOO_LARGE: 'There are too many entries for one file.',
  REVIEW_EVENT_NOT_FOUND: 'Somebody has already handled this event.',
  REVIEW_EVENT_NOT_LINKABLE: 'This event cannot be linked to a member.',
  REVIEW_EVENT_NOT_SETTLEABLE: 'This event cannot be recorded in kroner.',
  INVALID_REFERENCE: 'Check the bank reference.',
  INVALID_USER: 'Choose a member.',
  DUPLICATE_REFERENCE: 'A transfer with this reference is already recorded.',
  DUPLICATE_PROVIDER_PAYMENT: 'This reference belongs to a PayPal payment that is already counted.',
  SIMILAR_PROVIDER_PAYMENT: 'A PayPal payment of this amount came in around the same time. If this is other money, tick the box and confirm again.',
  TOO_MANY_OPEN_REPORTS: 'You have several reports waiting already. Wait until the owner has confirmed them.',
  MANUAL_NOT_FOUND: 'This transfer does not exist any more.',
  MANUAL_ALREADY_DECIDED: 'Somebody has already handled this transfer.',
  MANUAL_NOT_CONFIRMED: 'Only a confirmed transfer can be reversed.',
  TRANSACTIONS_INCOMPLETE: 'PayPal did not hand over every payment.',
  EVENTS_INCOMPLETE: 'PayPal did not hand over every event.',
  TRANSACTION_CONFLICT: 'The same payment came in twice with different amounts.',
  ORDER_MISMATCH: 'The payment does not match what was asked for.',
  SUBSCRIPTION_MISMATCH: 'The subscription does not match what was asked for.',
  CHECK_FAILED: 'The check could not be made.',
  KOFI_NOT_CONFIGURED: 'Save the page address and the verification token first.',
  KOFI_DISABLED: 'Ko-fi is switched off right now.',
  INVALID_PAGE_URL: 'The address has to start with https://ko-fi.com/.',
  INVALID_TOKEN_FORMAT: 'This does not look like a Ko-fi verification token.',
  INVALID_EMAIL: 'That does not look like an email address.',
  EMAIL_ALREADY_LINKED: 'That email is already linked to a member.',
  TOO_MANY_EMAILS: 'The maximum number of emails is saved. Remove one first.',
  FEE_OUT_OF_RANGE: 'The fee cannot be more than the amount before fees.',
  KOFI_RECEIPT_ALREADY_REVERSED: 'This receipt is already reversed or void.',
  KOFI_RECEIPT_NOT_UNRESOLVED: 'The fee of this receipt is already entered.',
};
// The same thing under several names.
Object.assign(TEXT, { RATE_LIMIT: TEXT.RATE_LIMITED, EXPECTED_VERSION_REQUIRED: TEXT.CONFIG_CHANGED, MISSING_REASON: TEXT.INVALID_REASON });

for (const [code, name] of Object.entries({ NETWORK: 'grid tariff', SYSTEM: 'system tariff', TAX: 'electricity tax', RETAILER: 'supplier charge' })) {
  TEXT[`TARIFF_${code}_MISSING`] = `No ${name} covers this hour.`;
  TEXT[`TARIFF_${code}_OVERLAP`] = `More than one ${name} covers this hour.`;
}

for (const kind of ['CAPTURE', 'SALE', 'REFUND', 'SUBSCRIPTION', 'TRANSACTION', 'ADJUSTMENT']) TEXT[`UNLINKED_${kind}`] = 'It belongs to nothing that was started in the portal.';

const isCode = (value) => /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(value);
const words = (code) => code.toLowerCase().replaceAll('_', ' ');

/** A code in words: the sentence for it, or the words of the code itself. */
export const codeText = (code) => TEXT[code] || (isCode(String(code)) ? code[0] + words(code).slice(1) : String(code));

/** What to tell somebody about a failed request. `fallback` is a sentence that says what did not work. */
export function failureText(err, fallback) {
  const error = err?.response?.data?.error;
  if (typeof error !== 'string' || !error) return fallback;
  if (TEXT[error]) return TEXT[error];
  return isCode(error) ? `${fallback.replace(/\.$/, '')} (${words(error)}).` : error;
}
