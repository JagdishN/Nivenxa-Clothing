import { notFound } from 'next/navigation'

// An unknown address under /living would otherwise reach the site-wide 404, which is shared with the other NIVENXA apps and English only.
// Every real Living route is more specific than this catch-all, so it only ever answers addresses that do not exist.
export default function LivingMissing() {
  notFound()
}
