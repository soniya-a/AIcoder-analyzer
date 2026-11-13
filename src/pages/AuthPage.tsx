import { useState, type FormEvent } from 'react'
import { ArrowRight, Check, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { Brand } from '../components/Brand'
import { StatusMessage } from '../components/StatusMessage'

interface AuthPageProps {
  mode: 'login' | 'register'
}

export function AuthPage({ mode }: AuthPageProps) {
  const isRegister = mode === 'register'
  const { authError, isConfigured, signIn, signUp } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSuccess('')
    if (isRegister && !displayName.trim()) {
      setError('Enter your name to create an account.')
      return
    }
    setIsSubmitting(true)

    try {
      if (isRegister) {
        const hasSession = await signUp(email.trim(), password, displayName.trim())
        if (hasSession) {
          navigate('/', { replace: true })
        } else {
          setSuccess('Your account was created. Check your email to confirm your address, then sign in.')
        }
      } else {
        await signIn(email.trim(), password)
        navigate('/', { replace: true })
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'We could not complete your request. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-layout">
      <aside className="auth-aside">
        <Brand />
        <div className="auth-aside-content">
          <p className="eyebrow">Make room for deep work</p>
          <h2>A calmer way to stay focused while you code.</h2>
          <p>
            A private workspace for your coding focus sessions, preferences, and progress.
            Start with a clear, simple foundation.
          </p>
          <div className="auth-highlights">
            <div className="auth-highlight"><ShieldCheck size={17} /> Your account stays yours</div>
            <div className="auth-highlight"><LockKeyhole size={17} /> Protected, private workspace</div>
            <div className="auth-highlight"><Sparkles size={17} /> Thoughtful tools for focused coding</div>
          </div>
        </div>
        <footer>AI Coder Analyzer · Your personal focus workspace</footer>
      </aside>
      <section className="auth-main">
        <div className="auth-card">
          <div className="auth-heading">
            <p className="eyebrow">{isRegister ? 'Get started' : 'Welcome back'}</p>
            <h1>{isRegister ? 'Create your account' : 'Sign in to your account'}</h1>
            <p>
              {isRegister
                ? 'Set up your private workspace in just a moment.'
                : 'Enter your details to continue to your workspace.'}
            </p>
          </div>

          {authError && <StatusMessage kind="error" className="auth-error">{authError}</StatusMessage>}
          {!isConfigured && (
            <StatusMessage kind="info" className="auth-error">
              Authentication is not configured yet. Add your Supabase project URL and publishable anon key
              to the local environment file, then restart the app.
            </StatusMessage>
          )}

          {isConfigured && (
            <form className="auth-form" onSubmit={(event) => void handleSubmit(event)}>
              {isRegister && (
                <div className="field">
                  <label htmlFor="display-name">Name</label>
                  <input
                    id="display-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    required
                    maxLength={80}
                    placeholder="Your name"
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="email">Email address</label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  maxLength={254}
                  placeholder="you@example.com"
                />
              </div>
              <div className="field">
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  minLength={isRegister ? 8 : undefined}
                  maxLength={128}
                  placeholder={isRegister ? 'At least 8 characters' : 'Your password'}
                />
              </div>
              {error && <StatusMessage kind="error" className="auth-error">{error}</StatusMessage>}
              {success && <StatusMessage kind="success" className="auth-error">{success}</StatusMessage>}
              <button className="button-primary" type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}
                {!isSubmitting && <ArrowRight size={15} aria-hidden="true" />}
              </button>
            </form>
          )}

          {isConfigured && (
            <p className="auth-switch">
              {isRegister ? 'Already have an account? ' : 'New to AI Coder Analyzer? '}
              <Link to={isRegister ? '/login' : '/register'}>
                {isRegister ? 'Sign in' : 'Create an account'}
              </Link>
            </p>
          )}
          {isConfigured && <div className="auth-switch"><Check size={13} /> Sign-in is handled securely by Supabase.</div>}
        </div>
      </section>
    </main>
  )
}
