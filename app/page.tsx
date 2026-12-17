import type { Metadata } from 'next'
import Link from 'next/link'
import {
  ArrowRight,
  ChevronDown,
  ClipboardList,
  FileText,
  MessageCircleHeart,
  Phone,
} from 'lucide-react'
import { BrandOrb } from '@/components/brand/brand-mark'
import { ChatDemo } from '@/components/landing/chat-demo'
import { ClinicianPreview } from '@/components/landing/clinician-preview'
import { Reveal } from '@/components/landing/reveal'
import { TrendChart } from '@/components/landing/trend-chart'
import { isPublicRegistrationEnabled } from '@/lib/shared/auth/registration-policy'
import { URGENT_HELP_SENTENCE, UrgentHelpText } from '@/components/shared/urgent-help'
import './landing.css'


export const metadata: Metadata = {
  title: 'Serenia — Apoyo conversacional para ansiedad y ánimo bajo',
  description:
    'Serenia es un espacio de conversación con IA para explorar cómo te sientes, con cuestionarios validados y resúmenes pensados para tu profesional. No sustituye la atención sanitaria ni de urgencia.',
}

const STEPS = [
  {
    icon: MessageCircleHeart,
    title: 'Cuenta cómo estás',
    body: 'Conversas a tu ritmo, por escrito, en sesiones con principio y final. Serenia escucha, pregunta con cuidado y te ayuda a ordenar lo que sientes.',
  },
  {
    icon: ClipboardList,
    title: 'Decide si quieres un cuestionario',
    body: 'Si te resulta útil, puedes responder a preguntas sobre tu ánimo o tu ansiedad. También puedes seguir hablando.',
  },
  {
    icon: FileText,
    title: 'Consulta los resúmenes disponibles',
    body: 'Al cerrar la sesión, Serenia puede preparar un borrador para tu profesional. Solo verás el resumen si lo revisa y autoriza.',
  },
] as const

const IS = [
  'Un espacio para desahogarte y poner en palabras lo que te pasa.',
  'Un seguimiento de cómo evoluciona tu ánimo y tu ansiedad entre sesiones.',
  'Un apoyo complementario al trabajo con un profesional de la salud mental.',
] as const

const IS_NOT = [
  'Un diagnóstico ni una evaluación clínica completa.',
  'Un sustituto de tu psicólogo, tu psiquiatra o tu médico.',
  'Un servicio de urgencias: no hay una persona revisando cada conversación en tiempo real.',
] as const

const FAQ = (registrationOpen: boolean) => [
  {
    q: '¿Estoy hablando con una persona?',
    a: 'No. Las conversaciones son con un asistente de inteligencia artificial preparado para escuchar y hacer preguntas con cuidado. Puede equivocarse, y nunca te dará un diagnóstico ni te recomendará medicación.',
  },
  {
    q: '¿Qué pasa si estoy pasando por un momento muy difícil?',
    a: `Si en la conversación aparecen señales de que necesitas ayuda inmediata, Serenia te mostrará recursos de ayuda y lo dejará señalado para tu profesional. Pero no es un servicio de urgencias: ${URGENT_HELP_SENTENCE}`,
  },
  {
    q: '¿Quién puede ver lo que escribo?',
    a: 'El profesional autorizado puede consultar la conversación. Tú ves el resumen disponible cuando el profesional lo ha revisado y autorizado; no hay un plazo de revisión garantizado. Los informes clínicos internos se reservan al profesional autorizado. Tienes los detalles en la información de privacidad.',
  },
  {
    q: '¿Cómo puedo empezar?',
    a: registrationOpen ? 'Crea una cuenta y completa tu perfil para empezar. El acceso es para personas de 18 años o más en España.' : 'Ahora mismo Serenia está en un piloto privado para personas de 18 años o más en España, y el acceso es por invitación.',
  },
] as const

