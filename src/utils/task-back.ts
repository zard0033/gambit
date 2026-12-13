/**
 * 任務頁返回鍵的落點。`back` 通常是 vue-router 的 `history.state.back`（上一個路徑，冷啟動時是 null）；
 * 它是 router 的實作細節，所以這裡只把它當提示：是字串而且在 `allowed` 裡才採用，其餘一律回 `fallback`。
 * 呼叫端用 `router.replace` 前往，不用 `history.back()`（iOS standalone 空堆疊時是靜默 no-op）。
 */
export function resolveTaskBack(back: unknown, allowed: readonly string[], fallback: string): string {
  return typeof back === 'string' && allowed.includes(back) ? back : fallback
}
