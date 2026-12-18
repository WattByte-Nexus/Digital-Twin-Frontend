import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const appSource = readFileSync(
  new URL("../apps/geolibre-desktop/src/App.tsx", import.meta.url),
  "utf8"
);
const workspaceSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/DigitalTwinMapWorkspace.tsx",
    import.meta.url
  ),
  "utf8"
);
const assetsViewSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/assets/AssetsView.tsx",
    import.meta.url
  ),
  "utf8"
);
const scenarioBuilderSource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/ScenarioBuilder.tsx",
    import.meta.url
  ),
  "utf8"
);
const accessBoundarySource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/product-modes/digital-twin/DigitalTwinAccessBoundary.tsx",
    import.meta.url
  ),
  "utf8"
);
const topbarSource = readFileSync(
  new URL(
    "../packages/ui/src/components/digital-twin-topbar.tsx",
    import.meta.url
  ),
  "utf8"
);
const storySource = readFileSync(
  new URL(
    "../apps/geolibre-desktop/src/components/map/DigitalTwinMapWorkspace.stories.tsx",
    import.meta.url
  ),
  "utf8"
);
const threeDTilesPluginSource = readFileSync(
  new URL(
    "../packages/plugins/src/plugins/maplibre-3d-tiles.ts",
    import.meta.url
  ),
  "utf8"
);
const rootPackageSource = readFileSync(
  new URL("../package.json", import.meta.url),
  "utf8"
);

