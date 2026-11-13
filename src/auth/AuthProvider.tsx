import {
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { AuthContext, type AuthContextValue } from './AuthContext'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(Boolean(supabase))
  const [authError, setAuthError] = useState('')

  useEffect(() => {
    if (!supabase) {
      return
    }

    let active = true
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) setSession(nextSession)
    })

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) {
        console.error('Unable to restore the Supabase session:', error.message)
        setAuthError('We could not restore your saved session. Please sign in again.')
      } else {
        setSession(data.session)
        setAuthError('')
      }
      setIsLoading(false)
    }).catch((error: unknown) => {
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
      const { error } = await supabase.auth.signInWithPassword({ email, password })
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
          data: { display_name: displayName },
        },
      })
      if (error) throw error
      return Boolean(data.session)
    },
    async signOut() {
      if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables.')
      const { error } = await supabase.auth.signOut()
      if (error) throw error
    },
  }), [authError, isLoading, session])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
