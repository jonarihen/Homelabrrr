import { toDate } from './dates.js';
import { dkk, quantity } from './energyView.js';

// Words and rules for electricity contracts, tariffs and bills (pages/admin/Electricity*.jsx).
export const AGREEMENTS = { spot: 'Spot price and charges', fixed_all_in: 'Fixed, everything included', fixed_plus_tariffs: 'Fixed energy price and charges' };
export const CHARGES = { network: 'Grid tariff', system: 'System tariff', tax: 'Electricity tax', retailer: 'Supplier charge' };

/** '2.452500' → '2,4525 kr./kWh' */
export const rate = (value) => `${quantity(Number(value), 6)} kr./kWh`;
/** An amount in kroner for a field that wants øre, so that nobody is off by a factor of 100. */
export const oreHint = (value) => (/^\d+$/.test(value) ? `That is ${dkk(Number(value))}` : 'In øre: 150000 is 1.500,00 kr.');

const covers = (item, at) => toDate(item.valid_from) <= at && (!item.valid_to || toDate(item.valid_to) > at);

/** Whether a dated contract or tariff counts right now: [tone, word]. */
export function validity(item, now = new Date()) {
  if (item.active === false) return ['off', 'Not active'];
  if (covers(item, now)) return ['ok', 'In force'];
  return toDate(item.valid_from) > now ? ['off', 'Starts later'] : ['off', 'Ended'];
}

/** The contract whose price counts now, or the one added last. */
export const contractNow = (contracts, now = new Date()) => contracts.findLast((item) => item.active && covers(item, now)) ?? contracts.at(-1) ?? null;

/** The contract that prices a month ('2026-09'): an active one that covers a part of it, or the one added last. */
export function contractOfMonth(contracts, month) {
  const [year, number] = month.split('-').map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1));
  const end = new Date(Date.UTC(year, number, 1));
  return contracts.find((item) => item.active && toDate(item.valid_from) < end && (!item.valid_to || toDate(item.valid_to) > start)) ?? contracts.at(-1) ?? null;
}
