import {
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { AuthContext, type AuthContextValue } from './AuthContext'

function getInitialAuthErrorFromUrl(): string {
  if (typeof window === 'undefined') return ''
  try {
    const currentUrl = new URL(window.location.href)
    const hashString = window.location.hash.startsWith('#')
      ? window.location.hash.slice(1)
      : window.location.hash
    const hashParams = new URLSearchParams(hashString)
    const queryParams = currentUrl.searchParams

    const errorDesc = hashParams.get('error_description') || queryParams.get('error_description')
    const errorCode =
      hashParams.get('error_code') ||
      queryParams.get('error_code') ||
      hashParams.get('error') ||
      queryParams.get('error')

    if (errorDesc || errorCode) {
      const rawMessage = errorDesc || errorCode || ''
      const decoded = decodeURIComponent(rawMessage.replace(/\+/g, ' '))
      let friendly = decoded
      if (/otp_expired|invalid.*token|link.*expired/i.test(decoded)) {
        friendly =
          'Your confirmation link is invalid or has expired. Please request a new confirmation email or sign in.'
      }
      window.history.replaceState({}, document.title, window.location.pathname)
      return friendly
    }
  } catch (e) {
    console.warn('Unable to parse auth redirect URL params:', e)
  }
  return ''
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(Boolean(supabase))
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false)
  const [authError, setAuthError] = useState(getInitialAuthErrorFromUrl)

  useEffect(() => {
    if (!supabase) {
      return
    }
    const client = supabase

    let active = true

    // 1. Listen for auth state changes (including INITIAL_SESSION, SIGNED_IN, PASSWORD_RECOVERY, SIGNED_OUT, TOKEN_REFRESHED)
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      setSession(nextSession)
      setIsLoading(false)
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true)
        setAuthError('')
      } else if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false)
        setAuthError('')
      } else if (event === 'SIGNED_IN') {
        setAuthError('')
        if (typeof window !== 'undefined' && window.location.hash.includes('access_token')) {
          window.history.replaceState({}, document.title, window.location.pathname)
        }
      }
    })

    // 2. Ensure session resolution completes (including Supabase's built-in detectSessionInUrl handling)
    void client.auth
      .getSession()
      .then(async ({ data, error }) => {
        if (!active) return
        if (error) {
          console.error('Unable to restore the Supabase session:', error.message)
          setAuthError('We could not restore your saved session. Please sign in again.')
        } else if (data.session) {
          setSession(data.session)
          setAuthError('')
        } else if (typeof window !== 'undefined') {
          const currentUrl = new URL(window.location.href)
          const code = currentUrl.searchParams.get('code')
          if (code) {
            const { data: exchangeData, error: exchangeError } = await client.auth.exchangeCodeForSession(code)
            if (!active) return
            if (exchangeError) {
              console.error('Failed to exchange auth code:', exchangeError.message)
              setAuthError(exchangeError.message)
            } else if (exchangeData.session) {
              setSession(exchangeData.session)
              setAuthError('')
            }
            currentUrl.searchParams.delete('code')
            const cleanUrl = currentUrl.pathname + (currentUrl.search ? currentUrl.search : '')
            window.history.replaceState({}, document.title, cleanUrl)
          }
        }
        setIsLoading(false)
      })
      .catch((error: unknown) => {
        if (!active) return
        console.error('Unable to restore the Supabase session:', error)
        setAuthError('We could not restore your saved session. Please sign in again.')
        setIsLoading(false)
      })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    user: session?.user ?? null,
    isLoading,
    isConfigured: isSupabaseConfigured,
    isPasswordRecovery,
    authError,
    async signIn(email, password) {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setAuthError('')
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      if (data.session) {
        setSession(data.session)
      }
    },
    async signInWithGoogle() {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setAuthError('')
      const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}/login` : undefined
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            prompt: 'select_account',
          },
        },
      })
      if (error) throw error
    },
    async reauthenticate(password) {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      if (!session?.user.email) throw new Error('Your account does not have an email address for password verification.')
      const { data, error } = await supabase.auth.signInWithPassword({
        email: session.user.email,
        password,
      })
      if (error) throw error
      if (!data.session?.access_token) {
        throw new Error('Supabase did not issue a fresh authentication session.')
      }
      setSession(data.session)
      return data.session.access_token
    },
    async signUp(email, password, displayName) {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setAuthError('')
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            display_name: displayName,
            full_name: displayName,
          },
          emailRedirectTo: typeof window !== 'undefined' ? `${window.location.origin}/login` : undefined,
        },
      })
      if (error) throw error
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new Error('An account with this email already exists. Please sign in instead.')
      }
      if (data.session) {
        setSession(data.session)
      }
      return Boolean(data.session)
    },
    async resendConfirmationEmail(email) {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setAuthError('')
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: {
          emailRedirectTo: typeof window !== 'undefined' ? `${window.location.origin}/login` : undefined,
        },
      })
      if (error) throw error
    },
    async requestPasswordReset(email) {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setAuthError('')
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: typeof window !== 'undefined' ? `${window.location.origin}/login` : undefined,
      })
      if (error) throw error
    },
    async updatePassword(newPassword) {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setAuthError('')
      const { data, error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) throw error
      if (data.user) {
        setSession((current) => (current ? { ...current, user: data.user } : current))
      }
      setIsPasswordRecovery(false)
    },
    clearPasswordRecovery() {
      setIsPasswordRecovery(false)
    },
    async signOut() {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setSession(null)
      setIsPasswordRecovery(false)
      setAuthError('')
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
    },
  }), [authError, isLoading, isPasswordRecovery, session])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
