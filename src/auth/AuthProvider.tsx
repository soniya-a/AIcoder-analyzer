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
  const [authError, setAuthError] = useState(getInitialAuthErrorFromUrl)

  useEffect(() => {
    if (!supabase) {
      return
    }

    let active = true

    // Check for PKCE code exchange in URL
    if (typeof window !== 'undefined') {
      try {
        const currentUrl = new URL(window.location.href)
        const code = currentUrl.searchParams.get('code')
        if (code) {
          void supabase.auth
            .exchangeCodeForSession(code)
            .then(({ data, error }) => {
              if (!active) return
              if (error) {
                console.error('Failed to exchange auth code:', error.message)
                setAuthError(error.message)
              } else if (data.session) {
                setSession(data.session)
                setAuthError('')
              }
              setIsLoading(false)
              currentUrl.searchParams.delete('code')
              const cleanUrl = currentUrl.pathname + (currentUrl.search ? currentUrl.search : '')
              window.history.replaceState({}, document.title, cleanUrl)
            })
            .catch((err: unknown) => {
              if (!active) return
              console.error('Error during code exchange:', err)
              setIsLoading(false)
            })
        }
      } catch (e) {
        console.warn('Unable to parse auth redirect code param:', e)
      }
    }

    // 1. Listen for auth state changes (including INITIAL_SESSION, SIGNED_IN, SIGNED_OUT, TOKEN_REFRESHED)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      setSession(nextSession)
      setIsLoading(false)
      if (event === 'SIGNED_OUT') {
        setAuthError('')
      } else if (event === 'SIGNED_IN') {
        setAuthError('')
        if (typeof window !== 'undefined' && window.location.hash.includes('access_token')) {
          window.history.replaceState({}, document.title, window.location.pathname)
        }
      }
    })

    // 2. Fallback check to ensure session resolution even if event timing varies
    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          console.error('Unable to restore the Supabase session:', error.message)
          setAuthError('We could not restore your saved session. Please sign in again.')
        } else if (data.session) {
          setSession(data.session)
          setAuthError('')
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
    async signOut() {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      setSession(null)
      setAuthError('')
      const { error } = await supabase.auth.signOut()
      if (error) throw error
    },
  }), [authError, isLoading, session])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
