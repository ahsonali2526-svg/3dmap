import type { BasemapId } from '@pk3d/shared/contracts/map';
import type { ActiveLayer, CameraView } from '@/engine';
import {
  canonicalFragment,
  nearlySameView,
  parseMapUrlState,
  serializeMapUrlState,
  type MapUrlState,
  type ParseOptions,
} from './url-state';

/**
 * Keeps the URL fragment and the map in step. Framework-free so the timing
 * rules can be tested with fake timers:
 *
 * - While the camera moves, the URL is REPLACED once the movement has been
 *   quiet for `viewDebounceMs`. Dragging the map does not fill the history.
 * - A discrete choice (basemap, layers) is PUSHED at once, so Back undoes it.
 * - A slider (exaggeration) is pushed once, after it has been still for
 *   `sliderDebounceMs`: one history entry per adjustment, not one per step.
 * - A discrete camera move (Home, later: search results) pushes when the
 *   flight ends, after first saving where the camera was. A move that changes
 *   nothing pushes nothing, and leaves no push behind for a later drag.
 * - When the fragment changes from outside (Back, Forward, an edited
 *   address), the state is applied to the map and nothing is written back.
 */

export type HistoryMode = 'push' | 'replace';

export interface MapSettings {
  basemap: BasemapId;
  exaggeration: number;
  layers: readonly ActiveLayer[];
}

export interface UrlSyncDeps {
  /** The camera now; `null` before the engine exists. */
  getView(): CameraView | null;
  getSettings(): MapSettings;
  /** Write the fragment (without `#`; empty clears it). */
  navigate(fragment: string, mode: HistoryMode): void;
  /** Put a state that came from the URL onto the map. Must not call back into `settingChanged`. */
  applyExternal(state: MapUrlState): void;
  parseOptions?: ParseOptions;
  viewDebounceMs?: number;
  sliderDebounceMs?: number;
}

export class MapUrlSync {
  readonly #deps: UrlSyncDeps;
  readonly #viewDebounceMs: number;
  readonly #sliderDebounceMs: number;

  /** Canonical text of the fragment as we last wrote or accepted it. */
  #current: string;
  /**
   * The view the URL currently states. While the camera is still (nearly)
   * there, the URL keeps saying exactly that, so restoring a link and then
   * reading the camera back never rewrites the link by a rounding step.
   */
  #anchor: CameraView | null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #pendingMode: HistoryMode = 'replace';
  #applying = false;
  #disposed = false;

  constructor(deps: UrlSyncDeps, initialFragment: string) {
    this.#deps = deps;
    this.#viewDebounceMs = deps.viewDebounceMs ?? 300;
    this.#sliderDebounceMs = deps.sliderDebounceMs ?? 600;
    const initial = parseMapUrlState(initialFragment, deps.parseOptions);
    this.#current = serializeMapUrlState(initial);
    this.#anchor = initial.view;
  }

  /** The fragment text that describes the map right now (without `#`). */
  fragment(): string {
    const live = this.#deps.getView();
    const view =
      live === null || (this.#anchor !== null && nearlySameView(live, this.#anchor))
        ? this.#anchor
        : live;
    const settings = this.#deps.getSettings();
    return serializeMapUrlState({
      view,
      basemap: settings.basemap,
      exaggeration: settings.exaggeration,
      layers: [...settings.layers],
    });
  }

  /** The camera moved. */
  viewChanged(): void {
    if (this.#disposed || this.#applying) return;
    this.#schedule(this.#viewDebounceMs, 'replace');
  }

  /**
   * A setting changed through the interface.
   * `discrete`: a choice (basemap, layer on/off). `continuous`: a slider being dragged.
   */
  settingChanged(kind: 'discrete' | 'continuous'): void {
    if (this.#disposed || this.#applying) return;
    if (kind === 'discrete') {
      this.#cancel();
      this.#write('push');
    } else {
      this.#schedule(this.#sliderDebounceMs, 'push');
    }
  }

  /**
   * A button is about to move the camera somewhere else (Home). Saves the
   * current view first, then pushes a new entry when the camera settles.
   */
  beginDiscreteMove(): void {
    if (this.#disposed) return;
    this.#cancel();
    this.#write('replace');
    this.#pendingMode = 'push';
  }

  /**
   * The move started by `beginDiscreteMove` is over (the flight finished, or
   * was interrupted). The push belongs to that move alone:
   * - a write is already scheduled (the camera moved): it stays a push;
   * - nothing is scheduled but the camera is somewhere new (a jump, as with
   *   reduced motion, reports its only view change after this call): pushed now;
   * - the camera did not move at all (Home pressed on the home view): the
   *   pending push is dropped, so that the next unrelated drag replaces the
   *   entry as every drag does instead of adding one.
   */
  endDiscreteMove(): void {
    if (this.#disposed || this.#timer !== null) return;
    const mode = this.#pendingMode;
    this.#pendingMode = 'replace';
    if (mode === 'push') this.#write('push');
  }

  /** The router reports a fragment (with or without `#`). Our own writes are recognised and ignored. */
  locationChanged(fragment: string): void {
    if (this.#disposed) return;
    const text = canonicalFragment(fragment, this.#deps.parseOptions);
    if (text === this.#current) return;
    this.#cancel();
    const state = parseMapUrlState(fragment, this.#deps.parseOptions);
    this.#current = text;
    this.#anchor = state.view;
    this.#applying = true;
    try {
      this.#deps.applyExternal(state);
    } finally {
      this.#applying = false;
    }
  }

  /** Write anything pending now. Returns the fragment that is in the URL afterwards. */
  flush(): string {
    if (this.#disposed) return this.#current;
    if (this.#timer === null && this.#pendingMode === 'push') {
      // A discrete move has begun and the camera has not reported moving yet
      // (for example "Copy link" in the first frame of the Home flight). Its
      // push must survive: if the camera has already moved, that is the push;
      // otherwise it is still owed when the camera does move.
      const before = this.#current;
      this.#write('push');
      if (this.#current !== before) this.#pendingMode = 'replace';
      return this.#current;
    }
    const mode = this.#timer === null ? 'replace' : this.#pendingMode;
    this.#cancel();
    this.#write(mode);
    return this.#current;
  }

  dispose(): void {
    this.#cancel();
    this.#disposed = true;
  }

  #schedule(delayMs: number, mode: HistoryMode): void {
    // A pending push is not downgraded by a later camera movement.
    const next: HistoryMode = this.#pendingMode === 'push' ? 'push' : mode;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#pendingMode = next;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const pending = this.#pendingMode;
      this.#pendingMode = 'replace';
      this.#write(pending);
    }, delayMs);
  }

  #cancel(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#pendingMode = 'replace';
  }

  #write(mode: HistoryMode): void {
    const text = this.fragment();
    if (text === this.#current) return;
    this.#current = text;
    const live = this.#deps.getView();
    if (live !== null && (this.#anchor === null || !nearlySameView(live, this.#anchor))) {
      this.#anchor = parseMapUrlState(text, this.#deps.parseOptions).view;
    }
    this.#deps.navigate(text, mode);
  }
}
