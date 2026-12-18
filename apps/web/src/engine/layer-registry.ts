/**
 * The layer seam (docs/ARCHITECTURE.md, section 4, "Layer registry").
 *
 * A layer is one module: an id, an i18n title, a source badge, and
 * `mount` against the engine. Phase 1 registers none; data layers arrive in
 * Phase 2 as files under `engine/layers/` that call `register` here. Keeping
 * the registry free of `cesium` lets the UI list layers, legends and badges
 * without loading the engine.
 *
 * `Context` is whatever the engine hands to a layer when it mounts it (for
 * the Cesium engine: the scene and its collections).
 */

/** How the data behind a layer came to be; shown as a badge next to its title. */
export const SOURCE_BADGES = ['live', 'simulated', 'captured', 'generated', 'provisional'] as const;

export type SourceBadge = (typeof SOURCE_BADGES)[number];

/** Layer ids appear in URLs, so they are short, lower-case and stable. */
export const LAYER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** What `mount` gives back: the handle the engine drives afterwards. */
export interface MountedLayer {
  setOpacity(opacity: number): void;
  /** Position in the stack, 0 at the bottom. Called after mounting and whenever the order changes. */
  setOrder(index: number): void;
  /** ISO 8601 instant; only for layers that change over time. */
  setTime?(iso: string): void;
  unmount(): void;
}

export interface LayerDefinition<Context> {
  id: string;
  /** i18n key of the title. */
  titleKey: string;
  /** Left out for reference data that is none of these (for example place names). */
  badge?: SourceBadge;
  /** Credit text, added to the attribution control while the layer is on. */
  attribution?: string;
  /** ISO 8601 date of the data, when known. */
  lastUpdated?: string;
  mount(context: Context): MountedLayer | Promise<MountedLayer>;
}

export class LayerRegistry<Context> {
  readonly #definitions = new Map<string, LayerDefinition<Context>>();

  register(definition: LayerDefinition<Context>): void {
    if (!LAYER_ID_PATTERN.test(definition.id)) {
      throw new Error(`Invalid layer id: ${JSON.stringify(definition.id)}`);
    }
    if (this.#definitions.has(definition.id)) {
      throw new Error(`Layer registered twice: ${definition.id}`);
    }
    this.#definitions.set(definition.id, definition);
  }

  get(id: string): LayerDefinition<Context> | undefined {
    return this.#definitions.get(id);
  }

  has(id: string): boolean {
    return this.#definitions.has(id);
  }

  /** In registration order. */
  list(): LayerDefinition<Context>[] {
    return [...this.#definitions.values()];
  }

  ids(): string[] {
    return [...this.#definitions.keys()];
  }
}

interface Mounted {
  handle: MountedLayer | null;
  /** Set when the layer was removed before an asynchronous mount finished. */
  cancelled: boolean;
  opacity: number;
  order: number;
}

/**
 * Keeps the mounted layers equal to an ordered list. Engine-independent so
 * the reconcile rules (mount once, unmount on removal, late async mounts are
 * discarded, unknown ids are reported, not fatal) are unit-tested.
 */
export class LayerHost<Context> {
  readonly #registry: LayerRegistry<Context>;
  readonly #context: Context;
  readonly #onError: (id: string, error: unknown) => void;
  readonly #mounted = new Map<string, Mounted>();

  constructor(
    registry: LayerRegistry<Context>,
    context: Context,
    onError: (id: string, error: unknown) => void = () => undefined,
  ) {
    this.#registry = registry;
    this.#context = context;
    this.#onError = onError;
  }

  /** Returns the ids that are not registered (they are skipped). */
  set(layers: readonly { id: string; opacity: number }[]): string[] {
    const unknown: string[] = [];
    const wanted = new Map<string, { opacity: number; order: number }>();
    for (const layer of layers) {
      if (!this.#registry.has(layer.id)) {
        unknown.push(layer.id);
        continue;
      }
      if (!wanted.has(layer.id)) {
        wanted.set(layer.id, { opacity: clamp01(layer.opacity), order: wanted.size });
      }
    }

    for (const [id, entry] of this.#mounted) {
      if (wanted.has(id)) continue;
      entry.cancelled = true;
      entry.handle?.unmount();
      this.#mounted.delete(id);
    }

    for (const [id, { opacity, order }] of wanted) {
      const existing = this.#mounted.get(id);
      if (existing !== undefined) {
        if (existing.opacity !== opacity) existing.handle?.setOpacity(opacity);
        if (existing.order !== order) existing.handle?.setOrder(order);
        existing.opacity = opacity;
        existing.order = order;
        continue;
      }
      this.#mount(id, opacity, order);
    }
    return unknown;
  }

  mountedIds(): string[] {
    return [...this.#mounted.keys()];
  }

  destroy(): void {
    this.set([]);
  }

  #mount(id: string, opacity: number, order: number): void {
    const definition = this.#registry.get(id);
    if (definition === undefined) return;
    const entry: Mounted = { handle: null, cancelled: false, opacity, order };
    this.#mounted.set(id, entry);

    const ready = (handle: MountedLayer): void => {
      if (entry.cancelled) {
        handle.unmount();
        return;
      }
      entry.handle = handle;
      handle.setOpacity(entry.opacity);
      handle.setOrder(entry.order);
    };
    const failed = (error: unknown): void => {
      if (this.#mounted.get(id) === entry) this.#mounted.delete(id);
      this.#onError(id, error);
    };

    try {
      const result = definition.mount(this.#context);
      if (result instanceof Promise) result.then(ready, failed);
      else ready(result);
    } catch (error) {
      failed(error);
    }
  }
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}
