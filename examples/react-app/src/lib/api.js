// A stand-in for a backend: async, seedable from tests, and able to fail.
//
// Tests seed it by writing `pulseboard_seed` to localStorage before the page loads
// (see tests/ui/workspace.hooks.mjs):
//   { planName?: string, invoices?: 'ok' | 'empty' | 'error' }

import { isBug } from './bugs.js';

const LATENCY_MS = 180;

const INVOICES = [
  { id: 'INV-2026-104', customer: 'Northwind Traders International Holdings', date: '2026-12-01', amount: 1240, status: 'Overdue' },
  { id: 'INV-2026-103', customer: 'Acme Mobile', date: '2026-11-18', amount: 49, status: 'Paid' },
  { id: 'INV-2026-102', customer: 'Acme Analytics', date: '2026-11-02', amount: 199, status: 'Overdue' },
  { id: 'INV-2026-101', customer: 'Acme Core', date: '2026-10-20', amount: 49, status: 'Paid' },
  { id: 'INV-2026-100', customer: 'Globex', date: '2026-10-04', amount: 640, status: 'Paid' },
];

const MEMBERS = [
  { name: 'Elena Novak', email: 'elena@acme.dev', role: 'Admin' },
  { name: 'Marcus Chen', email: 'marcus@acme.dev', role: 'Editor' },
  { name: 'Priya Patel', email: 'priya@acme.dev', role: 'Viewer' },
];

function readSeed() {
  try {
    return JSON.parse(window.localStorage.getItem('pulseboard_seed')) || {};
  } catch {
    return {};
  }
}

const seed = readSeed();
let invoiceRequests = 0;

export const initialPlan = seed.planName || 'Starter Plan';
export const initialMembers = MEMBERS;

export async function fetchInvoices() {
  invoiceRequests++;
  if (isBug('stuck-loading')) return new Promise(() => {});
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  // The first request fails, so "Try again" has something to recover from.
  if (seed.invoices === 'error' && invoiceRequests === 1) throw new Error('Billing service is unavailable');
  return seed.invoices === 'empty' ? [] : INVOICES;
}

export const formatMoney = (amount) => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
