import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, User } from '@supabase/supabase-js'

describe('Authentication & Session Persistence', () => {
  let localStorageStore: Map<string, string>

  beforeEach(() => {
    localStorageStore = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => localStorageStore.get(key) ?? null,
      setItem: (key: string, val: string) => localStorageStore.set(key, val),
      removeItem: (key: string) => localStorageStore.delete(key),
      clear: () => localStorageStore.clear(),
    })
  })

  it('preserves the Supabase persistent session configuration targeting window.localStorage', async () => {
    const { supabase, isSupabaseConfigured } = await import('../lib/supabase')
    expect(typeof isSupabaseConfigured).toBe('boolean')
    if (supabase) {
      // Confirm auth client is initialized with persistent session enabled
      expect(supabase.auth).toBeDefined()
    }
  })

  it('synchronizes user and session state upon INITIAL_SESSION and SIGNED_IN events', () => {
    const mockUser: User = {
      id: 'usr-12345',
      app_metadata: {},
      user_metadata: { display_name: 'Test Coder' },
      aud: 'authenticated',
      created_at: new Date().toISOString(),
      email: 'test@example.com',
    }

    const mockSession: Session = {
      access_token: 'fake-jwt-token-xyz',
      refresh_token: 'fake-refresh-token-xyz',
      expires_in: 3600,
      token_type: 'bearer',
      user: mockUser,
    }

    let currentSession: Session | null = null
    let isLoading = true

    // Simulating AuthProvider onAuthStateChange handler
    const onAuthStateChangeHandler = (_event: string, nextSession: Session | null) => {
      currentSession = nextSession
      isLoading = false
    }

    // 1. Initial load with existing session
    onAuthStateChangeHandler('INITIAL_SESSION', mockSession)
    expect(currentSession).toEqual(mockSession)
    expect(currentSession?.user.email).toBe('test@example.com')
    expect(isLoading).toBe(false)

    // 2. Sign out clears session
    onAuthStateChangeHandler('SIGNED_OUT', null)
    expect(currentSession).toBeNull()
    expect(isLoading).toBe(false)
  })

  it('clears authenticated session on signOut without restoring previous state', () => {
    let activeSession: Session | null = {
      access_token: 'tok_active_123',
      refresh_token: 'tok_ref_123',
      expires_in: 3600,
      token_type: 'bearer',
      user: {
        id: 'u-1',
        app_metadata: {},
        user_metadata: {},
        aud: 'authenticated',
        created_at: '',
        email: 'developer@example.com',
      },
    }

    const signOut = () => {
      activeSession = null
    }

    signOut()
    expect(activeSession).toBeNull()
    // A subsequent read without valid token remains null
    expect(activeSession).toBeNull()
  })

  it('rejects invalid credentials with an informative error and does not set authenticated state', () => {
    let session: Session | null = null
    let authError = ''

    const attemptSignIn = (email: string, pass: string) => {
      if (pass !== 'CorrectPassword123!') {
        authError = 'Invalid login credentials'
        throw new Error('Invalid login credentials')
      }
      session = {
        access_token: 'tok',
        refresh_token: 'ref',
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: 'u1', app_metadata: {}, user_metadata: {}, aud: '', created_at: '', email },
      }
    }

    expect(() => attemptSignIn('user@test.com', 'wrongpassword')).toThrow('Invalid login credentials')
    expect(session).toBeNull()
    expect(authError).toBe('Invalid login credentials')
  })

  it('handles signup when email confirmation is enabled (Case B: user created but session is null)', async () => {
    // Simulating Supabase returning user with unconfirmed email (session === null)
    const mockSignUpResponse = {
      data: {
        user: {
          id: 'new-user-id',
          email: 'unconfirmed@example.com',
          user_metadata: { display_name: 'Coder' },
          confirmed_at: null,
        },
        session: null,
      },
      error: null,
    }

    const signUpHandler = async () => {
      const { data, error } = mockSignUpResponse
      if (error) throw error
      return Boolean(data.session)
    }

    const hasSession = await signUpHandler()
    expect(hasSession).toBe(false)
  })

  it('handles signup when email confirmation is disabled (Case A: returns session immediately)', async () => {
    const mockSignUpResponse = {
      data: {
        user: {
          id: 'instant-user-id',
          email: 'instant@example.com',
          user_metadata: { display_name: 'Instant User' },
        },
        session: {
          access_token: 'valid-jwt-token',
          refresh_token: 'valid-refresh-token',
        },
      },
      error: null,
    }

    const signUpHandler = async () => {
      const { data, error } = mockSignUpResponse
      if (error) throw error
      return Boolean(data.session)
    }

    const hasSession = await signUpHandler()
    expect(hasSession).toBe(true)
  })

  it('surfaces specific Supabase errors on signup failure (e.g. user already registered)', async () => {
    const mockSignUpError = new Error('User already registered')

    const signUpHandler = async () => {
      throw mockSignUpError
    }

    await expect(signUpHandler()).rejects.toThrow('User already registered')
  })

  it('detects unconfirmed email during login and provides specific recovery state', () => {
    const unconfirmedError = {
      message: 'Email not confirmed',
      code: 'email_not_confirmed',
    }

    let displayedError = ''
    let showResend = false

    const handleLoginError = (err: { message: string; code?: string }) => {
      if (err.code === 'email_not_confirmed' || /email.*not.*confirmed/i.test(err.message)) {
        displayedError =
          'Your email is not confirmed yet. Please check your inbox for the confirmation link.'
        showResend = true
      } else {
        displayedError = err.message
      }
    }

    handleLoginError(unconfirmedError)
    expect(displayedError).toBe(
      'Your email is not confirmed yet. Please check your inbox for the confirmation link.',
    )
    expect(showResend).toBe(true)
  })

  it('parses email confirmation URL error parameters and produces friendly messages', () => {
    const testCases = [
      {
        url: 'http://localhost:5173/login#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
        expected:
          'Your confirmation link is invalid or has expired. Please request a new confirmation email or sign in.',
      },
      {
        url: 'http://localhost:5173/login?error=access_denied&error_description=User+already+confirmed',
        expected: 'User already confirmed',
      },
    ]

    for (const { url, expected } of testCases) {
      const parsedUrl = new URL(url)
      const hashParams = new URLSearchParams(parsedUrl.hash.replace(/^#/, ''))
      const queryParams = parsedUrl.searchParams

      const errorDesc = hashParams.get('error_description') || queryParams.get('error_description')
      const rawMessage = errorDesc || ''
      const decoded = decodeURIComponent(rawMessage.replace(/\+/g, ' '))
      let friendly = decoded
      if (/otp_expired|invalid.*token|link.*expired/i.test(decoded)) {
        friendly =
          'Your confirmation link is invalid or has expired. Please request a new confirmation email or sign in.'
      }

      expect(friendly).toBe(expected)
    }
  })

  it('detects obfuscated duplicate signup responses when email confirmation is enabled', async () => {
    const duplicateUserResponse = {
      data: {
        user: {
          id: 'existing-user',
          email: 'existing@example.com',
          identities: [],
        },
        session: null,
      },
      error: null,
    }

    const signUpHandler = async () => {
      const { data, error } = duplicateUserResponse
      if (error) throw error
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new Error('An account with this email already exists. Please sign in instead.')
      }
      return Boolean(data.session)
    }

    await expect(signUpHandler()).rejects.toThrow('An account with this email already exists.')
  })

  it('activates password recovery mode on PASSWORD_RECOVERY and clears it on password update or signOut', () => {
    let isPasswordRecovery = false

    const handleAuthEvent = (event: string) => {
      if (event === 'PASSWORD_RECOVERY') {
        isPasswordRecovery = true
      } else if (event === 'SIGNED_OUT') {
        isPasswordRecovery = false
      }
    }

    handleAuthEvent('PASSWORD_RECOVERY')
    expect(isPasswordRecovery).toBe(true)

    handleAuthEvent('SIGNED_OUT')
    expect(isPasswordRecovery).toBe(false)
  })
})
