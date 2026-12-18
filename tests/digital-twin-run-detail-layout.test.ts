import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tsImport } from "tsx/esm/api";

const runsViewSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/RunsView.tsx",
    import.meta.url,
  ),
  "utf8",
);
const runDetailSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/RunDetailView.tsx",
    import.meta.url,
  ),
  "utf8",
);
const runTabsSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/RunDetailTabs.tsx",
    import.meta.url,
  ),
  "utf8",
);
const playbackWorkspaceSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/RunPlaybackWorkspace.tsx",
    import.meta.url,
  ),
  "utf8",
);
test("simulation history invites a first run only after a successful load", async () => {
  const { RunsView } = await tsImport(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/RunsView.tsx",
    { parentURL: import.meta.url, tsconfig: "tsconfig.base.json" },
  );
  const render = (isLoading: boolean, error: Error | null, lastSuccessAt: Date | null) =>
    renderToStaticMarkup(createElement(RunsView, {
      location: "/regions/example/runs",
      regions: [], runs: [], theme: "dark", isLoading, error, lastSuccessAt,
    }));
  assert.match(render(false, null, null), /Loading runs…/);
  const loading = render(true, null, null);
  assert.match(loading, /Loading runs…/);
  assert.doesNotMatch(loading, /No runs yet/);
  const failure = render(false, new Error("Internal API details"), null);
  assert.match(failure, /Couldn’t load runs/);
  assert.doesNotMatch(failure, /No runs yet|Internal API details/);
  for (const polling of [false, true]) {
    const empty = render(polling, null, new Date());
    assert.match(empty, /No runs yet/);
    assert.equal(empty.match(/New simulation/g)?.length, 1);
    assert.doesNotMatch(empty, /No matching runs|Loading runs…/);
  }
});

test("simulation history opens a run from its scenario cell", () => {
  assert.match(
    runsViewSource,
    /<TableCell>\s*<Button[\s\S]*?onClick=\{\(\) => onOpenRun\(run\.id, run\.regionId\)\}[\s\S]*?\{run\.scenarioName \?\? "Open run"\}[\s\S]*?<\/Button>\s*<\/TableCell>/,
  );
  assert.match(
    runsViewSource,
    /<TableCell className="font-mono text-xs">\{run\.id\}<\/TableCell>/,
  );
});

test("run detail positions graphs beside or below the expandable scene and provides playback", () => {
  assert.match(playbackWorkspaceSource, /aria-label=\{sceneExpanded \? "Restore scene size" : "Expand scene"\}/);
  assert.match(playbackWorkspaceSource, /setSceneExpanded\(\(expanded\) => !expanded\)/);
  assert.match(playbackWorkspaceSource, /pendingSceneBoundsRef\.current = sceneCardRef\.current\?\.getBoundingClientRect\(\) \?\? null/);
  assert.match(playbackWorkspaceSource, /sceneCard\.animate\(/);
  assert.match(playbackWorkspaceSource, /prefers-reduced-motion/);
  assert.match(playbackWorkspaceSource, /sceneExpanded \? "lg:grid-cols-1" : "lg:grid-cols-\[minmax\(0,1\.35fr\)_minmax\(360px,0\.8fr\)\]"/);
  assert.match(playbackWorkspaceSource, /sceneExpanded \? "lg:grid-cols-2" : "grid-cols-1"/);
  assert.match(playbackWorkspaceSource, /Affected area over time/);
  assert.match(playbackWorkspaceSource, /Active fire cells/);
  assert.match(playbackWorkspaceSource, /aria-label=\{playing \? "Pause playback" : "Play playback"\}/);
  assert.match(playbackWorkspaceSource, /const RUN_PLAYBACK_INTERVAL_MS = 250;/);
  assert.match(playbackWorkspaceSource, /aria-label="Simulation playback tick"/);
  assert.match(playbackWorkspaceSource, /ref=\{sceneCardRef\}[\s\S]*?aria-label="Simulation timeline"[\s\S]*?absolute inset-x-3 bottom-3/);
  assert.doesNotMatch(runDetailSource, /Run timeline/);
  assert.match(runTabsSource, /<TabsTrigger value="overview">Overview<\/TabsTrigger>/);
  assert.match(runTabsSource, /fill-primary text-primary-foreground/);
  assert.match(runTabsSource, /text-sm font-medium text-foreground">Tick \{tick\} completed/);
  assert.match(runTabsSource, /<ScrollArea className="h-\[min\(32rem,50vh\)\][^"]*scroll-area-viewport[^\"]*overscroll-contain/);
  assert.match(runTabsSource, /fill-\[hsl\(var\(--dt-status-ok-text\)\)\]/);
  assert.match(runTabsSource, /fill-destructive text-destructive-foreground/);
  assert.match(runDetailSource, /label="Area consumed"/);
  assert.match(runTabsSource, /run\.metrics\.burned_area_hectares/);
  assert.match(runTabsSource, /Affected land cover/);
  assert.match(runTabsSource, /entry\.area_hectares/);
  assert.match(runTabsSource, /entry\.percentage/);
});