describe("Digital Twin frontend composition", () => {
  it("uses the Map Workspace component for the production Digital Twin route", () => {
    assert.match(appSource, /route\.mode === "digital-twin"/);
    assert.match(appSource, /<DigitalTwinMapWorkspace/);
    assert.match(appSource, /showWeather/);
  });

  it("keeps Storybook and production on the same workspace implementation", () => {
    assert.match(
      storySource,
      /import \{ DigitalTwinMapWorkspace \} from "\.\.\/\.\.\/product-modes\/digital-twin\/ui\/DigitalTwinMapWorkspace"/
    );
    assert.doesNotMatch(storySource, /function DigitalTwinMapWorkspace/);
  });

  it("loads localhost region access from the Engine catalog", () => {
    assert.match(accessBoundarySource, /createDevelopmentAccess/);
    assert.match(accessBoundarySource, /fetchDigitalTwinRegions/);
    assert.match(accessBoundarySource, /VITE_DIGITAL_TWIN_DEV_REGION_ID/);
  });

  it("does not define fallback region identities in the workspace", () => {
    assert.doesNotMatch(workspaceSource, /const WORKSPACE_REGIONS/);
    assert.doesNotMatch(workspaceSource, /"(?:front-range|denver|boulder)"/);
    assert.doesNotMatch(workspaceSource, /id: "denver"/);
    assert.doesNotMatch(workspaceSource, /id: "boulder"/);
  });

  it("keeps a separate navigation landmark and shares the header row on wide screens", () => {
    assert.match(
      topbarSource,
      /<\/header>\s*\{mapToolbar \? \(\s*<nav\s+aria-label="Map controls"/
    );
    assert.doesNotMatch(
      topbarSource,
      /<header[\s\S]*?\{mapToolbar \? \([\s\S]*?<\/header>/
    );
    assert.ok(topbarSource.includes("@[65rem]/chrome:contents"));
    assert.ok(topbarSource.includes("@[65rem]/chrome:flex-1"));
    assert.equal(topbarSource.match(/border-b border-separator/g)?.length, 2);
    assert.match(topbarSource, /<nav[\s\S]*?bg-card/);
  });

  it("shows the live map controls while the scenario builder is open", () => {
    assert.match(
      workspaceSource,
      /const showLiveSceneChrome =\s*!settingsOpen &&[\s\S]*?\(activeDestination === "live" \|\|\s*\(activeDestination === "scenarios" && scenarioBuilderOpen\)\)/
    );
    assert.match(workspaceSource, /mapToolbar=\{\s*showLiveSceneChrome \?/);
  });


  it("keeps the scenario map interactive behind draggable floating panels", () => {
    assert.match(
      scenarioBuilderSource,
      /<FloatingMapPanel\s+aria-label="Simulation run setup"/
    );
    assert.match(scenarioBuilderSource, /<FloatingMapPanelDragHandle/);
    assert.doesNotMatch(scenarioBuilderSource, /<WeatherSettingsFloatingPanel/);
    assert.doesNotMatch(scenarioBuilderSource, /Open weather settings/);
  });

  it("populates simulation areas from API-backed workspace regions", () => {
    assert.match(workspaceSource, /<ScenariosView[\s\S]*?regions=\{regions\}/);
    assert.match(
      scenarioBuilderSource,
      /regions\.map\(\(region\) =>[\s\S]*?<SelectMenuItem key=\{region\.id\} value=\{region\.id\}/
    );
    assert.doesNotMatch(
      scenarioBuilderSource,
      /<SelectMenuItem value="Boulder Foothills">/
    );
    assert.doesNotMatch(
      scenarioBuilderSource,
      /initialRequest\?\.scenario \?\? "Boulder Foothills/
    );
  });

  it("keeps simulation weather distinct from map appearance", () => {
    assert.match(scenarioBuilderSource, /fetchDigitalTwinWeatherPage/);
    assert.match(scenarioBuilderSource, /Base weather version/);
    assert.match(scenarioBuilderSource, /Scene appearance and lighting do not change these inputs/);
    assert.match(workspaceSource, /<WeatherSettingsFloatingPanel/);
  });

  it("supports Engine-compatible synthetic duration and direct timesteps", () => {
    assert.match(scenarioBuilderSource, /id="simulation-duration" type="number"/);
    assert.match(scenarioBuilderSource, /The Engine uses one-hour timesteps/);
    assert.match(scenarioBuilderSource, /id="run-timestep"/);
    assert.match(scenarioBuilderSource, /Bounded UTC interval/);
  });




  it("opens an API-backed asset catalog from its own workspace destination", () => {
    assert.match(workspaceSource, /activeDestination === "assets"/);
    assert.match(workspaceSource, /<AssetsView/);
    assert.doesNotMatch(workspaceSource, /const WORKSPACE_ASSETS/);
    assert.match(assetsViewSource, /fetchDigitalTwinAssets/);
    assert.match(assetsViewSource, /importDigitalTwinAssetCsv/);
    assert.match(assetsViewSource, /type,properties,coords/);
    assert.match(assetsViewSource, /updateDigitalTwinAsset/);
    assert.match(assetsViewSource, /deleteDigitalTwinAsset/);
    assert.match(assetsViewSource, /Add assets/);
    assert.match(assetsViewSource, /Edit properties/);
    assert.match(
      assetsViewSource,
      /<TabsTrigger value="properties">Properties<\/TabsTrigger>/
    );
    assert.match(
      assetsViewSource,
      /<TabsTrigger value="environment">Environment<\/TabsTrigger>/
    );
    assert.match(
      assetsViewSource,
      /<TabsTrigger value="lineage">Lineage<\/TabsTrigger>/
    );
    assert.match(assetsViewSource, /Latest Engine result/);
    assert.match(assetsViewSource, /physics\.weatherVersion/);
    assert.match(assetsViewSource, /physics\.maxDisplacementM/);
    assert.match(assetsViewSource, /<FilterSearch/);
    assert.match(assetsViewSource, /<Table>/);
    assert.match(assetsViewSource, /sort\("region"\)/);
    assert.match(assetsViewSource, /setRegionFilter/);
    assert.match(
      assetsViewSource,
      /aria-label=\{mode === "add" \? "Add assets"/
    );
    assert.doesNotMatch(assetsViewSource, /<Dialog/);
    assert.doesNotMatch(assetsViewSource, /Total assets/);
  });

  it("contains an asset-catalog render failure without replacing the workspace", () => {
    assert.match(
      workspaceSource,
      /import \{ SectionErrorBoundary \} from "\.\.\/\.\.\/\.\.\/components\/common\/error-boundaries"/
    );
    assert.match(
      workspaceSource,
      /activeDestination === "assets" \? \(\s*<SectionErrorBoundary[\s\S]*?label="Asset catalog"[\s\S]*?resetKeys=\{\[activeRegionId, location\]\}[\s\S]*?<AssetsView/
    );
  });



  it("does not ship the obsolete frontend-bundled Golden point cloud", () => {
    const bundledDatasetPath = ["/data", "usgs-lidar", "golden-city"].join("/");
    const buildCommand = ["build", "lidar", "golden"].join(":");

    assert.equal(
      existsSync(
        new URL(
          `../apps/geolibre-desktop/public${bundledDatasetPath}`,
          import.meta.url
        )
      ),
      false
    );
    assert.equal(threeDTilesPluginSource.includes(bundledDatasetPath), false);
    assert.equal(rootPackageSource.includes(buildCommand), false);
  });


  it("keeps diagnostic status and the conductor network card out of the map", () => {
    assert.doesNotMatch(workspaceSource, /<DigitalTwinMapStatus/);
    assert.doesNotMatch(workspaceSource, /Retry point cloud/);
    assert.doesNotMatch(workspaceSource, /Retry power lines/);
    assert.doesNotMatch(workspaceSource, /SurveyNetworkLegend/);
  });
});
