/** The Nivenxa Living mark: Peacock tile, light building. */
export default function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} width={32} height={32} viewBox="0 0 32 32" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
      <rect width="32" height="32" rx="7" fill="var(--nx-primary)" />
      <path fill="var(--nx-on-primary)" d="M7 9h18v17h-7v-4h-4v4H7zM10 12v3h3v-3zm5 0v3h3v-3zm5 0v3h2v-3zM10 17v3h3v-3zm5 0v3h3v-3zm5 0v3h2v-3z" />
    </svg>
  )
}
