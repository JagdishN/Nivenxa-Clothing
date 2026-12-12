'use client'
import { useRouter } from 'next/navigation'
import { LANGS, LANG_COOKIE, type Lang } from '@/lib/living/i18n-shared'

// English, తెలుగు, हिन्दी for the resident money screens. The choice is a cookie for one year; the page re-renders on the server in that language.
export default function LanguagePicker({ current, label }: { current: Lang; label: string }) {
  const router = useRouter()
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: '0.35rem', justifyContent: 'flex-end', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
      {LANGS.map((l) => (
        <button key={l.code} type="button" lang={l.code} aria-pressed={l.code === current}
          onClick={() => { document.cookie = `${LANG_COOKIE}=${l.code}; path=/living; max-age=31536000; samesite=lax`; router.refresh() }}
          style={{ padding: '0.3rem 0.7rem', minHeight: 36, borderRadius: 999, border: '1px solid #cfc6b8', background: l.code === current ? '#2f2a26' : 'transparent', color: l.code === current ? '#fff' : 'inherit', fontSize: '0.85rem', cursor: 'pointer' }}>
          {l.native}
        </button>
      ))}
    </div>
  )
}
