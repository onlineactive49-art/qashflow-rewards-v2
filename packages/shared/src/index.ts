export type LanguageCode = 'ar' | 'fr' | 'en';

export type WalletBucket =
  | 'available'
  | 'pending'
  | 'reversed'
  | 'points'
  | 'payout_clearing'
  | 'platform_revenue'
  | 'commission_expense'
  | 'withdrawal_fees'
  | 'cash_gateway'
  | 'supplier_payable';

export interface CurrencyDto {
  code: string;
  nameAr: string;
  nameEn: string;
  nameFr: string;
  symbolAr: string;
  symbolLatin: string;
  decimalPlaces: number;
  ratePerUsd: number;
  isActive: boolean;
}

export interface CountryDto {
  code: string;
  nameAr: string;
  nameEn: string;
  nameFr: string;
  defaultCurrencyCode: string;
  dialCode: string;
  isActive: boolean;
  codEnabled: boolean;
  cpaEnabled: boolean;
  cryptoPayoutAllowed: boolean;
  minWithdrawalMinor: number;
  defaultShippingFeeMinor: number;
}

export interface WalletSummaryDto {
  walletId: string;
  baseCurrency: string;
  displayCurrency: string;
  displaySymbol: string;
  displayDecimals: number;
  fxRateToDisplay: number;
  availableMinor: number;
  pendingMinor: number;
  reversedMinor: number;
  pointsBalance: number;
  availableDisplayFormatted: string;
  pendingDisplayFormatted: string;
  reversedDisplayFormatted: string;
}

export const ADMIN_PERMISSIONS = {
  OVERVIEW_READ: 'overview:read',
  USERS_READ: 'users:read',
  USERS_WRITE: 'users:write',
  COUNTRIES_READ: 'countries:read',
  COUNTRIES_WRITE: 'countries:write',
  CURRENCIES_READ: 'currencies:read',
  CURRENCIES_WRITE: 'currencies:write',
  PRODUCTS_READ: 'products:read',
  PRODUCTS_WRITE: 'products:write',
  SERVICES_READ: 'services:read',
  SERVICES_WRITE: 'services:write',
  SUPPLIERS_READ: 'suppliers:read',
  SUPPLIERS_WRITE: 'suppliers:write',
  INTEGRATIONS_READ: 'integrations:read',
  INTEGRATIONS_WRITE: 'integrations:write',
  ORDERS_READ: 'orders:read',
  ORDERS_WRITE: 'orders:write',
  AFFILIATE_READ: 'affiliate:read',
  AFFILIATE_WRITE: 'affiliate:write',
  COMMISSIONS_READ: 'commissions:read',
  COMMISSIONS_WRITE: 'commissions:write',
  CPA_READ: 'cpa:read',
  CPA_WRITE: 'cpa:write',
  WALLETS_READ: 'wallets:read',
  LEDGER_ADJUST: 'ledger:adjust',
  PAYOUTS_READ: 'payouts:read',
  PAYOUTS_APPROVE: 'payouts:approve',
  PAYMENTS_READ: 'payments:read',
  PAYMENTS_WRITE: 'payments:write',
  ADS_READ: 'ads:read',
  ADS_WRITE: 'ads:write',
  ANALYTICS_READ: 'analytics:read',
  FRAUD_READ: 'fraud:read',
  FRAUD_RESOLVE: 'fraud:resolve',
  NOTIFICATIONS_WRITE: 'notifications:write',
  TRANSLATIONS_WRITE: 'translations:write',
  SEO_WRITE: 'seo:write',
  PIXELS_WRITE: 'pixels:write',
  SETTINGS_READ: 'settings:read',
  SETTINGS_WRITE: 'settings:write',
  ROLES_READ: 'roles:read',
  ROLES_WRITE: 'roles:write',
  AUDIT_READ: 'audit:read',
} as const;

export type AdminPermissionKey = (typeof ADMIN_PERMISSIONS)[keyof typeof ADMIN_PERMISSIONS];

/**
 * Convert USD minor units (cents, 2 decimals) into target currency major amount and format cleanly.
 */
export function convertUsdMinorToDisplay(
  usdMinor: number,
  currency: Pick<CurrencyDto, 'code' | 'symbolAr' | 'symbolLatin' | 'decimalPlaces' | 'ratePerUsd'>,
  lang: LanguageCode = 'ar'
): { majorAmount: number; formatted: string } {
  const usdMajor = usdMinor / 100;
  const majorAmount = usdMajor * Number(currency.ratePerUsd || 1);
  const decimals = Math.max(0, Math.min(4, Number(currency.decimalPlaces ?? 2)));
  const fixed = majorAmount.toFixed(decimals);
  const [intPart, decPart] = fixed.split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const numText = decPart !== undefined ? `${groupedInt}.${decPart}` : groupedInt;

  if (lang === 'ar') {
    return { majorAmount, formatted: `${numText} ${currency.symbolAr}` };
  }
  return { majorAmount, formatted: `${currency.symbolLatin} ${numText}` };
}
