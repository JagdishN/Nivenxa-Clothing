import { getLang } from '@/lib/living/i18n'
import { translator } from '../_ui/i18n'
import { COMM } from '../_ui/text/community'
import { LoadingState } from '../_ui/ui'

// Automatic Suspense fallback for every route under (dashboard): shown the instant a link is clicked, inside the frame (sidebar and top bar stay).
export default async function DashboardLoading() {
  return <LoadingState label={translator(COMM, await getLang())('pageLoading')} />
}
