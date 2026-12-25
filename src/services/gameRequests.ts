let controller = new AbortController();

export function gameRequestSignal(): AbortSignal { return controller.signal; }
export function cancelGameRequests() {
  controller.abort(new DOMException('Game changed', 'AbortError'));
  controller = new AbortController();
}
