import { Roseton, SunHorizon, VelaBands } from "@/components/brand/graphics";
import { concepto, esencia, personalidad, posicionamiento, valores } from "@/brand/strategy";
import { BookSection, Spec } from "./Book";

export function SecConcepto() {
  return (
    <BookSection id="concepto" n="01" title="Concepto de marca" lead={concepto.texto}>
      <div className="relative overflow-hidden rounded-[32px] bg-abismo p-10 text-espuma sm:p-16">
        <VelaBands className="pointer-events-none absolute -bottom-24 -right-28 w-[520px] opacity-70" weight={0.9} />
        <p className="label text-sol">Concepto creativo</p>
        <p className="display relative z-10 mt-4 max-w-[12ch] text-[clamp(2.4rem,6vw,5rem)] leading-[0.95]">{concepto.nombre}</p>
        <p className="mt-6 max-w-xl text-xl text-espuma/80">{concepto.idea}</p>
        <p className="label mt-12 text-espuma/60">Claim · {concepto.claim}</p>
      </div>
    </BookSection>
  );
}

export function SecEsencia() {
  return (
    <BookSection id="esencia" n="02" title="Esencia de marca">
      <div className="grid gap-5 md:grid-cols-3">
        <div className="rounded-[28px] bg-marino p-8 text-espuma md:col-span-3">
          <p className="label text-sol">Esencia</p>
          <p className="display mt-4 text-[clamp(2rem,5vw,4rem)]">{esencia.palabras}</p>
        </div>
        <div className="rounded-[28px] bg-espuma p-8">
          <p className="label text-azul">Promesa</p>
          <p className="mt-3 text-xl font-semibold text-marino">{esencia.promesa}</p>
        </div>
        <div className="rounded-[28px] bg-espuma p-8 md:col-span-2">
          <p className="label text-azul">Propósito</p>
          <p className="mt-3 text-xl text-tinta/80">{esencia.proposito}</p>
        </div>
      </div>
    </BookSection>
  );
}

export function SecPersonalidad() {
  return (
    <BookSection
      id="personalidad"
      n="03"
      title="Personalidad"
      lead={`${personalidad.arquetipo.primario} que es también ${personalidad.arquetipo.secundario.toLowerCase()}. ${personalidad.arquetipo.matiz}: aventura con hospitalidad, emoción con calma.`}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {personalidad.rasgos.map((r) => (
          <div key={r.si} className="rounded-[24px] bg-espuma p-7">
            <p className="display text-2xl text-marino">{r.si}</p>
            <p className="label mt-2 text-[#E5484D]/80">no {r.no}</p>
            <p className="mt-4 text-tinta/75">{r.nota}</p>
          </div>
        ))}
      </div>
    </BookSection>
  );
}

export function SecValores() {
  return (
    <BookSection id="valores" n="04" title="Valores" tone="dark">
      <ol className="grid gap-8 md:grid-cols-5">
        {valores.map((v, i) => (
          <li key={v.titulo} className="border-t border-espuma/20 pt-6">
            <p className="label text-sol">0{i + 1}</p>
            <p className="display mt-3 text-xl">{v.titulo}</p>
            <p className="mt-3 text-sm leading-relaxed text-espuma/75">{v.texto}</p>
          </li>
        ))}
      </ol>
    </BookSection>
  );
}

export function SecPosicionamiento() {
  return (
    <BookSection id="posicionamiento" n="05" title="Posicionamiento" lead={posicionamiento.statement}>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[.7fr_1.3fr]">
        <div className="space-y-6">
          <Spec k="Territorio" v={<span className="text-xl font-semibold text-marino">{posicionamiento.territorio}</span>} />
          <Spec
            k="No somos"
            v={
              <ul className="space-y-1">
                {posicionamiento.noSomos.map((x) => (
                  <li key={x}>— {x}</li>
                ))}
              </ul>
            }
          />
          <div className="relative mt-6 hidden h-56 lg:block">
            <Roseton className="absolute left-0 top-0 h-56 w-56" />
            <SunHorizon className="absolute bottom-0 left-40 h-16 w-32 text-marino/30" />
          </div>
        </div>
        <div className="overflow-hidden rounded-[28px] bg-espuma">
          <div className="grid grid-cols-2 bg-marino text-espuma">
            <p className="label p-5">La categoría</p>
            <p className="label bg-sol p-5 text-marino">Parasail Cartagena</p>
          </div>
          {posicionamiento.diferenciacion.map((d) => (
            <div key={d.nosotros} className="grid grid-cols-2 border-t border-marino/10">
              <p className="p-5 text-tinta/60">{d.categoria}</p>
              <p className="bg-cielo/40 p-5 font-semibold text-marino">{d.nosotros}</p>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-8 text-sm text-grafito">
        Base: investigación de operadores de parasail y marcas de experiencias aéreas (Key West, Hawái, Miami, Gold Coast, Capadocia, Nueva York) y del mercado local de Cartagena. Detalle y fuentes en <code>docs/brand/02-investigacion.md</code>.
      </p>
    </BookSection>
  );
}
