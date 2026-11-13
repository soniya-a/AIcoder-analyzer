import { ScanEye } from 'lucide-react'

interface BrandProps {
  compact?: boolean
}

export function Brand({ compact = false }: BrandProps) {
  return (
    <div className={`brand${compact ? ' brand-compact' : ''}`}>
      <span className="brand-mark" aria-hidden="true">
        <ScanEye size={20} strokeWidth={2} />
      </span>
      <span className="brand-name">
        AI Coder
        <span>Analyzer</span>
      </span>
    </div>
  )
}
