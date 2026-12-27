import { statusLabel } from '../format'

export default function StatusBadge({ status, role }) {
  return <span className={`order-badge ${status.toLowerCase()}`}>{statusLabel(status, role)}</span>
}
