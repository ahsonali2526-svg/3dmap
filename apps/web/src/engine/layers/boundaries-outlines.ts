import {
  Cartesian3,
  Color,
  GeometryInstance,
  GroundPolylineGeometry,
  GroundPolylinePrimitive,
  Material,
  Math as CesiumMath,
  PolylineMaterialAppearance,
} from 'cesium';
import {
  BOUNDARIES_PATH,
  boundariesResponseSchema,
  type BoundaryUnit,
} from '@pk3d/shared/contracts/search';
import { apiRequest } from '@/lib/api-client';
import type { MountedLayer } from '../layer-registry';
import { BOUNDARIES_LAYER_ID, OUTLINE_STYLES, boundaryLevelsForHeight } from './boundaries';
import type { CesiumLayerContext } from './context';

const SETTLE_MS = 250;
/** Country and provinces are small enough to load whole once; finer levels follow the view. */
const WHOLE_LEVELS = new Set([0, 1]);

interface DrawnLevel {
  /** The request the drawn outlines answer ('' for a whole level). */
  key: string;
  primitive: GroundPolylinePrimitive | null;
  material: Material;
  /** The level's colour at full strength; the opacity is applied to it. */
  base: Color;
}

/**
 * Mount the boundary layer: outlines draped on the terrain, one primitive per
 * level, finer levels added as the camera comes down.
 */
export function mountBoundaryOutlines(context: CesiumLayerContext): MountedLayer {
  const { scene } = context;
  const drawn = new Map<number, DrawnLevel>();
  const controllers = new Map<number, AbortController>();
  let opacity = 1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;
  let failed = false;

  const baseColor = (level: number): Color =>
    Color.fromCssColorString(OUTLINE_STYLES[level]?.color ?? '#ffffff');

  const remove = (level: number): void => {
    const entry = drawn.get(level);
    if (entry?.primitive != null) context.primitives.remove(entry.primitive);
    drawn.delete(level);
    controllers.get(level)?.abort();
    controllers.delete(level);
  };

  const draw = (level: number, key: string, units: BoundaryUnit[]): void => {
    remove(level);
    const style = OUTLINE_STYLES[level] ?? { width: 1, color: '#ffffff' };
    const instances: GeometryInstance[] = [];
    for (const unit of units) {
      for (const line of unit.lines) {
        instances.push(
          new GeometryInstance({
            geometry: new GroundPolylineGeometry({
              positions: Cartesian3.fromDegreesArray(line.flat()),
              width: style.width,
            }),
            id: { layer: BOUNDARIES_LAYER_ID, level, unit: unit.id, name: unit.name },
          }),
        );
      }
    }
    const base = baseColor(level);
    const material = Material.fromType('Color', { color: base.withAlpha(opacity) });
    const primitive =
      instances.length === 0
        ? null
        : context.primitives.add(
            new GroundPolylinePrimitive({
              geometryInstances: instances,
              appearance: new PolylineMaterialAppearance({ material, translucent: true }),
            }),
          );
    drawn.set(level, { key, primitive, material, base });
    context.requestRender();
  };

  const viewBbox = (): string | null => {
    const rectangle = scene.camera.computeViewRectangle(scene.globe.ellipsoid);
    if (rectangle === undefined) return null;
    const values = [rectangle.west, rectangle.south, rectangle.east, rectangle.north].map(
      (radians) => CesiumMath.toDegrees(radians),
    );
    const [west = 0, south = 0, east = 0, north = 0] = values;
    if (!(west < east) || !(south < north)) return null;
    // Rounded outward to 0.1°, so small moves reuse what is drawn.
    return [
      Math.floor(west * 10) / 10,
      Math.floor(south * 10) / 10,
      Math.ceil(east * 10) / 10,
      Math.ceil(north * 10) / 10,
    ]
      .map((value) => value.toFixed(1))
      .join(',');
  };

  const loadLevel = async (level: number, bbox: string | null): Promise<void> => {
    const key = WHOLE_LEVELS.has(level) ? '' : (bbox ?? '');
    if (!WHOLE_LEVELS.has(level) && bbox === null) {
      remove(level);
      return;
    }
    if (drawn.get(level)?.key === key && !failed) return;
    controllers.get(level)?.abort();
    const controller = new AbortController();
    controllers.set(level, controller);
    const response = await apiRequest(BOUNDARIES_PATH, {
      schema: boundariesResponseSchema,
      query: { level, ...(key === '' ? {} : { bbox: key }) },
      signal: controller.signal,
    });
    if (destroyed || controller.signal.aborted) return;
    if (!response.available) throw new Error('not_built');
    draw(level, key, response.units);
  };

  const refresh = async (): Promise<void> => {
    const levels = boundaryLevelsForHeight(scene.camera.positionCartographic.height);
    for (const level of [...drawn.keys()]) if (!levels.includes(level)) remove(level);
    const bbox = viewBbox();
    try {
      await Promise.all(levels.map((level) => loadLevel(level, bbox)));
      if (failed && !destroyed) {
        failed = false;
        context.reportStatus(BOUNDARIES_LAYER_ID, 'ok');
      }
    } catch (error) {
      if (destroyed || (error instanceof DOMException && error.name === 'AbortError')) return;
      failed = true;
      const message = error instanceof Error ? error.message : String(error);
      context.reportStatus(BOUNDARIES_LAYER_ID, 'error', message);
    }
  };

  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void refresh();
    }, SETTLE_MS);
  };

  const removeMoveEnd = scene.camera.moveEnd.addEventListener(schedule);
  void refresh();

  return {
    setOpacity(value) {
      opacity = value;
      for (const entry of drawn.values()) {
        (entry.material.uniforms as { color: Color }).color = entry.base.withAlpha(opacity);
      }
      context.requestRender();
    },
    setOrder() {
      // Draped lines are drawn over the ground and the draped rasters whatever the order.
    },
    unmount() {
      destroyed = true;
      if (timer !== null) clearTimeout(timer);
      removeMoveEnd();
      for (const level of [...drawn.keys()]) remove(level);
      for (const controller of controllers.values()) controller.abort();
      context.requestRender();
    },
  };
}
