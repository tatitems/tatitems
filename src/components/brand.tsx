/* eslint-disable @next/next/no-img-element */
// Logo + nom, repris de l'en-tête du site vitrine (logo sombre / clair selon le thème).
export function Brand({ subtitle = "Management System" }: { subtitle?: string }) {
  return (
    <span className="flex items-center gap-3">
      <img className="logo-d" src="/brand/tati-tati-dark.webp" alt="" width={32} height={38} />
      <img className="logo-l" src="/brand/tati-tati-light.webp" alt="" width={32} height={38} />
      <span className="flex flex-col leading-none">
        <span className="text-[19px] font-semibold tracking-[0.12em] text-text">TATI</span>
        <span className="mt-1 text-[9px] tracking-[0.3em] uppercase text-text-3">{subtitle}</span>
      </span>
    </span>
  );
}
