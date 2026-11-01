export function isRetryableGenerationError(error: unknown) {
  if (!(error instanceof Error)) return false;
  return error instanceof SyntaxError ||
    /Invalid question|invalid_generation|invalid_initialization|invalid_ending|incomplete_generation|generation_(?:interrupted|truncated|stream_failed|stream_missing)|Failed to parse JSON/.test(error.message) ||
    (error instanceof TypeError && /fetch|network|load failed/i.test(error.message));
}

// Free standard calls can recover once without committing a choice. Paid calls
// remain explicit so this helper can never create a second paid request.
export async function withGenerationRetry<T>(operation: () => Promise<T>, options: { standard: boolean; signal: AbortSignal; onRetry?: () => void }): Promise<T> {
  try { return await operation(); }
  catch (error) {
    if (!options.standard || options.signal.aborted || !isRetryableGenerationError(error)) throw error;
    options.onRetry?.();
    return operation();
  }
}
