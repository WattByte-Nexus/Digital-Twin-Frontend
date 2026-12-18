import { forwardRef } from "react";
import { Button, type ButtonProps } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { surfaceThemeClassName, type SurfaceTheme } from "../lib/surface-theme";
import { cn } from "../lib/utils";

type MapToolButtonProps = ButtonProps & {
  theme: SurfaceTheme;
  "aria-label": string;
  side?: "bottom" | "right" | "left";
};

/** Use one hit area and one icon scale for labeled and icon-only map tools. */
export const MapToolButton = forwardRef<HTMLButtonElement, MapToolButtonProps>(
  ({ theme, side = "bottom", className, ...props }, ref) => (
    <Tooltip>
      <TooltipTrigger asChild onFocus={event => {
        // A pointer selection restores focus to the trigger as the menu closes.
        if (!event.currentTarget.matches(":focus-visible")) event.preventDefault();
      }}>
        <Button ref={ref} type="button" variant="ghost" size="sm"
          className={cn(
            "relative h-9 min-w-11 shrink-0 gap-1.5 rounded-lg px-2 text-foreground after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 aria-expanded:bg-accent motion-safe:active:scale-[0.97] [&>svg]:size-4",
            className
          )}
          {...props}
        />
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={8}
        className={cn(surfaceThemeClassName(theme), "surface-glass-overlay motion-safe:duration-150 motion-reduce:animate-none")}>
        {props["aria-label"]}
      </TooltipContent>
    </Tooltip>
  )
);
MapToolButton.displayName = "MapToolButton";
