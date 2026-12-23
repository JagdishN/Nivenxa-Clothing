import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import PageSkeleton from '@/app/living/_ui/PageSkeleton'

// While the page loads (owner, 23 Dec): the shared skeleton in the shape of this page, so nothing is blank and nothing jumps when it arrives.
export default async function Loading() {
  return <PageSkeleton label={translator(COMM, await getLang())('pageLoading')} top="filters" figures={3} lists={3} rows={0} />
}
