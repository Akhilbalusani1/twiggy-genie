export type ErrorCode =
  | 'VALIDATION_ERROR' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'EMAIL_TAKEN' | 'RATE_LIMITED'
  | 'RESTAURANT_NOT_FOUND' | 'DISH_NOT_FOUND' | 'ORDER_NOT_FOUND' | 'RESTAURANT_CLOSED'
  | 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED' | 'DIFFERENT_RESTAURANT' | 'QUANTITY_LIMIT' | 'CART_EMPTY' | 'CART_CHANGED'
  | 'CONFIRMATION_INVALID' | 'CONFIRMATION_EXPIRED' | 'CONFIRMATION_USED' | 'CONFIRMATION_STALE' | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
  | 'ORDER_NOT_CANCELLABLE' | 'LLM_NOT_CONFIGURED' | 'INTERNAL';

/** An expected failure that is safe to show to the caller. */
export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly status = 400, readonly details?: Record<string, unknown>) {
    super(message);
  }
}
