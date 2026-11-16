import { FocusTimerPanel } from '../components/FocusTimerPanel'
import { FocusMonitor } from '../components/FocusMonitor'
import { PageHeading } from '../components/PageHeading'

export function FocusPage() {
  return (
    <div className="holo-page-container">
      <PageHeading
        eyebrow="Stay intentional"
        title="Focus session"
        description="Settle into one task at a time. Your timer is shared with the dashboard."
      />
      <FocusTimerPanel compact />
      <FocusMonitor />
    </div>
  )
}
