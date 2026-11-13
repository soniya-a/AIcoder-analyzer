import { describe, expect, it } from 'vitest'
import { getErrorMessage } from './errorMessage'

describe('getErrorMessage', () => {
  it('returns an Error message', () => {
    expect(getErrorMessage(new Error('Request failed'), 'Fallback')).toBe('Request failed')
  })

  it('returns the message from a Supabase-style plain error object', () => {
    expect(getErrorMessage({ code: '42703', message: 'Column does not exist' }, 'Fallback'))
      .toBe('Column does not exist')
  })

  it('uses the fallback when the error has no usable message', () => {
    expect(getErrorMessage({ message: '' }, 'Fallback')).toBe('Fallback')
    expect(getErrorMessage(null, 'Fallback')).toBe('Fallback')
  })
})