export default function HomePage() {
  const registrationOpen = isPublicRegistrationEnabled()

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f6f2] text-stone-800">
      <header className="bg-[#dfefec] text-[#123f3b]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-4 sm:py-5">
          <Link href="/" className="flex items-center gap-2.5 text-[1.4rem] font-semibold tracking-tight">
            <BrandOrb className="size-9" />
            Serenia
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-6 text-sm font-medium">
            <a className="hidden py-3 hover:underline md:inline-block" href="#como-funciona">Cómo funciona</a>
            <a className="hidden py-3 hover:underline md:inline-block" href="#profesionales">Profesionales</a>
            <a className="hidden py-3 hover:underline md:inline-block" href="#preguntas">Preguntas</a>
            <Link className="rounded-full border border-teal-900/40 px-5 py-2.5 hover:bg-white/60" href="/login">Iniciar sesión</Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <section className="serenia-intro px-5 text-center text-[#123f3b]">
          <div className="mx-auto max-w-3xl">
            <h1 className="landing-serif text-[clamp(2.8rem,6.2vw,5.75rem)] leading-[1.02] text-balance">
              Un espacio para contar cómo te sientes
            </h1>
            <p className="mx-auto mt-5 max-w-[33rem] text-base leading-relaxed text-pretty text-[#304e4a] sm:text-lg">
              Habla con Serenia, un asistente de IA que te ayuda a ordenar lo que te preocupa y a preparar tu próxima consulta.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3 max-[375px]:flex-col">
              <Link className="inline-flex min-h-12 items-center rounded-full bg-[#11655e] px-6 font-medium text-white hover:bg-[#0b4d48]" href={registrationOpen ? '/registro' : '/login'}>
                {registrationOpen ? 'Crear cuenta' : 'Entrar a Serenia'}
              </Link>
              <a className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white/90 px-5 font-medium ring-1 ring-teal-900/20 hover:bg-white" href="#ejemplo">
                Ver ejemplo <ChevronDown aria-hidden className="size-4" />
              </a>
            </div>
            <p className="mt-4 text-sm font-medium text-balance text-[#173f3c]">
              {registrationOpen ? 'Para personas de 18 años o más en España' : 'España · Desde 18 años · Acceso solo por invitación'}
            </p>
          </div>
        </section>

        {/* ---------- Aviso de urgencias ---------- */}
        <section aria-label="Ayuda urgente" className="border-y border-amber-200/70 bg-amber-50">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-5 text-amber-950 sm:flex-row sm:items-center sm:gap-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-100">
              <Phone className="size-5 text-amber-700" />
            </span>
            <p className="text-sm leading-relaxed">
              <UrgentHelpText linkClassName="font-semibold underline underline-offset-2" />
            </p>
          </div>
        </section>

        {/* ---------- Cómo funciona ---------- */}
        <section id="como-funciona" aria-labelledby="como-funciona-titulo" className="scroll-mt-20 bg-white">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 lg:grid-cols-2 lg:gap-20 lg:py-24">
            <div>
              <h2 id="como-funciona-titulo" className="landing-serif text-4xl leading-tight text-teal-950 sm:text-5xl">
                Cómo funciona una sesión
              </h2>
              <ol className="mt-8 space-y-7">
                {STEPS.map(step => (
                  <li key={step.title} className="flex gap-4">
                    <step.icon aria-hidden className="mt-1 size-6 shrink-0 text-teal-700" />
                    <div>
                      <h3 className="text-lg font-semibold text-stone-900">{step.title}</h3>
                      <p className="mt-1 leading-relaxed text-stone-600">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <ChatDemo />
          </div>
        </section>

        {/* ---------- Evolución ---------- */}
        <section aria-labelledby="evolucion-titulo" className="overflow-hidden">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 sm:py-28 lg:grid-cols-2">
            <Reveal>
              <p className="text-sm font-semibold uppercase tracking-wider text-teal-700">Seguimiento</p>
              <h2 id="evolucion-titulo" className="landing-serif mt-3 text-4xl leading-tight text-stone-900 sm:text-5xl">
                Cómo cambia tu ánimo con el tiempo
              </h2>
              <p className="mt-5 max-w-lg text-lg leading-relaxed text-stone-600">
                Los cuestionarios que respondes se guardan con su fecha. Así tu profesional puede ver cómo cambian
                las cosas semana a semana, con números que se calculan siempre igual.
              </p>
              <ul className="mt-6 space-y-2.5 text-stone-600">
                <li className="flex gap-3"><Dot />PHQ-9 para el ánimo y GAD-7 para la ansiedad, entre otros.</li>
                <li className="flex gap-3"><Dot />La puntuación la calcula el sistema con las reglas de cada cuestionario, no la IA.</li>
                <li className="flex gap-3"><Dot />Un historial con los resúmenes que tu profesional haya autorizado.</li>
              </ul>
            </Reveal>
            <Reveal delay={150}>
              <TrendChart />
            </Reveal>
          </div>
        </section>

        {/* ---------- Profesionales ---------- */}
        <section id="profesionales" aria-labelledby="profesionales-titulo" className="relative isolate scroll-mt-20 overflow-hidden bg-[#0c3b38] text-teal-50">
          <div aria-hidden className="absolute -right-40 -top-40 -z-10 size-[36rem] rounded-full bg-teal-500/20 blur-3xl" />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 sm:py-28 lg:grid-cols-2">
            <Reveal className="order-2 lg:order-1" delay={120}>
              <ClinicianPreview />
            </Reveal>
            <Reveal className="order-1 lg:order-2">
              <p className="text-sm font-semibold uppercase tracking-wider text-teal-300">Para profesionales</p>
              <h2 id="profesionales-titulo" className="landing-serif mt-3 text-4xl leading-tight text-white sm:text-5xl">
                Llegar a consulta con más contexto.
              </h2>
              <p className="mt-5 max-w-lg text-lg leading-relaxed text-teal-100/90">
                El profesional puede consultar las conversaciones, comparar cuestionarios y revisar las señales de riesgo. Puede corregir o rechazar los borradores antes de compartir un resumen. No hay un plazo de revisión garantizado.
              </p>
            </Reveal>
          </div>
        </section>

        {/* ---------- Qué es y qué no es ---------- */}
        <section aria-labelledby="que-es-titulo" className="bg-white">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-28">
            <Reveal className="max-w-2xl">
              <p className="text-sm font-semibold uppercase tracking-wider text-teal-700">Con los pies en el suelo</p>
              <h2 id="que-es-titulo" className="landing-serif mt-3 text-4xl leading-tight text-stone-900 sm:text-5xl">
                Qué puedes esperar de Serenia
              </h2>
            </Reveal>
            <div className="mt-12 grid gap-5 md:grid-cols-2">
              <Reveal>
                <List title="Serenia es" items={IS} tone="positive" />
              </Reveal>
              <Reveal delay={120}>
                <List title="Serenia no es" items={IS_NOT} tone="neutral" />
              </Reveal>
            </div>
            <Reveal className="mt-6 max-w-3xl text-sm leading-relaxed text-stone-500">
              <p>
                Serenia usa modelos de IA que pueden equivocarse. Si algo de lo que dice no te encaja, coméntalo con tu
                profesional. Nunca te recomendará medicación ni te dará un diagnóstico.
              </p>
            </Reveal>
          </div>
        </section>

        {/* ---------- Preguntas ---------- */}
        <section id="preguntas" aria-labelledby="preguntas-titulo" className="scroll-mt-20">
          <div className="mx-auto grid max-w-6xl gap-12 px-5 py-20 sm:py-28 lg:grid-cols-[1fr_1.4fr]">
            <Reveal>
              <p className="text-sm font-semibold uppercase tracking-wider text-teal-700">Preguntas frecuentes</p>
              <h2 id="preguntas-titulo" className="landing-serif mt-3 text-4xl leading-tight text-stone-900 sm:text-5xl">
                Antes de empezar
              </h2>
              <p className="mt-5 text-stone-600">
                Más detalle en la{' '}
                <Link className="font-medium text-teal-800 underline underline-offset-2" href="/privacidad">información de privacidad</Link>{' '}
                y los{' '}
                <Link className="font-medium text-teal-800 underline underline-offset-2" href="/terminos">términos de uso</Link>.
              </p>
            </Reveal>
            <Reveal delay={120} className="divide-y divide-stone-200 border-y border-stone-200">
              {FAQ(registrationOpen).map(item => (
                <details key={item.q} className="faq group py-5">
                  <summary className="flex items-center justify-between gap-6 text-left text-lg font-medium text-stone-900">
                    {item.q}
                    <ChevronDown className="size-5 shrink-0 text-stone-400" />
                  </summary>
                  <p className="mt-3 leading-relaxed text-stone-600">{item.a}</p>
                </details>
              ))}
            </Reveal>
          </div>
        </section>

        <section aria-labelledby="cierre-titulo" className="px-5 pb-20">
          <Reveal className="relative isolate mx-auto max-w-6xl overflow-hidden rounded-[2.5rem] bg-[#0c3b38] px-6 py-16 text-center text-white sm:py-20">
            <h2 id="cierre-titulo" className="landing-serif mx-auto max-w-2xl text-4xl leading-tight sm:text-5xl">
              Tómate un momento. Aquí no hay prisa.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-teal-100/90">
              {registrationOpen ? 'Crea una cuenta o inicia sesión para continuar.' : 'Si ya tienes una invitación, entra cuando te venga bien.'}
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3.5 font-medium text-teal-900 transition-colors hover:bg-teal-50" href="/login">
                Entrar a Serenia <ArrowRight className="size-4" />
              </Link>
              {registrationOpen && (
                <Link className="rounded-full border border-white/30 px-6 py-3.5 font-medium hover:bg-white/10" href="/registro">
                  Crear cuenta
                </Link>
              )}
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="mx-auto max-w-6xl space-y-6 px-5 py-10 text-sm text-stone-500">
          <p>
            <UrgentHelpText linkClassName="font-medium text-stone-700 underline underline-offset-2" />
          </p>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="flex items-center gap-2">
              <BrandOrb className="size-5" />
              Serenia · Prototipo en fase de pruebas. No sustituye la atención sanitaria.
            </p>
            <nav aria-label="Legal" className="flex gap-5">
              <Link className="hover:text-stone-800" href="/privacidad">Privacidad</Link>
              <Link className="hover:text-stone-800" href="/terminos">Términos de uso</Link>
              <Link className="hover:text-stone-800" href="/login">Entrar</Link>
            </nav>
          </div>
        </div>
      </footer>
    </div>
  )
}

function Dot() {
  return <span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-teal-600" />
}

function List({ title, items, tone }: { title: string; items: readonly string[]; tone: 'positive' | 'neutral' }) {
  return (
    <div className={`h-full rounded-3xl border p-7 ${tone === 'positive' ? 'border-teal-100 bg-teal-50/50' : 'border-stone-200 bg-[#fbfaf8]'}`}>
      <h3 className="text-lg font-semibold text-stone-900">{title}</h3>
      <ul className="mt-5 space-y-3.5">
        {items.map(item => (
          <li key={item} className="flex gap-3 leading-relaxed text-stone-600">
            <span
              aria-hidden
              className={`mt-2 size-2 shrink-0 rounded-full ${tone === 'positive' ? 'bg-teal-500' : 'bg-stone-400'}`}
            />
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}
