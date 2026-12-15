import { Camera, ExternalLink, MessageCircle, Star } from 'lucide-react'
import { business } from '../config/business'
import { WaveEdge } from '../components/brand/Mascot'

/**
 * Lo que el cliente hará en Google. Google no permite prellenar estrellas, texto ni foto desde un enlace,
 * así que esta página no repite el formulario: motiva, explica en tres pasos y lleva directo a la reseña (todo se hace una sola vez).
 */
export const STEPS = [
  { icon: Star, title: 'Toca tus estrellas', hint: 'Cinco si lo disfrutaste.' },
  { icon: MessageCircle, title: 'Cuéntanos qué viviste', hint: 'Una frase basta.' },
  { icon: Camera, title: 'Suma tu foto', hint: 'Opcional, pero se lee más.' },
] as const

export default function ResenaPage() {
  return (
    <div className="min-h-dvh bg-arena font-sans text-ink">
      <header className="waves waves-navy relative overflow-hidden bg-[linear-gradient(180deg,#001f35_0%,#00365a_55%,#00456f_100%)] px-4 pb-12 pt-6 text-center text-white sm:pt-10">
        <div className="relative mx-auto max-w-xl">
          <img src="/brand/parasail-cartagena-negativo.webp" alt="Parasail Cartagena" width={640} height={539} fetchPriority="high" className="mx-auto h-auto w-36 sm:w-48" />
          <h1 className="mt-4 text-balance font-brand text-[2rem] uppercase leading-[0.95] text-white sm:text-[2.8rem]">¿Cómo te fue en Cartagena?</h1>
          <p className="ribbon mt-4">Cuéntales a otros viajeros</p>
        </div>
        <WaveEdge edge="bottom" className="text-arena" />
      </header>

      <main className="bg-arena px-4 pb-14 pt-4">
        <div className="mx-auto max-w-xl space-y-7 text-center">
          <p className="text-balance text-[1.15rem] font-extrabold leading-snug text-navy">Tu opinión puede ser la que haga que alguien viva esta experiencia. Te toma menos de un minuto.</p>

          <ol aria-label="Qué vas a hacer" className="space-y-4 rounded-[1.75rem] bg-white px-5 py-6 text-left shadow-card">
            {STEPS.map(({ icon: Icon, title, hint }, i) => (
              <li key={title} className="flex items-center gap-4">
                <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-sol text-navy">
                  <Icon className="size-6" />
                </span>
                <span>
                  <span className="block text-[1.15rem] font-extrabold leading-tight text-navy">{i + 1}. {title}</span>
                  <span className="block text-[0.95rem] font-semibold text-ink/65">{hint}</span>
                </span>
              </li>
            ))}
          </ol>

          {/* Sin el enlace de Google (VITE_GOOGLE_REVIEW_URL, pendiente) no se muestra un botón que no lleva a ninguna parte. */}
          {business.googleReviewUrl ? (
            <div>
              <a href={business.googleReviewUrl} target="_blank" rel="noopener noreferrer" className="btn-cta w-full">
                Dejar mi reseña <ExternalLink aria-hidden="true" className="size-5" />
              </a>
              <p className="mt-3 text-[0.95rem] font-semibold text-navy/80">Se abre Google y allí lo haces todo en un solo paso.</p>
            </div>
          ) : (
            <p className="rounded-2xl bg-white/70 p-4 text-[0.95rem] font-semibold text-navy/80">
              Muy pronto podrás dejar tu reseña aquí. Mientras tanto, cuéntanos cómo te fue por WhatsApp: nos ayuda muchísimo.
            </p>
          )}
        </div>
      </main>
    </div>
  )
}
