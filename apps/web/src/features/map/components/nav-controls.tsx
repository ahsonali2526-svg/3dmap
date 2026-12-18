import { HouseIcon, MaximizeIcon, MinimizeIcon, MinusIcon, PlusIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMap, useViewChange } from '../map-context';
import { Compass } from './compass';
import { ControlButton } from './control-button';

/** Pitch of the tilted ("3D") view the toggle goes to. */
const TILTED_PITCH = -35;
/** Steeper than this counts as looking straight down. */
const FLAT_PITCH = -80;

function useFullscreen(target: HTMLElement | null) {
  const [active, setActive] = useState(false);
  // iPhones do not offer element full screen at all; the button is then left out.
  const supported = typeof document.fullscreenEnabled === 'boolean' && document.fullscreenEnabled;

  useEffect(() => {
    const update = (): void => {
      setActive(target !== null && document.fullscreenElement === target);
    };
    update();
    document.addEventListener('fullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
    };
  }, [target]);

  const toggle = (): void => {
    if (target === null) return;
    const done =
      document.fullscreenElement === target
        ? document.exitFullscreen()
        : target.requestFullscreen();
    // Refused (no user gesture, permissions policy): the button simply does nothing.
    done.catch(() => undefined);
  };

  return { supported, active, toggle };
}

/** The column of camera controls: compass, zoom, home, 2D/3D, full screen. */
function NavControls() {
  const { t } = useTranslation();
  const { engine, actions, surface } = useMap();
  const view = useViewChange(engine);
  const fullscreen = useFullscreen(surface);

  if (engine === null) return null;
  const lookingDown = (view?.view.pitch ?? -90) < FLAT_PITCH;

  return (
    <div
      role="group"
      aria-label={t('map.controls.label')}
      className="pointer-events-none flex flex-col items-center gap-2"
    >
      <Compass engine={engine} />
      <div className="pointer-events-none flex flex-col">
        <ControlButton
          aria-label={t('map.controls.zoomIn')}
          title={t('map.controls.zoomIn')}
          className="rounded-b-none border-b-0"
          onClick={() => {
            engine.zoomBy(0.5);
          }}
        >
          <PlusIcon aria-hidden="true" />
        </ControlButton>
        <ControlButton
          aria-label={t('map.controls.zoomOut')}
          title={t('map.controls.zoomOut')}
          className="rounded-t-none"
          onClick={() => {
            engine.zoomBy(2);
          }}
        >
          <MinusIcon aria-hidden="true" />
        </ControlButton>
      </div>
      <ControlButton
        aria-label={t('map.controls.home')}
        title={t('map.controls.home')}
        onClick={actions.goHome}
      >
        <HouseIcon aria-hidden="true" />
      </ControlButton>
      <ControlButton
        aria-label={lookingDown ? t('map.controls.tilt') : t('map.controls.flat')}
        title={lookingDown ? t('map.controls.tilt') : t('map.controls.flat')}
        data-mode={lookingDown ? '2d' : '3d'}
        className="font-mono text-sm font-semibold"
        onClick={() => {
          engine.tiltTo(lookingDown ? TILTED_PITCH : -90);
        }}
      >
        {/* The label is where the button takes you, like the zoom buttons. */}
        <span aria-hidden="true">{lookingDown ? '3D' : '2D'}</span>
      </ControlButton>
      {fullscreen.supported && (
        <ControlButton
          // A phone held sideways is too short for five buttons above the
          // credits line: this is the one that can go.
          className="[@media(max-height:420px)]:hidden"
          aria-label={
            fullscreen.active ? t('map.controls.exitFullscreen') : t('map.controls.fullscreen')
          }
          title={
            fullscreen.active ? t('map.controls.exitFullscreen') : t('map.controls.fullscreen')
          }
          aria-pressed={fullscreen.active}
          onClick={fullscreen.toggle}
        >
          {fullscreen.active ? (
            <MinimizeIcon aria-hidden="true" />
          ) : (
            <MaximizeIcon aria-hidden="true" />
          )}
        </ControlButton>
      )}
    </div>
  );
}

export { NavControls };
