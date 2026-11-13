import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import type { ReactNode } from 'react'

interface StatusMessageProps {
  kind: 'error' | 'success' | 'info'
  children: ReactNode
  className?: string
}

const icons = {
  error: AlertCircle,
  success: CheckCircle2,
  info: Info,
}

export function StatusMessage({ kind, children, className = '' }: StatusMessageProps) {
  const Icon = icons[kind]
  return (
    <div className={`alert alert-${kind} ${className}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}
