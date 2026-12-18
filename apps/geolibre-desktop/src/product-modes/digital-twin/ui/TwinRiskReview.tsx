import {
  Button, Empty, EmptyDescription, Popover, PopoverClose, PopoverContent, PopoverDescription,
  PopoverHeader, PopoverTitle, PopoverTrigger, ScrollArea, surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import { ChevronDown, ChevronRight, Ruler, Scissors } from "lucide-react";
import type { RiskReview } from "../scene/assets/risk-review";
import { meters, TwinInspectionRadius } from "./TwinInspection";
import { objectTitle } from "./TwinSceneObjects";

interface TwinRiskReviewProps {
  review: RiskReview;
  before: number;
  excluded: string[];
  onExclude(ids: string[]): void;
  radius: number;
  onRadiusChange(value: number): void;
  theme: SurfaceTheme;
  onInspect(hit: RiskReview["spans"][number]): void;
}

function RankedSpans({ review, onInspect, excluded, onExclude }: Pick<TwinRiskReviewProps, "review" | "onInspect" | "excluded" | "onExclude">) {
  return (
    <ScrollArea className="[&_[data-radix-scroll-area-viewport]]:max-h-72 [&_[data-radix-scroll-area-viewport]>div]:block!">
      <ol aria-label="Spans by estimated gap, closest first" className="p-1 pe-4">
        {review.spans.map((hit, index) => {
          const span = objectTitle(hit.span);
          const tree = objectTitle(hit.tree);
          const gap = meters(hit.distanceM);
          return (
            <li key={hit.span.assetId} className="flex items-center">
              <PopoverClose asChild>
                <Button type="button" variant="ghost" onClick={() => onInspect(hit)}
                  aria-label={`Inspect ${span}, ${tree}, estimated gap ${gap}`}
                  className="h-auto min-h-11 min-w-0 flex-1 gap-2 px-2 text-start tabular-nums motion-safe:active:scale-[0.97]">
                  <span className="min-w-5 text-end text-xs text-muted-foreground">{index + 1}</span>
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate">{span}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">{tree}</span>
                  </span>
                  <span className="font-semibold">{gap}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                </Button>
              </PopoverClose>
              <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`Preview removal of ${tree}`}
                title={`Preview removal of ${tree}`} onClick={() => onExclude([...excluded, hit.tree.assetId])}>
                <Scissors aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ol>
    </ScrollArea>
  );
}

export function TwinRiskReview({ review, radius, onRadiusChange, theme, onInspect, before, excluded, onExclude }: TwinRiskReviewProps) {
  const count = review.spans.length;
  const missing = !review.spanCount ? "No spans" : !review.crownCount && !excluded.length ? "No surveyed crowns" : null;
  const summary = missing ?? `${count.toLocaleString()} ${count === 1 ? "span" : "spans"} within ${meters(radius)}`;
  const preview = excluded.length > 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm"
          className="surface-glass group min-h-11 tabular-nums motion-safe:active:scale-[0.97]"
          aria-label={`Risk review, estimated crown gaps, ${summary}${preview ? ", removal preview" : ""}`}>
          <Ruler aria-hidden="true" className={count ? "size-4 text-[hsl(var(--dt-risk-review))]" : "size-4 text-muted-foreground"} />
          <span className="grid text-start">
            <span className="font-semibold">{preview ? "Removal preview" : "Estimated crown gaps"}</span>
            <span className="font-normal text-muted-foreground">{summary}</span>
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 group-data-[state=open]:rotate-180" />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Risk review" sideOffset={8} collisionPadding={12}
        className={`${surfaceThemeClassName(theme)} surface-glass-overlay max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1.5rem)] min-w-(--radix-popover-trigger-width) overflow-y-auto p-0 motion-safe:ease-out motion-safe:data-[state=open]:duration-200 motion-safe:data-[state=closed]:duration-150 motion-reduce:animate-none`}>
        <PopoverHeader className="gap-2 border-b px-4 pt-4">
          <PopoverTitle className="font-semibold">Estimated crown gaps</PopoverTitle>
          <PopoverDescription className="text-xs leading-relaxed">
            Each span is paired with its nearest surveyed crown. A zero gap means the wire meets the crown box. Branch contact is unconfirmed.
          </PopoverDescription>
          <TwinInspectionRadius value={radius} onValueChange={onRadiusChange} />
          <p className="text-xs leading-relaxed text-muted-foreground">Use the scissors to exclude a crown from screening. The scan and inspector keep the original geometry.</p>
          {preview && <div className="rounded-md bg-muted p-2 text-xs tabular-nums">
            <p role="status">{before} → {count} spans in range · {excluded.length} {excluded.length === 1 ? "crown" : "crowns"} excluded</p>
            <div className="flex gap-1">
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => onExclude(excluded.slice(0, -1))}>Undo last</Button>
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => onExclude([])}>Restore all</Button>
            </div>
          </div>}
        </PopoverHeader>
        <div role="status" className="text-xs text-muted-foreground">
          {count ? (
            <div className="flex justify-between px-4 pt-3">
              <span className="font-medium tabular-nums">{summary}</span>
              <span>Closest first</span>
            </div>
          ) : (
            <Empty className="p-4 md:p-4">
              <EmptyDescription className="text-xs">
                {missing ? `${missing} available for review.` : `No spans within ${meters(radius)} of a surveyed crown.`}
              </EmptyDescription>
            </Empty>
          )}
        </div>
        {count > 0 && <RankedSpans excluded={excluded} onExclude={onExclude} review={review} onInspect={onInspect} />}
      </PopoverContent>
    </Popover>
  );
}
