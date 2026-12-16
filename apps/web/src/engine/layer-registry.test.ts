import { describe, expect, it, vi } from 'vitest';
import {
  LayerHost,
  LayerRegistry,
  type LayerDefinition,
  type MountedLayer,
} from './layer-registry';

interface Context {
  name: string;
}

function fakeLayer(id: string) {
  const handle = {
    setOpacity: vi.fn<(opacity: number) => void>(),
    setOrder: vi.fn<(index: number) => void>(),
    unmount: vi.fn<() => void>(),
  } satisfies MountedLayer;
  const mount = vi.fn<(context: Context) => MountedLayer>(() => handle);
  const definition: LayerDefinition<Context> = {
    id,
    titleKey: `layers.${id}`,
    badge: 'provisional',
    mount,
  };
  return { definition, handle, mount };
}

describe('LayerRegistry', () => {
  it('lists layers in registration order and finds them by id', () => {
    const registry = new LayerRegistry<Context>();
    const roads = fakeLayer('roads');
    const rail = fakeLayer('rail');
    registry.register(roads.definition);
    registry.register(rail.definition);
    expect(registry.ids()).toEqual(['roads', 'rail']);
    expect(registry.get('rail')).toBe(rail.definition);
    expect(registry.has('nope')).toBe(false);
    expect(registry.list()).toHaveLength(2);
  });

  it('refuses duplicate ids and ids that could not go in a URL', () => {
    const registry = new LayerRegistry<Context>();
    registry.register(fakeLayer('roads').definition);
    expect(() => {
      registry.register(fakeLayer('roads').definition);
    }).toThrow(/twice/);
    for (const id of ['', 'Roads', 'a b', 'a,b', 'a~b', '-a', 'x'.repeat(33)]) {
      expect(() => {
        registry.register(fakeLayer(id).definition);
      }, id).toThrow(/Invalid layer id/);
    }
  });
});

describe('LayerHost', () => {
  function setup() {
    const registry = new LayerRegistry<Context>();
    const roads = fakeLayer('roads');
    const rail = fakeLayer('rail');
    registry.register(roads.definition);
    registry.register(rail.definition);
    const onError = vi.fn<(id: string, error: unknown) => void>();
    const host = new LayerHost(registry, { name: 'ctx' }, onError);
    return { registry, roads, rail, host, onError };
  }

  it('mounts with the engine context, then applies opacity and order', () => {
    const { host, roads, rail } = setup();
    expect(
      host.set([
        { id: 'roads', opacity: 0.5 },
        { id: 'rail', opacity: 1 },
      ]),
    ).toEqual([]);
    expect(roads.mount).toHaveBeenCalledWith({ name: 'ctx' });
    expect(roads.handle.setOpacity).toHaveBeenLastCalledWith(0.5);
    expect(roads.handle.setOrder).toHaveBeenLastCalledWith(0);
    expect(rail.handle.setOrder).toHaveBeenLastCalledWith(1);
    expect(host.mountedIds()).toEqual(['roads', 'rail']);
  });

  it('does not remount a layer that stays, only updates what changed', () => {
    const { host, roads, rail } = setup();
    host.set([
      { id: 'roads', opacity: 0.5 },
      { id: 'rail', opacity: 1 },
    ]);
    roads.handle.setOpacity.mockClear();
    roads.handle.setOrder.mockClear();
    rail.handle.setOpacity.mockClear();
    host.set([
      { id: 'rail', opacity: 1 },
      { id: 'roads', opacity: 0.5 },
    ]);
    expect(roads.mount).toHaveBeenCalledTimes(1);
    expect(roads.handle.setOpacity).not.toHaveBeenCalled();
    expect(roads.handle.setOrder).toHaveBeenLastCalledWith(1);
    expect(rail.handle.setOpacity).not.toHaveBeenCalled();
    expect(rail.handle.setOrder).toHaveBeenLastCalledWith(0);
  });

  it('unmounts removed layers and everything on destroy', () => {
    const { host, roads, rail } = setup();
    host.set([
      { id: 'roads', opacity: 1 },
      { id: 'rail', opacity: 1 },
    ]);
    host.set([{ id: 'rail', opacity: 1 }]);
    expect(roads.handle.unmount).toHaveBeenCalledTimes(1);
    expect(rail.handle.unmount).not.toHaveBeenCalled();
    host.destroy();
    expect(rail.handle.unmount).toHaveBeenCalledTimes(1);
    expect(host.mountedIds()).toEqual([]);
  });

  it('reports unknown ids and carries on with the rest', () => {
    const { host, roads } = setup();
    expect(
      host.set([
        { id: 'ghosts', opacity: 1 },
        { id: 'roads', opacity: 2 },
      ]),
    ).toEqual(['ghosts']);
    expect(roads.handle.setOpacity).toHaveBeenLastCalledWith(1);
    expect(roads.handle.setOrder).toHaveBeenLastCalledWith(0);
  });

  it('discards an asynchronous mount that finishes after the layer was removed', async () => {
    const registry = new LayerRegistry<Context>();
    const slow = fakeLayer('slow');
    let finish: (handle: MountedLayer) => void = () => undefined;
    registry.register({
      ...slow.definition,
      mount: () =>
        new Promise<MountedLayer>((resolve) => {
          finish = resolve;
        }),
    });
    const host = new LayerHost(registry, { name: 'ctx' });
    host.set([{ id: 'slow', opacity: 0.3 }]);
    host.set([]);
    finish(slow.handle);
    await Promise.resolve();
    expect(slow.handle.unmount).toHaveBeenCalledTimes(1);
    expect(slow.handle.setOpacity).not.toHaveBeenCalled();
  });

  it('applies the latest opacity to an asynchronous mount when it arrives', async () => {
    const registry = new LayerRegistry<Context>();
    const slow = fakeLayer('slow');
    let finish: (handle: MountedLayer) => void = () => undefined;
    registry.register({
      ...slow.definition,
      mount: () =>
        new Promise<MountedLayer>((resolve) => {
          finish = resolve;
        }),
    });
    const host = new LayerHost(registry, { name: 'ctx' });
    host.set([{ id: 'slow', opacity: 0.3 }]);
    host.set([{ id: 'slow', opacity: 0.8 }]);
    finish(slow.handle);
    await Promise.resolve();
    expect(slow.handle.setOpacity).toHaveBeenCalledTimes(1);
    expect(slow.handle.setOpacity).toHaveBeenCalledWith(0.8);
  });

  it('reports a layer that fails to mount and lets it be tried again', () => {
    const registry = new LayerRegistry<Context>();
    const broken = fakeLayer('broken');
    broken.mount.mockImplementationOnce(() => {
      throw new Error('no data');
    });
    registry.register(broken.definition);
    const onError = vi.fn<(id: string, error: unknown) => void>();
    const host = new LayerHost(registry, { name: 'ctx' }, onError);
    host.set([{ id: 'broken', opacity: 1 }]);
    expect(onError).toHaveBeenCalledWith('broken', expect.any(Error));
    expect(host.mountedIds()).toEqual([]);
    host.set([{ id: 'broken', opacity: 1 }]);
    expect(host.mountedIds()).toEqual(['broken']);
  });
});
