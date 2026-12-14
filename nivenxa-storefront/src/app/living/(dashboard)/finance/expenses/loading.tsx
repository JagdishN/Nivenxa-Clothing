import s from '@/app/living/_ui/ui.module.scss'
export default function Loading() { return <div className={s.root} role="status" aria-live="polite"><p className={s.sub}>Loading expenses…</p></div> }
