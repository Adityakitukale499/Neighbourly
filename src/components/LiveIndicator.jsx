import { useSocketConnected } from '../socket'

// loading: the page's first load has not finished yet.
export default function LiveIndicator({ loading }) {
  const connected = useSocketConnected()

  return (
    <span className={connected ? 'live' : 'live offline'} role="status">
      <i />
      {connected ? 'Live updates' : loading ? 'Connecting…' : 'Reconnecting…'}
    </span>
  )
}
