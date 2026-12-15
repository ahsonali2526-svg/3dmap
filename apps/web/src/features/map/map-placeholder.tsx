import { CheckIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const READY_KEYS = [
  'map.readyAccounts',
  'map.readyAudit',
  'map.readyKeys',
  'map.readyLanguages',
] as const;

/**
 * Holds the full-bleed area where the 3D viewer will mount in Phase 1.
 * It states plainly that there is no map yet; the grid behind it is a
 * decorative pattern, not geography.
 */
function MapPlaceholder() {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t('map.regionLabel')}
      className="bg-graticule absolute inset-0 grid place-items-center overflow-y-auto bg-background p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-border bg-card/90 p-6 shadow-panel backdrop-blur-sm sm:p-8">
        <p className="eyebrow flex items-center gap-2 text-marker">
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-marker" />
          {t('map.eyebrow')}
        </p>
        <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
          {t('map.title')}
        </h1>
        <p className="mt-3 leading-relaxed text-pretty text-muted-foreground">{t('map.body')}</p>

        <div className="mt-6 border-t border-border pt-5">
          <h2 className="eyebrow text-muted-foreground">{t('map.readyTitle')}</h2>
          <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {READY_KEYS.map((key) => (
              <li key={key} className="flex items-start gap-2">
                <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                <span>{t(key)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export { MapPlaceholder };
