import { LoadingState } from '../_ui/ui'

// Automatic Suspense fallback for every route under (dashboard): shown the instant a link is clicked, inside the frame (sidebar and top bar stay).
export default function DashboardLoading() {
  return <LoadingState />
}
