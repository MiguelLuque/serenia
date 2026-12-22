import { notFound } from 'next/navigation'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'
import { getSessionDetail } from '@/lib/server/clinician/session-detail'
import { getSessionQuestionnaireAnswers, type AnsweredQuestionnaire } from '@/lib/server/clinician/questionnaire-answers'
import { AssessmentView } from '@/components/clinician/assessment-view'

export default async function ClinicianSessionDetailPage({
  params,
}: {
  params: Promise<{ sessionId: string }>
}) {
  const { sessionId } = await params
  const supabase = await createAuthenticatedClient()
  const [detail, questionnaireAnswers] = await Promise.all([
    getSessionDetail(supabase, sessionId),
    getSessionQuestionnaireAnswers(supabase, sessionId).catch((): AnsweredQuestionnaire[] | null => {
      // The report must stay reviewable without the answers.
      console.error('[session] questionnaire answers unavailable')
      return null
    }),
  ])

  if (!detail) {
    notFound()
  }

  return <AssessmentView detail={detail} questionnaireAnswers={questionnaireAnswers} />
}
