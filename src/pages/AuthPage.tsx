import { useState, type FormEvent } from 'react'
import { ArrowRight, Check, Eye, EyeOff, Lock, Mail, ShieldCheck, Sparkles, User } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { Brand } from '../components/Brand'
import { DigitalWorldMap } from '../components/DigitalWorldMap'
import { StatusMessage } from '../components/StatusMessage'

interface AuthPageProps {
  mode: 'login' | 'register'
}

export function AuthPage({ mode }: AuthPageProps) {
  const isRegister = mode === 'register'
  const { authError, isConfigured, resendConfirmationEmail, signIn, signUp } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showResend, setShowResend] = useState(false)
  const [isResending, setIsResending] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting) return
    setError('')
    setSuccess('')
    setShowResend(false)

    const trimmedEmail = email.trim()
    const trimmedDisplayName = displayName.trim()

    if (isRegister && !trimmedDisplayName) {
      setError('Enter your name to create an account.')
      return
    }

    if (!trimmedEmail) {
      setError('Enter your email address.')
      return
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(trimmedEmail)) {
      setError('Please enter a valid email address.')
      return
    }

    if (!password) {
      setError('Enter your password.')
      return
    }

    if (isRegister && password.length < 8) {
      setError('Password must be at least 8 characters long.')
      return
    }

    setIsSubmitting(true)

    try {
      if (isRegister) {
        const hasSession = await signUp(trimmedEmail, password, trimmedDisplayName)
        if (hasSession) {
          navigate('/', { replace: true })
        } else {
          setSuccess('Check your email to confirm your account before signing in.')
          setPassword('')
        }
      } else {
        await signIn(trimmedEmail, password)
        navigate('/', { replace: true })
      }
    } catch (submitError) {
      const message = submitError instanceof Error ? submitError.message : String(submitError ?? '')
      const errorCode = (submitError as { code?: string })?.code

      if (errorCode === 'email_not_confirmed' || /email.*not.*confirmed/i.test(message)) {
        setError('Your email is not confirmed yet. Please check your inbox for the confirmation link.')
        setShowResend(true)
      } else {
        setError(message || 'We could not complete your request. Please try again.')
        setShowResend(false)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleResendConfirmation() {
    const trimmedEmail = email.trim()
    if (!trimmedEmail || isResending) return
    setIsResending(true)
    setError('')
    setSuccess('')
    try {
      await resendConfirmationEmail(trimmedEmail)
      setSuccess('A new confirmation email has been sent. Please check your inbox.')
      setShowResend(false)
    } catch (resendError) {
      setError(
        resendError instanceof Error
          ? resendError.message
          : 'Unable to resend confirmation email. Please try again later.',
      )
    } finally {
      setIsResending(false)
    }
  }

  return (
    <main className="auth-layout">
      {/* Left Column: ~55% Cosmic Dark World Map & Hero Atmosphere */}
      <aside className="auth-aside">
        <DigitalWorldMap />

        <header className="auth-aside-header">
          <Brand />
        </header>

        <div className="auth-aside-content">
          <p className="auth-eyebrow">MAKE ROOM FOR DEEP WORK</p>
          <h1 className="auth-hero-headline">
            A calmer way to stay <span className="auth-focused-text">focused</span> while you code.
          </h1>
          <p className="auth-hero-description">
            A private workspace for your coding focus sessions, preferences, and progress. Start with a clear, simple foundation.
          </p>

          <div className="auth-features-list">
            <div className="auth-feature-item">
              <div className="auth-feature-icon-box">
                <ShieldCheck size={18} aria-hidden="true" />
              </div>
              <span className="auth-feature-label">Your account stays yours</span>
            </div>

            <div className="auth-feature-item">
              <div className="auth-feature-icon-box">
                <Lock size={18} aria-hidden="true" />
              </div>
              <span className="auth-feature-label">Protected, private workspace</span>
            </div>

            <div className="auth-feature-item">
              <div className="auth-feature-icon-box">
                <Sparkles size={18} aria-hidden="true" />
              </div>
              <span className="auth-feature-label">Thoughtful tools for focused coding</span>
            </div>
          </div>
        </div>

        <footer className="auth-aside-footer">
          AI Coder Analyzer · Your personal focus workspace
        </footer>
      </aside>

      {/* Right Column: ~45% Clean White / Light Lavender with Exactly ONE Login Card */}
      <section className="auth-main">
        <div className="auth-card">
          <div className="auth-card-header">
            <span className="auth-card-eyebrow">
              {isRegister ? 'GET STARTED' : 'WELCOME BACK'}
            </span>
            <h2 className="auth-card-title">
              {isRegister ? 'Create your account' : 'Sign in to your account'}
            </h2>
            <p className="auth-card-subtitle">
              {isRegister
                ? 'Set up your private workspace in just a moment.'
                : 'Enter your details to continue to your workspace.'}
            </p>
          </div>

          {authError && <StatusMessage kind="error" className="auth-error-msg">{authError}</StatusMessage>}
          {!isConfigured && (
            <StatusMessage kind="info" className="auth-error-msg">
              Authentication is not configured yet. Add your Supabase project URL and publishable anon key
              to the local environment file, then restart the app.
            </StatusMessage>
          )}

          {isConfigured && (
            <form className="auth-form" onSubmit={(event) => void handleSubmit(event)}>
              {isRegister && (
                <div className="auth-field">
                  <label htmlFor="display-name" className="auth-field-label">
                    Name
                  </label>
                  <div className="auth-input-container">
                    <User size={16} className="auth-input-icon" aria-hidden="true" />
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
                      className="auth-input"
                    />
                  </div>
                </div>
              )}

              <div className="auth-field">
                <label htmlFor="email" className="auth-field-label">
                  Email address
                </label>
                <div className="auth-input-container">
                  <Mail size={16} className="auth-input-icon" aria-hidden="true" />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    maxLength={254}
                    placeholder="you@example.com"
                    className="auth-input"
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="password" className="auth-field-label">
                  Password
                </label>
                <div className="auth-input-container">
                  <Lock size={16} className="auth-input-icon" aria-hidden="true" />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    minLength={isRegister ? 8 : undefined}
                    maxLength={128}
                    placeholder={isRegister ? 'At least 8 characters' : '••••••••••••'}
                    className="auth-input auth-password-input"
                  />
                  <button
                    type="button"
                    className="auth-password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="auth-error-container">
                  <StatusMessage kind="error" className="auth-error-msg">
                    {error}
                  </StatusMessage>
                  {showResend && (
                    <button
                      type="button"
                      className="auth-resend-inline-btn"
                      onClick={() => void handleResendConfirmation()}
                      disabled={isResending}
                    >
                      {isResending ? 'Sending confirmation email…' : 'Resend confirmation email'}
                    </button>
                  )}
                </div>
              )}
              {success && <StatusMessage kind="success" className="auth-error-msg">{success}</StatusMessage>}

              <button className="auth-submit-button" type="submit" disabled={isSubmitting}>
                <span>{isSubmitting ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}</span>
                {!isSubmitting && <ArrowRight size={16} aria-hidden="true" />}
              </button>
            </form>
          )}

          {isConfigured && (
            <div className="auth-card-footer">
              <p className="auth-toggle-prompt">
                <span>{isRegister ? 'Already have an account? ' : 'New to AI Coder Analyzer? '}</span>
                <Link to={isRegister ? '/login' : '/register'} className="auth-toggle-link">
                  {isRegister ? 'Sign in' : 'Create an account'}
                </Link>
              </p>

              <div className="auth-security-note">
                <Check size={14} className="auth-security-check" aria-hidden="true" />
                <span>Sign-in is handled securely by Supabase.</span>
              </div>
            </div>
          )}
        </div>
      </section>
    </main>
  )
}
