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
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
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

export default async function LivingDocumentsPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(COMM, lang)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'
  const thisMonth = monthOf(await getApartmentToday(supabase, apartment.id))

  const docs = await readAll<{ id: string; label: string; month: string; category: string | null; file_path: string }>('the documents', () => supabase.from('living_bill_documents').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('created_at', { ascending: false }).order('id'))

  const withUrls = await Promise.all(
    docs.map(async (doc) => {
      const { data } = await supabase.storage.from(BUCKET).createSignedUrl(doc.file_path, 60 * 10)
      return { ...doc, url: data?.signedUrl ?? null }
    })
  )

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '1.5rem' }}>
        {navTitle(lang, 'documents')}
      </h1>

      {canManage ? (
        <Tabs
          tabs={[
            {
              id: 'documents',
              label: t('documents'),
              badge: withUrls.length,
              content: <DocumentList docs={withUrls} canManage={canManage} deleteAction={deleteAction} lang={lang} />,
            },
            {
              id: 'upload',
              label: t('upload'),
              content: (
                <div className={theme.card}>
                  <form action={uploadAction}>
                    <div className={theme.field}>
                      <label className={theme.label} htmlFor="label">
                        {t('label')}
                      </label>
                      <input id="label" name="label" className={theme.input} placeholder={t('labelExample')} required />
                    </div>
                    <div className={theme.field}>
                      <label className={theme.label} htmlFor="category">
                        {t('categoryOptional')}
                      </label>
                      <input id="category" name="category" className={theme.input} placeholder={t('categoryExample')} />
                    </div>
                    <div className={theme.field}>
                      <label className={theme.label} htmlFor="month">
                        {t('month')}
                      </label>
                      <input id="month" name="month" type="date" className={theme.input} defaultValue={thisMonth} required />
                    </div>
                    <div className={theme.field}>
                      <input type="file" name="file" aria-label={t('file')} required />
                    </div>
                    <button type="submit" className={theme.button}>
                      {t('upload')}
                    </button>
                  </form>
                </div>
              ),
            },
          ]}
        />
      ) : (
        <DocumentList docs={withUrls} canManage={canManage} deleteAction={deleteAction} lang={lang} />
      )}
    </>
  )
}

function DocumentList({
  docs,
  canManage,
  deleteAction,
  lang,
}: {
  docs: { id: string; label: string; month: string; category: string | null; url: string | null; file_path: string }[]
  canManage: boolean
  deleteAction: (id: string, path: string) => void
  lang: Lang
}) {
  const t = translator(COMM, lang)
  return (
    <div className={homeStyles.rowList}>
      {docs.map((doc) => (
        <div key={doc.id} className={homeStyles.row}>
          <span>
            {doc.label} <span className={theme.muted}>— {formatMonthLabel(doc.month, lang)}</span>
            {doc.category && (
              <span className={theme.pillBrass} style={{ marginLeft: '0.5rem' }}>
                {doc.category}
              </span>
            )}
          </span>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            {doc.url && (
              <a href={doc.url} target="_blank" rel="noopener noreferrer">
                {t('view')}
              </a>
            )}
            {canManage && (
              <ConfirmSubmitButton
                formAction={deleteAction.bind(null, doc.id, doc.file_path)}
                confirmMessage={t('deleteNamed', { name: doc.label })}
                className={theme.iconButtonDanger}
                title={t('deleteDocument')}
              >
                <MaterialIcon name="delete" size={18} />
              </ConfirmSubmitButton>
            )}
          </div>
        </div>
      ))}
      {docs.length === 0 && <p className={theme.muted}>{t('noDocuments')}</p>}
    </div>
  )
}
