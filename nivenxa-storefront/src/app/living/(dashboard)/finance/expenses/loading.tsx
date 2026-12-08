import s from '../ui.module.scss'
export default function Loading() { return <div className={s.root} role="status" aria-live="polite"><p className={s.sub}>Loading expenses…</p></div> }
