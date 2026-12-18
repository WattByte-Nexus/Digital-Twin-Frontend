import {
  MapToolButton, Button, Input, Popover, PopoverAnchor, PopoverContent, PopoverTitle, PopoverTrigger,
  surfaceThemeClassName, toast, type SurfaceTheme,
} from "@geolibre/ui";
import { Bookmark, Camera, Crosshair, Footprints, Scan, Trash2 } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import type { TwinCameraPose, TwinCoordinate, TwinViewport } from "../scene/types";
import { exportScene } from "./export-scene";

type BookmarkView = { name: string; pose: TwinCameraPose };

function readViews(key: string): BookmarkView[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "[]");
    return data.filter(({ name, pose }: BookmarkView) => typeof name === "string"
      && (pose.mode === "plan" || pose.mode === "3d")
      && [pose.alpha, pose.beta, pose.radius, pose.center.longitude, pose.center.latitude, pose.center.elevation].every(Number.isFinite)
      && Math.abs(pose.center.latitude) <= 90 && Math.abs(pose.center.longitude) <= 180
      && pose.radius > 0 && pose.beta > 0 && pose.beta < Math.PI / 2);
  } catch { return []; }
}

export function TwinViews({ viewport, theme, storageKey, onMode, onFocus, attribution }: {
  viewport: TwinViewport;
  theme: SurfaceTheme;
  storageKey: string;
  onMode(mode: TwinCameraPose["mode"]): void;
  onFocus(): void;
  attribution: string;
}) {
  const [views, setViews] = useState(() => readViews(storageKey));
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<{ point: TwinCoordinate; x: number; y: number }>();
  const { canvas, pick } = viewport.overlay;
  useEffect(() => {
    let start: PointerEvent | undefined;
    const down = (event: PointerEvent) => { start = event.button === 2 ? event : undefined; };
    const cancel = () => { start = undefined; };
    const move = (event: PointerEvent) => {
      if (start && Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY) > 4) cancel();
    };
    const up = (event: PointerEvent) => {
      move(event);
      if (!start || start.pointerId !== event.pointerId) return;
      cancel();
      const point = pick(event.clientX, event.clientY);
      if (!point) return;
      const rect = canvas.getBoundingClientRect();
      setTarget({ point, x: event.clientX - rect.left, y: event.clientY - rect.top });
      setOpen(true);
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", cancel);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", cancel);
    };
  }, [canvas, pick]);

  function changeOpen(value: boolean) {
    if (!value) setTarget(undefined);
    setOpen(value);
  }
  function restore(pose: TwinCameraPose) {
    onMode(pose.mode);
    viewport.restorePose(pose);
    changeOpen(false);
  }
  function persist(next: BookmarkView[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setViews(next);
      setName("");
    } catch { toast.error("Could not update saved views in this browser."); }
  }
  const action = "h-11 w-full justify-start motion-safe:active:scale-[0.97]";
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      {target && canvas.parentElement && createPortal(
        <PopoverAnchor className="absolute" style={{ left: target.x, top: target.y }} />, canvas.parentElement
      )}
      <PopoverTrigger asChild>
        <MapToolButton theme={theme} side="right" className="size-11" aria-label="Camera tools and saved views">
          <Bookmark aria-hidden="true" />
        </MapToolButton>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" sideOffset={8} collisionPadding={12}
        onCloseAutoFocus={event => { event.preventDefault(); canvas.focus({ preventScroll: true }); }}
        className={`${surfaceThemeClassName(theme)} surface-glass-overlay w-72 max-h-(--radix-popover-content-available-height) overflow-y-auto p-2 motion-safe:data-[state=open]:duration-200 motion-safe:data-[state=closed]:duration-150 motion-reduce:animate-none`}>
        <PopoverTitle className="px-3 py-2 font-semibold">Camera tools</PopoverTitle>
        {target && <Button variant="ghost" className={action} onClick={() => restore({ ...viewport.pose(), center: target.point })}>
          <Crosshair aria-hidden="true" /> Center here
        </Button>}
        <Button variant="ghost" className={action} onClick={() => {
          const pose = viewport.pose();
          restore({ ...pose, center: target?.point ?? pose.center, mode: "3d", radius: 16, beta: Math.acos(2 / 16) });
        }}><Footprints aria-hidden="true" /> Ground view{target ? " here" : ""}</Button>
        <Button variant="ghost" className={action} onClick={onFocus}><Scan aria-hidden="true" /> Focus mode <span className="ms-auto text-muted-foreground">F</span></Button>
        <Button variant="ghost" className={action} onClick={() => {
          changeOpen(false);
          exportScene(viewport.overlay, attribution);
        }}><Camera aria-hidden="true" /> Download scene PNG</Button>
        <form className="mt-2 flex items-center gap-1 border-t pt-2" onSubmit={event => {
          event.preventDefault();
          const label = name.trim();
          if (label) persist([{ name: label, pose: viewport.pose() }, ...views]);
        }}>
          <Input className="h-11 min-w-0" aria-label="View name" placeholder="Name current view" maxLength={48} value={name} onChange={event => setName(event.target.value)} />
          <Button type="submit" className="h-11" disabled={!name.trim() || views.some(view => view.name === name.trim())}>Save</Button>
        </form>
        <p className="px-2 py-2 text-xs text-muted-foreground">Saved on this device for this region</p>
        {views.map(view => <div className="flex" key={view.name}>
          <Button className="h-11 min-w-0 flex-1 justify-start" variant="ghost" onClick={() => restore(view.pose)}><span className="truncate">{view.name}</span></Button>
          <Button className="size-11" variant="ghost" size="icon" aria-label={`Remove ${view.name}`} onClick={() => persist(views.filter(item => item !== view))}><Trash2 aria-hidden="true" /></Button>
        </div>)}
      </PopoverContent>
    </Popover>
  );
}
