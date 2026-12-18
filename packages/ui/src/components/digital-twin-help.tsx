import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
import { Kbd, KbdGroup } from "./kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { surfaceThemeClassName, type SurfaceTheme } from "../lib/surface-theme";

const sections = [
  {
    title: "Workspace",
    shortcuts: [
      ["Search regions, assets, and runs", "/"],
      ["Open the command palette", "⌘ or Ctrl", "K"],
      ["Dismiss a menu or dialog", "Esc"],
    ],
  },
  {
    title: "When the map has focus",
    shortcuts: [
      ["Pan", "Arrow keys"],
      ["Rotate and tilt in 3D", "Shift", "Arrow keys"],
      ["Zoom in or out", "+ or −"],
      ["Reset north", "N"],
      ["Toggle focus mode", "F"],
      ["Camera tools at a location", "Right-click"],
      ["Leave focus mode", "Esc"],
    ],
  },
] as const;

export function DigitalTwinHelp({ theme }: { theme: SurfaceTheme }) {
  const [open, setOpen] = useState(false);
  const overlay = `${surfaceThemeClassName(theme)} surface-glass-overlay`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <Button
              aria-label="Help and keyboard shortcuts"
              className="size-11 shrink-0 text-muted-foreground hover:text-foreground"
              variant="ghost"
              size="icon"
            >
              <CircleHelp aria-hidden="true" className="size-4" />
            </Button>
          </DialogTrigger>
        </TooltipTrigger>
        {/* Unmount the tooltip immediately so its exit cannot intercept Escape. */}
        {!open && (
          <TooltipContent className={overlay}>
            Help and keyboard shortcuts
          </TooltipContent>
        )}
      </Tooltip>
      <DialogContent className={overlay}>
        <DialogHeader className="pe-6">
          <DialogTitle>Help and keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Drag the map to pan, right-drag to rotate, or scroll to zoom. Select
            an object to inspect it.
          </DialogDescription>
        </DialogHeader>
        {sections.map(({ title, shortcuts }) => (
          <section key={title}>
            <h3 className="mb-2 text-sm font-semibold">{title}</h3>
            <dl className="divide-y divide-separator text-sm">
              {shortcuts.map(([action, ...keys]) => (
                <div
                  className="flex items-center justify-between gap-3 py-2"
                  key={action}
                >
                  <dt>{action}</dt>
                  <dd className="shrink-0">
                    <KbdGroup>
                      {keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </KbdGroup>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}
