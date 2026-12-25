export interface CreditInfo {
  credits: number;
  bypass?: boolean;
}

export interface CheckoutSessionRequest {
  anonId: string;
  email?: string;
  lang: string;
  donatedUnits: number;
  kidId?: string;
  requestId?: string;
  isMobile?: boolean;
  /** Indicates whether the client device supports Apple Pay (iOS/macOS Safari). */
  isAppleDevice?: boolean;
}

export interface CheckoutSessionResponse {
  success: boolean;
  sessionId?: string;
  url?: string | null;
  clientSecret?: string | null;
  error?: string;
  message?: string;
}

export interface PaymentConfig {
  basePrice: number;
  baseCredits: number;
  additionalCreditPrice: number;
}

export interface PaymentStore {
  anonId: string;
  credits: number;
  isLoading: boolean;
  error: string | null;
  
  // Actions
  initializeAnonymousId: () => void;
  fetchCredits: (email?: string) => Promise<void>;
  createCheckoutSession: (request: CheckoutSessionRequest) => Promise<CheckoutSessionResponse>;
  consumeCredit: () => boolean;
} 