export type SettingsSectionId =
  | "account-preferences"
  | "workspace-map"
  | "workspace-simulation"
  | "engine-status";
export const SETTINGS_PAGE_COPY: Record<
  SettingsSectionId,
  { description: string; eyebrow: string; keywords: string; title: string }
> = {
  "account-preferences": {
    eyebrow: "This device",
    title: "Appearance",
    description: "Make the application comfortable to use with your preferred theme and accent.",
    keywords: "theme light dark accent color custom",
  },
  "workspace-map": {
    eyebrow: "Workspace",
    title: "Scene & camera",
    description:
      "Choose a 3D or overhead camera view. Changes apply to this workspace.",
    keywords:
      "view camera scene 3d plan overhead perspective defaults",
  },
  "workspace-simulation": {
    eyebrow: "Workspace",
    title: "Saved scenarios",
    description: "Manage reusable environmental conditions for your simulations.",
    keywords: "library weather wind ignition",
  },
  "engine-status": {
    eyebrow: "Engine",
    title: "Status & health",
    description: "Check connectivity and startup readiness for the configured Engine service.",
    keywords: "api endpoint live ready probes connection last checked",
  },
};
