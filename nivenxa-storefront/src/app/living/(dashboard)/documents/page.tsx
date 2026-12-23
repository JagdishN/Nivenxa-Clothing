import { readAll, WITH_TOTAL, writeError } from '@/lib/living/readOrFail'
import { redirect } from 'next/navigation'
import { removeIfUnreferenced } from '@/lib/living/storageCleanup'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatMonthLabel } from '@/lib/living/format'
import { getLang, type Lang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import Find from '@/app/living/_ui/Find'
import FileBox from '@/app/living/_ui/FileBox'
import Icon from '@/app/living/_ui/Icon'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText } from '@/app/living/_ui/ui'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { getApartmentToday, monthOf } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

const BUCKET = 'living-documents'

async function uploadAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const file = formData.get('file') as File | null
  const label = String(formData.get('label') ?? '').trim()
  const month = String(formData.get('month') ?? monthOf(await getApartmentToday(supabase, apartment.id)))
  if (!file || file.size === 0 || !label) {
    await setLivingError(t('needFileLabel'))
    redirect('/living/documents')
  }

  const path = `${apartment.id}/${Date.now()}-${file!.name}`
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file!)
  if (uploadError) {
    await setLivingError(dbErrorText(uploadError.message, lang))
    redirect('/living/documents')
  }

  const { error } = await supabase.from('living_bill_documents').insert({
    apartment_id: apartment.id,
    month,
    label,
    category: String(formData.get('category') ?? '').trim() || null,
    file_path: path,
    uploaded_by: userId,
  })
  if (error) {
    await removeIfUnreferenced(supabase, BUCKET, path, 'living_bill_documents', 'file_path')   // CR-07: no orphaned file when the record was refused
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/documents')
  }
  await setLivingNotice(t('uploaded'))
  redirect('/living/documents')
}

async function deleteAction(id: string, path: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)

  // CR-07: the record goes first and the file only after it, so a refused delete never leaves a record pointing at a removed file
  const error = writeError(await supabase.from('living_bill_documents').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/documents')
  }
  await removeIfUnreferenced(supabase, BUCKET, path, 'living_bill_documents', 'file_path')
  await setLivingNotice(t('removed'))
  redirect('/living/documents')
}

type Doc = { id: string; label: string; month: string; category: string | null; file_path: string; created_at: string; url: string | null }

/** The kind of file, from the end of its name (PDF, JPG); the size is not kept, so it is not shown. */
const fileType = (path: string) => { const m = /\.([a-z0-9]{1,5})$/i.exec(path); return m ? m[1].toUpperCase() : '—' }

export default async function LivingDocumentsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [{ supabase, membership, apartment }, lang, { tab }] = await Promise.all([requireMembership(), getLang(), searchParams])
  const t = translator(COMM, lang)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'
  const thisMonth = monthOf(await getApartmentToday(supabase, apartment.id))

  const docs = await readAll<Omit<Doc, 'url'>>('the documents', () => supabase.from('living_bill_documents').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('created_at', { ascending: false }).order('id'))

  const withUrls: Doc[] = await Promise.all(
    docs.map(async (doc) => {
      const { data } = await supabase.storage.from(BUCKET).createSignedUrl(doc.file_path, 60 * 10)
      return { ...doc, url: data?.signedUrl ?? null }
    })
  )

  // the form of the Upload tab, now in its panel: the same fields, the same action (the old address tab=upload opens it)
  const upload = canManage ? (
    <SidePanel icon="upload" label={t('uploadDocument')} sub={t('uploadSeenBy', { name: apartment.name })} open={tab === 'upload'}>
      <PanelForm action={uploadAction} submit={t('upload')} emptyAfter>
        <Field id="label" label={t('label')} hint={t('labelExample')}><input id="label" name="label" className={ui.input} aria-describedby="label-hint" required /></Field>
        <Field id="category" label={t('categoryOptional')} hint={t('categoryExample')}><input id="category" name="category" className={ui.input} aria-describedby="category-hint" /></Field>
        <Field id="month" label={t('month')}><input id="month" name="month" type="date" className={ui.input} defaultValue={thisMonth} required /></Field>
        <FileBox name="file" title={t('chooseAFile')} choose={t('chooseFile')} label={t('file')} required />
      </PanelForm>
    </SidePanel>
  ) : null

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'documents')} line={t('docsLine')}>{upload}</PageTop>
      <Card icon={['money', 'folder']} title={t('allDocuments')} line={withUrls.length === 1 ? t('docOne') : t('docCount', { n: withUrls.length })} actions={withUrls.length > 0 ? <div className={l.headActions}><Find target="documents" label={t('findDocument')} /></div> : undefined}>
        <DocumentList docs={withUrls} canManage={canManage} deleteAction={deleteAction} lang={lang} />
      </Card>
    </Kit>
  )
}

function DocumentList({ docs, canManage, deleteAction, lang }: { docs: Doc[]; canManage: boolean; deleteAction: (id: string, path: string) => void; lang: Lang }) {
  const t = translator(COMM, lang)
  return (
    <div id="documents">
      <Table plain caption={t('allDocuments')} rows={docs} rowKey={(d) => d.id} empty={<p className={l.empty}>{t('noDocuments')}</p>} columns={[
        { key: 'name', label: t('name'), part: 'name', render: (d) => <span className={l.named}><span className={l.square} aria-hidden="true"><Icon name="file" size={18} /></span>{d.label}</span> },
        { key: 'category', label: t('category'), render: (d) => (d.category ? <span className={l.tag}>{d.category}</span> : '—') },
        { key: 'month', label: t('month'), render: (d) => formatMonthLabel(d.month, lang) },
        { key: 'file', label: t('file'), render: (d) => fileType(d.file_path) },
        { key: 'added', label: t('addedOn'), render: (d) => <DateText value={d.created_at} locale={DATE_LOCALE[lang]} /> },
        { key: 'actions', label: '', part: 'status', render: (d) => (
          <span className={l.actions}>
            {d.url ? <a href={d.url} target="_blank" rel="noopener noreferrer" className={buttonClass('text')}>{t('open')}</a> : null}
            {canManage ? <ConfirmSubmitButton formAction={deleteAction.bind(null, d.id, d.file_path)} confirmMessage={t('deleteNamed', { name: d.label })} className={buttonClass('text')} title={t('removeNamed', { name: d.label })}>{t('remove')}</ConfirmSubmitButton> : null}
          </span>
        ) },
      ]} />
    </div>
  )
}
