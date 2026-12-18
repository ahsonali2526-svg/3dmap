import {
  type Billboard,
  BillboardCollection,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  HeightReference,
  HorizontalOrigin,
  Math as CesiumMath,
  SceneTransforms,
  VerticalOrigin,
} from 'cesium';
import {
  PLACE_LABELS_MAX,
  PLACE_LABELS_PATH,
  placeLabelsResponseSchema,
  type PlaceLabel,
} from '@pk3d/shared/contracts/search';
import { apiRequest } from '@/lib/api-client';
import type { MountedLayer } from '../layer-registry';
import { drawText, pageFontFamily, type TextImage } from '../text-image';
import type { CesiumLayerContext } from './context';
import {
  PLACES_LAYER_ID,
  declutter,
  labelStyle,
  labelText,
  maxRankForHeight,
  type ScreenBox,
} from './places';

/** Wait this long after the camera stops before asking for the labels of the new view. */
const SETTLE_MS = 200;
/** Text pictures kept for reuse (a label that scrolls out and back in is not drawn again). */
const IMAGE_CACHE_SIZE = 1500;

interface Placed {
  label: PlaceLabel;
  image: TextImage;
  billboard: Billboard;
}

interface ViewQuery {
  bbox: string;
  maxRank: number;
}

/**
 * Mount the place-name layer: on every camera stop, ask the server for the
 * most important places in view and draw their names on the ground.
 */
export function mountPlaceLabels(context: CesiumLayerContext): MountedLayer {
  const { scene } = context;
  const collection = context.primitives.add(new BillboardCollection({ scene }));
  const images = new Map<string, TextImage | null>();
  let labels: PlaceLabel[] = [];
  /** The names on the map, most important first. */
  let placed: Placed[] = [];
  const scratch = new Cartesian2();
  let opacity = 1;
  let lastQuery: string | null = null;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failed = false;
  let destroyed = false;
  let family = pageFontFamily();

  const language = (): string => document.documentElement.lang || 'en';

  const imageFor = (text: string, label: PlaceLabel): TextImage | null => {
    const style = labelStyle(label);
    const key = `${String(style.size)}|${String(style.weight)}|${style.fill}|${String(style.italic)}|${text}`;
    if (images.has(key)) return images.get(key) ?? null;
    const image = drawText(text, style, family);
    if (images.size >= IMAGE_CACHE_SIZE) {
      const oldest = images.keys().next().value;
      if (oldest !== undefined) images.delete(oldest);
    }
    images.set(key, image);
    return image;
  };

  /** Where a place's name sits on the screen, or `null` when the place is behind the camera. */
  const screenBox = ({ label, image }: Placed): ScreenBox | null => {
    const ground = scene.globe.getHeight(Cartographic.fromDegrees(label.lon, label.lat)) ?? 0;
    const position = Cartesian3.fromDegrees(label.lon, label.lat, ground);
    const point = SceneTransforms.worldToWindowCoordinates(scene, position, scratch);
    if (point === undefined) return null;
    return { x: point.x, y: point.y, width: image.width, height: image.height };
  };

  /** Show only the names that do not cover a more important one. */
  const layout = (): void => {
    if (placed.length === 0) return;
    const shown = declutter(placed.map(screenBox));
    let changed = false;
    for (const [index, entry] of placed.entries()) {
      const show = shown[index] === true;
      if (entry.billboard.show !== show) {
        entry.billboard.show = show;
        changed = true;
      }
    }
    if (changed) context.requestRender();
  };

  const draw = (): void => {
    collection.removeAll();
    const lang = language();
    const tint = Color.WHITE.withAlpha(opacity);
    const next: Placed[] = [];
    // Most important last, so it is drawn on top while a move is under way.
    for (const label of [...labels].reverse()) {
      const image = imageFor(labelText(label, lang), label);
      if (image === null) continue;
      const billboard = collection.add({
        position: Cartesian3.fromDegrees(label.lon, label.lat),
        image: image.canvas,
        width: image.width,
        height: image.height,
        color: tint,
        horizontalOrigin: HorizontalOrigin.CENTER,
        verticalOrigin: VerticalOrigin.CENTER,
        heightReference: HeightReference.CLAMP_TO_GROUND,
        // Names stay readable when a ridge stands between the camera and the place.
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        id: { layer: PLACES_LAYER_ID, place: label.id },
      });
      next.push({ label, image, billboard });
    }
    placed = next.reverse();
    layout();
    context.requestRender();
  };

  const viewQuery = (): ViewQuery | null => {
    const rectangle = scene.camera.computeViewRectangle(scene.globe.ellipsoid);
    if (rectangle === undefined) return null;
    const west = CesiumMath.toDegrees(rectangle.west);
    const east = CesiumMath.toDegrees(rectangle.east);
    const south = CesiumMath.toDegrees(rectangle.south);
    const north = CesiumMath.toDegrees(rectangle.north);
    // A view across the date line is far from Pakistan: show nothing rather than ask for the world.
    if (!(west < east) || !(south < north)) return null;
    const round = (value: number): string => value.toFixed(3);
    const height = scene.camera.positionCartographic.height;
    return {
      bbox: [west, south, east, north].map(round).join(','),
      maxRank: maxRankForHeight(height),
    };
  };

  const load = async (): Promise<void> => {
    const query = viewQuery();
    if (query === null) {
      lastQuery = null;
      labels = [];
      draw();
      return;
    }
    const key = `${query.bbox}|${String(query.maxRank)}`;
    if (key === lastQuery && !failed) return;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    try {
      const response = await apiRequest(PLACE_LABELS_PATH, {
        schema: placeLabelsResponseSchema,
        query: { bbox: query.bbox, maxRank: String(query.maxRank) },
        signal: current.signal,
      });
      if (destroyed || current.signal.aborted) return;
      lastQuery = key;
      labels = response.labels.slice(0, PLACE_LABELS_MAX);
      draw();
      if (!response.available) {
        context.reportStatus(PLACES_LAYER_ID, 'error', 'not_built');
        failed = true;
      } else if (failed) {
        failed = false;
        context.reportStatus(PLACES_LAYER_ID, 'ok');
      }
    } catch (error) {
      if (destroyed || current.signal.aborted) return;
      failed = true;
      // The names already drawn stay: they are still right for the places they mark.
      context.reportStatus(
        PLACES_LAYER_ID,
        'error',
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void load();
    }, SETTLE_MS);
  };

  const removeMoveEnd = scene.camera.moveEnd.addEventListener(() => {
    layout();
    schedule();
  });
  // Names that meet while the camera moves give way to each other as it goes.
  const removeChanged = scene.camera.changed.addEventListener(layout);
  // The language switch rewrites <html lang>; names follow it without a new request.
  const observer = new MutationObserver(() => {
    family = pageFontFamily();
    draw();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  // Web fonts can arrive after the first names were drawn with a fallback font.
  if ('fonts' in document) {
    void document.fonts.ready.then(() => {
      if (destroyed) return;
      images.clear();
      draw();
    });
  }
  void load();

  return {
    setOpacity(value) {
      opacity = value;
      for (let index = 0; index < collection.length; index += 1) {
        collection.get(index).color = Color.WHITE.withAlpha(opacity);
      }
      context.requestRender();
    },
    setOrder() {
      // Billboards are drawn above the ground and the draped layers whatever the order.
    },
    unmount() {
      destroyed = true;
      if (timer !== null) clearTimeout(timer);
      controller?.abort();
      removeMoveEnd();
      removeChanged();
      observer.disconnect();
      context.primitives.remove(collection);
      context.requestRender();
    },
  };
}
