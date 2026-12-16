import { useEffect, useRef, useState } from 'react';
import { loadMapEngine, MapEngineError, type MapEngine, type MapEngineOptions } from '@/engine';

export type EngineFailure =
  /** The browser has no WebGL. */
  | 'webgl_unavailable'
  /** The engine's code did not download, or threw while starting. */
  | 'engine_failed';

export type EngineState =
  | { status: 'loading'; engine: null; failure: null }
  | { status: 'ready'; engine: MapEngine; failure: null }
  | { status: 'failed'; engine: null; failure: EngineFailure };

const LOADING: EngineState = { status: 'loading', engine: null, failure: null };

/**
 * Start the engine inside `container` once it exists, and tear it down on
 * unmount. To restart after a failure, remount the component that calls this.
 */
export function useMapEngine(
  container: HTMLElement | null,
  getOptions: () => MapEngineOptions,
): EngineState {
  const [state, setState] = useState<EngineState>(LOADING);
  const optionsRef = useRef(getOptions);
  useEffect(() => {
    optionsRef.current = getOptions;
  });

  useEffect(() => {
    if (container === null) return;
    let cancelled = false;
    let engine: MapEngine | null = null;
    loadMapEngine().then(
      (createMapEngine) => {
        if (cancelled) return;
        try {
          engine = createMapEngine(container, optionsRef.current());
          setState({ status: 'ready', engine, failure: null });
        } catch (error) {
          console.error('The map engine failed to start', error);
          const failure =
            error instanceof MapEngineError && error.code === 'webgl_unavailable'
              ? 'webgl_unavailable'
              : 'engine_failed';
          setState({ status: 'failed', engine: null, failure });
        }
      },
      (error: unknown) => {
        if (cancelled) return;
        console.error('The map engine could not be downloaded', error);
        setState({ status: 'failed', engine: null, failure: 'engine_failed' });
      },
    );

    return () => {
      cancelled = true;
      engine?.destroy();
    };
  }, [container]);

  return state;
}
