import { randomUUID } from 'crypto';
import type { AddressData, PaymentData, UserData } from './types';

/** Unique suffix so parallel workers never collide on emails. */
const unique = () => `${Date.now().toString(36)}${randomUUID().slice(0, 8)}`;

export const DEFAULT_PASSWORD = 'Passw0rd!23';

export function buildUser(overrides: Partial<UserData> = {}): UserData {
  return {
    firstName: 'Test',
    lastName: 'Shopper',
    email: `shopper.${unique()}@example.test`,
    password: DEFAULT_PASSWORD,
    ...overrides,
  };
}

export function buildAddress(overrides: Partial<AddressData> = {}): AddressData {
  return {
    fullName: 'Test Shopper',
    line1: '221B Baker Street',
    city: 'Springfield',
    state: 'IL',
    zip: '62704',
    phone: '5551234567',
    ...overrides,
  };
}

/** An expiry date a couple of years in the future, formatted MM/YY. */
export function futureExpiry(yearsAhead = 3): string {
  const d = new Date();
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String((d.getFullYear() + yearsAhead) % 100).padStart(2, '0')}`;
}

export function pastExpiry(): string {
  const d = new Date();
  return `01/${String((d.getFullYear() - 1) % 100).padStart(2, '0')}`;
}

/** Test cards understood by the demo payment gateway. */
export const CARDS = {
  visa: '4242424242424242', // valid, approved
  mastercard: '5555555555554444', // valid, approved
  declined: '4000000000000002', // valid format, always declined
  invalidLuhn: '4242424242424241', // fails checksum
} as const;

export function buildPayment(overrides: Partial<PaymentData> = {}): PaymentData {
  return {
    nameOnCard: 'Test Shopper',
    cardNumber: CARDS.visa,
    expiry: futureExpiry(),
    cvv: '123',
    ...overrides,
  };
}
