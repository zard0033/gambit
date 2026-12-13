import { describe, it, expect } from 'vitest'
import { resolveTaskBack } from '@/utils/task-back'

describe('resolveTaskBack', () => {
  const ALLOWED = ['/'] as const
  const FALLBACK = '/learn'

  it('test_resolveTaskBack_allowedPath_returnsIt', () => {
    expect(resolveTaskBack('/', ALLOWED, FALLBACK)).toBe('/')
  })

  it('test_resolveTaskBack_pathNotAllowed_returnsFallback', () => {
    expect(resolveTaskBack('/learn/pawn-basics', ALLOWED, FALLBACK)).toBe(FALLBACK)
  })

  it('test_resolveTaskBack_null_returnsFallback', () => {
    expect(resolveTaskBack(null, ALLOWED, FALLBACK)).toBe(FALLBACK)
  })

  it('test_resolveTaskBack_undefined_returnsFallback', () => {
    expect(resolveTaskBack(undefined, ALLOWED, FALLBACK)).toBe(FALLBACK)
  })

  it('test_resolveTaskBack_nonString_returnsFallback', () => {
    expect(resolveTaskBack(42, ALLOWED, FALLBACK)).toBe(FALLBACK)
  })
})
