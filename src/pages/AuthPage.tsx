import { useState, type FormEvent } from 'react'
import { ArrowRight, Check, Eye, EyeOff, Lock, Mail, ShieldCheck, Sparkles, User } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { Brand } from '../components/Brand'
import { DigitalWorldMap } from '../components/DigitalWorldMap'
import { StatusMessage } from '../components/StatusMessage'

interface AuthPageProps {
  mode: 'login' | 'register' | 'recovery'
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.72-2.46 1.15-4.22 1.15-3.24 0-5.99-2.19-6.97-5.13H1.02v3.14C3.05 21.18 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.01A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.01V6.85H1.02A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.02 5.15l4.01-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.82 1.02 6.85l4.01 3.14c.98-2.94 3.73-5.24 6.97-5.24Z"
      />
    </svg>
  )
}

export function AuthPage({ mode }: AuthPageProps) {
  const isRegister = mode === 'register'
  const isRecovery = mode === 'recovery'
  const {
    authError,
    clearPasswordRecovery,
    isConfigured,
    requestPasswordReset,
    resendConfirmationEmail,
    signIn,
    signInWithGoogle,
    signUp,
    updatePassword,
  } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isForgotPassword, setIsForgotPassword] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false)
  const [showResend, setShowResend] = useState(false)
  const [isResending, setIsResending] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting || isGoogleSubmitting) return
    setError('')
    setSuccess('')
    setShowResend(false)

    if (isRecovery) {
      if (!password || password.length < 8) {
        setError('New password must be at least 8 characters long.')
        return
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.')
        return
      }
      setIsSubmitting(true)
      try {
        await updatePassword(password)
        setPassword('')
        setConfirmPassword('')
        navigate('/', { replace: true })
      } catch (recoveryError) {
        setError(
          recoveryError instanceof Error
            ? recoveryError.message
            : 'Unable to update your password. Request a new reset link and try again.',
        )
      } finally {
        setIsSubmitting(false)
      }
      return
    }

    const trimmedEmail = email.trim()
    const trimmedDisplayName = displayName.trim()

    if (isRegister && !isForgotPassword && !trimmedDisplayName) {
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

    if (isForgotPassword) {
      setIsSubmitting(true)
      try {
        await requestPasswordReset(trimmedEmail)
        setSuccess('If an account matches this email, a password reset link has been sent. Check your inbox.')
      } catch (resetError) {
        setError(
          resetError instanceof Error
            ? resetError.message
            : 'Unable to send password reset email. Please try again.',
        )
      } finally {
        setIsSubmitting(false)
      }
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

  async function handleGoogleSignIn() {
    if (isSubmitting || isGoogleSubmitting) return
    setError('')
    setSuccess('')
    setShowResend(false)
    setIsGoogleSubmitting(true)
    try {
      await signInWithGoogle()
    } catch (googleError) {
      setError(
        googleError instanceof Error
          ? googleError.message
          : 'Unable to start Google sign-in. Please try again.',
      )
      setIsGoogleSubmitting(false)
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
              {isRecovery
                ? 'ACCOUNT RECOVERY'
                : isForgotPassword
                  ? 'RESET PASSWORD'
                  : isRegister
                    ? 'GET STARTED'
                    : 'WELCOME BACK'}
            </span>
            <h2 className="auth-card-title">
              {isRecovery
                ? 'Set a new password'
                : isForgotPassword
                  ? 'Reset your password'
                  : isRegister
                    ? 'Create your account'
                    : 'Sign in to your account'}
            </h2>
            <p className="auth-card-subtitle">
              {isRecovery
                ? 'Choose a strong password for your account.'
                : isForgotPassword
                  ? 'Enter your email address and we will send you a reset link.'
                  : isRegister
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
              {isRegister && !isForgotPassword && !isRecovery && (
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

              {!isRecovery && (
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
              )}

              {!isForgotPassword && (
                <div className="auth-field">
                  <label htmlFor="password" className="auth-field-label">
                    {isRecovery ? 'New password' : 'Password'}
                  </label>
                  <div className="auth-input-container">
                    <Lock size={16} className="auth-input-icon" aria-hidden="true" />
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isRegister || isRecovery ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                      minLength={isRegister || isRecovery ? 8 : undefined}
                      maxLength={128}
                      placeholder={isRegister || isRecovery ? 'At least 8 characters' : '••••••••••••'}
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
              )}

              {isRecovery && (
                <div className="auth-field">
                  <label htmlFor="confirm-password" className="auth-field-label">
                    Confirm new password
                  </label>
                  <div className="auth-input-container">
                    <Lock size={16} className="auth-input-icon" aria-hidden="true" />
                    <input
                      id="confirm-password"
                      name="confirmPassword"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      required
                      minLength={8}
                      maxLength={128}
                      placeholder="Re-enter your new password"
                      className="auth-input auth-password-input"
                    />
                  </div>
                </div>
              )}

              {!isRegister && !isForgotPassword && !isRecovery && (
                <div className="auth-forgot-row">
                  <button
                    type="button"
                    className="auth-inline-action-btn"
                    onClick={() => {
                      setIsForgotPassword(true)
                      setError('')
                      setSuccess('')
                      setShowResend(false)
                    }}
                  >
                    Forgot password?
                  </button>
                </div>
              )}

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

              <button className="auth-submit-button" type="submit" disabled={isSubmitting || isGoogleSubmitting}>
                <span>
                  {isSubmitting
                    ? 'Please wait…'
                    : isRecovery
                      ? 'Update password'
                      : isForgotPassword
                        ? 'Send reset link'
                        : isRegister
                          ? 'Create account'
                          : 'Sign in'}
                </span>
                {!isSubmitting && <ArrowRight size={16} aria-hidden="true" />}
              </button>
            </form>
          )}

          {isConfigured && !isForgotPassword && !isRecovery && (
            <>
              <div className="auth-divider" aria-hidden="true">
                <span>or</span>
              </div>
              <button
                type="button"
                className="auth-google-button"
                onClick={() => void handleGoogleSignIn()}
                disabled={isSubmitting || isGoogleSubmitting}
              >
                <GoogleIcon />
                <span>{isGoogleSubmitting ? 'Redirecting to Google…' : 'Continue with Google'}</span>
              </button>
            </>
          )}

          {isConfigured && (
            <div className="auth-card-footer">
              {isRecovery ? (
                <p className="auth-toggle-prompt">
                  <button
                    type="button"
                    className="auth-inline-action-btn"
                    onClick={() => {
                      clearPasswordRecovery()
                      navigate('/', { replace: true })
                    }}
                  >
                    Skip and continue to workspace
                  </button>
                </p>
              ) : isForgotPassword ? (
                <p className="auth-toggle-prompt">
                  <span>Remembered your password? </span>
                  <button
                    type="button"
                    className="auth-inline-action-btn"
                    onClick={() => {
                      setIsForgotPassword(false)
                      setError('')
                      setSuccess('')
                    }}
                  >
                    Back to sign in
                  </button>
                </p>
              ) : (
                <p className="auth-toggle-prompt">
                  <span>{isRegister ? 'Already have an account? ' : 'New to AI Coder Analyzer? '}</span>
                  <Link to={isRegister ? '/login' : '/register'} className="auth-toggle-link">
                    {isRegister ? 'Sign in' : 'Create an account'}
                  </Link>
                </p>
              )}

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
