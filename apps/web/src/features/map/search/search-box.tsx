import type { SearchResult } from '@pk3d/shared/contracts/search';
import { LoaderIcon, MapPinIcon, SearchIcon, XIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/i18n/format';
import { cn, isolate } from '@/lib/utils';
import { formatDecimalDegrees } from '../lib/coordinates';
import { useMap } from '../map-context';
import { parseCoordinates, type ParsedPosition } from './parse-coordinates';
import { displayName, flightFor, otherName, SEARCH_MIN_LENGTH, useSearch } from './search-api';

/** Wait this long after the last key before asking the server. */
const DEBOUNCE_MS = 250;
/** How far away to look at a typed position (metres). */
const POSITION_RANGE = 8_000;

type Option =
  | { kind: 'position'; id: string; position: ParsedPosition }
  | { kind: 'result'; id: string; result: SearchResult };

function useDebounced(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);
  return debounced;
}

function positionLabel(position: ParsedPosition): string {
  return `${formatDecimalDegrees(position.lat, 'lat', 4)}, ${formatDecimalDegrees(position.lon, 'lon', 4)}`;
}

/**
 * Find a place and fly there. Names come from this server's own gazetteer;
 * a typed position ("33.68, 73.05") is understood without asking the server.
 * The chosen place gets a pin. A combobox: arrows move, Enter picks, Escape
 * closes (and, when already closed, clears).
 */
function SearchBox() {
  const { t, i18n } = useTranslation();
  const { number } = useFormatters();
  const { engine, actions } = useMap();
  const language = i18n.resolvedLanguage ?? 'en';
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const debounced = useDebounced(text, DEBOUNCE_MS);
  const position = useMemo(() => parseCoordinates(text), [text]);

  // Near results win ties: where the camera looks when the query was typed.
  const [near, setNear] = useState<{ lon: number; lat: number } | null>(null);
  const search = useSearch(position === null ? debounced : '', near);
  const response = search.data;

  const options = useMemo<Option[]>(() => {
    if (position !== null) return [{ kind: 'position', id: 'position', position }];
    return (response?.results ?? []).map((result) => ({ kind: 'result', id: result.id, result }));
  }, [position, response]);

  const tooShort = text.trim().length < SEARCH_MIN_LENGTH;
  const showList = open && !tooShort;
  const activeIndex = Math.min(active, Math.max(options.length - 1, 0));

  const choose = (option: Option): void => {
    setOpen(false);
    if (option.kind === 'position') {
      const { lat, lon } = option.position;
      engine?.setMarker({ lon, lat, label: positionLabel(option.position) });
      void actions.flyTo({ kind: 'point', lon, lat, range: POSITION_RANGE });
      return;
    }
    const { result } = option;
    const name = displayName(result, language);
    setText(name);
    engine?.setMarker({ lon: result.lon, lat: result.lat, label: name });
    void actions.flyTo(flightFor(result));
  };

  const clear = (): void => {
    setText('');
    setOpen(false);
    engine?.setMarker(null);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (options.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((activeIndex + step + options.length) % options.length);
    } else if (event.key === 'Enter') {
      const option = options[activeIndex];
      if (showList && option !== undefined) {
        event.preventDefault();
        choose(option);
      }
    } else if (event.key === 'Escape') {
      if (open) setOpen(false);
      else if (text !== '') clear();
    }
  };

  let status: string | null = null;
  if (showList && position === null) {
    if (search.isError) status = t('map.search.error');
    else if (response?.available === false) status = t('map.search.notBuilt');
    else if (response === undefined || search.isFetching) status = t('map.search.searching');
    else if (options.length === 0) status = t('map.search.noResults');
  }

  const kindLabel = (result: SearchResult): string => t(`map.search.kinds.${result.kind}`);
  const detail = (result: SearchResult): string | null => {
    if (result.population !== null && result.population > 0) {
      return t('map.search.population', { value: number(result.population) });
    }
    if (result.ele !== null) return t('map.search.elevation', { value: number(result.ele) });
    return null;
  };

  return (
    <div className="pointer-events-auto relative w-full max-w-sm">
      <div className="flex h-11 items-center gap-2 rounded-lg border border-border bg-card/92 px-3 shadow-panel backdrop-blur-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
        <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          type="search"
          dir="auto"
          role="combobox"
          aria-label={t('map.search.label')}
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={
            showList && options[activeIndex] !== undefined
              ? `${listId}-${String(activeIndex)}`
              : undefined
          }
          data-testid="map-search-input"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={t('map.search.placeholder')}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setOpen(true);
            const center = engine?.snapshot().center ?? null;
            setNear(center === null ? null : { lon: center.lon, lat: center.lat });
          }}
          onFocus={() => {
            if (text !== '') setOpen(true);
          }}
          onBlur={(event) => {
            // A click on an option lands after blur; it closes the list itself.
            if (!event.currentTarget.parentElement?.parentElement?.contains(event.relatedTarget)) {
              setOpen(false);
            }
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 grow bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {search.isFetching && position === null && !tooShort && (
          <LoaderIcon aria-hidden className="size-4 shrink-0 animate-spin text-muted-foreground" />
        )}
        {text !== '' && (
          <button
            type="button"
            onClick={clear}
            aria-label={t('map.search.clear')}
            className="-me-2 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <XIcon aria-hidden className="size-4" />
          </button>
        )}
      </div>

      {showList && (
        <div
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-[min(24rem,60vh)] overflow-y-auto rounded-lg border border-border bg-card shadow-pop"
          data-testid="map-search-results"
        >
          <ul id={listId} role="listbox" aria-label={t('map.search.resultsLabel')}>
            {options.map((option, index) => (
              <li
                key={option.id}
                id={`${listId}-${String(index)}`}
                role="option"
                aria-selected={index === activeIndex}
                tabIndex={-1}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  choose(option);
                }}
                onMouseMove={() => {
                  if (index !== activeIndex) setActive(index);
                }}
                className={cn(
                  'flex cursor-pointer items-start gap-2 px-3 py-2 text-sm',
                  index === activeIndex && 'bg-muted',
                )}
              >
                <MapPinIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                {option.kind === 'position' ? (
                  <span className="min-w-0">
                    <span className="block font-medium">{t('map.search.goToPosition')}</span>
                    <span dir="ltr" className="block text-xs text-muted-foreground tabular-nums">
                      {positionLabel(option.position)}
                    </span>
                  </span>
                ) : (
                  <span className="min-w-0 grow">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span dir="auto" className="font-medium">
                        {displayName(option.result, language)}
                      </span>
                      {otherName(option.result, language) !== null && (
                        <span dir="auto" className="text-xs text-muted-foreground">
                          {otherName(option.result, language)}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {kindLabel(option.result)}
                      {detail(option.result) !== null && ` · ${detail(option.result) ?? ''}`}
                    </span>
                    {option.result.datasetStatus === 'provisional' && (
                      <span className="mt-0.5 block text-xs font-medium text-marker">
                        {t('map.search.provisional', {
                          dataset: isolate(option.result.datasetTitle),
                        })}
                      </span>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {status !== null && (
            <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
              {status}
            </p>
          )}
          {response?.available === true && options.length > 0 && position === null && (
            <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
              {t('map.search.credit')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export { SearchBox };
