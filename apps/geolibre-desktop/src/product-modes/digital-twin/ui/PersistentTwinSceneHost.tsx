import type { TwinSceneController } from "../scene/types";
import { type RefObject, useCallback, useEffect, useRef } from "react";

interface PersistentTwinSceneHostProps {
  contentEl: HTMLElement;
  sceneControllerRef: RefObject<TwinSceneController | null>;
  onActivate: () => void;
  parkingHostRef: RefObject<HTMLDivElement | null>;
}

export function PersistentTwinSceneHost({
  contentEl,
  sceneControllerRef,
  onActivate,
  parkingHostRef,
}: PersistentTwinSceneHostProps) {
  const resumeFrameRef = useRef<number | null>(null);

  const setHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (resumeFrameRef.current !== null) {
        window.cancelAnimationFrame(resumeFrameRef.current);
        resumeFrameRef.current = null;
      }

      if (!host) {
        const currentHost = contentEl.parentElement;
        const parkingHost = parkingHostRef.current;
        sceneControllerRef.current?.setActive(false);
        if (!currentHost || !parkingHost || currentHost === parkingHost) return;

        const { height, width } = currentHost.getBoundingClientRect();
        if (height > 0 && width > 0) {
          parkingHost.style.height = `${height}px`;
          parkingHost.style.width = `${width}px`;
        }
        parkingHost.replaceChildren(contentEl);
        return;
      }

      onActivate();
      host.replaceChildren(contentEl);
      resumeFrameRef.current = window.requestAnimationFrame(() => {
        resumeFrameRef.current = null;
        if (!host.isConnected || host.clientHeight === 0 || host.clientWidth === 0) return;
        sceneControllerRef.current?.resize();
        sceneControllerRef.current?.setActive(true);
      });
    },
    [contentEl, sceneControllerRef, onActivate, parkingHostRef],
  );

  useEffect(
    () => () => {
      if (resumeFrameRef.current !== null) {
        window.cancelAnimationFrame(resumeFrameRef.current);
      }
    },
    [],
  );

  return (
    <div
      className="relative h-full min-h-0 w-full flex-1 overflow-hidden"
      data-persistent-twin-scene-host=""
      ref={setHost}
    />
  );
}
