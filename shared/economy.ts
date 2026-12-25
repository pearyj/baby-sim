// Prices and generation costs are shared by the UI and server.
export const IMAGE_CREDIT_COST = 0.15;
export const PREMIUM_TURN_CREDIT_COST = 0.05;
export const PRICE_CONFIG = {
  USD: { basePrice: 299, baseCredits: 2, additionalCreditPrice: 150 },
  RMB: { basePrice: 990, baseCredits: 1, additionalCreditPrice: 990 },
} as const;

export function calculateAmountAndCredits(units: number, currency: keyof typeof PRICE_CONFIG) {
  if (!Number.isSafeInteger(units) || units < 1 || units > 20) throw new Error('invalid_pack_size');
  const cfg = PRICE_CONFIG[currency];
  return { amount: cfg.basePrice + (units - 1) * cfg.additionalCreditPrice,
    credits: cfg.baseCredits + units - 1 };
}

export const imageCountForCredits = (credits: number) => Math.floor((credits + 1e-9) / IMAGE_CREDIT_COST);

export const premiumCountForCredits = (credits: number) => Math.floor((credits + 1e-9) / PREMIUM_TURN_CREDIT_COST);

export const currencyForLanguage = (language: string): keyof typeof PRICE_CONFIG => language.toLowerCase().split(/[-_]/)[0] === 'zh' ? 'RMB' : 'USD';
