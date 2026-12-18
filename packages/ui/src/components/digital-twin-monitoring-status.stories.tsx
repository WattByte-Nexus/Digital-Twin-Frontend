import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { DigitalTwinMonitoringStatus } from "./digital-twin-monitoring-status";

const meta = {
  title: "Digital Twin/Monitoring Status",
  component: DigitalTwinMonitoringStatus,
  args: {
    detail: "Weather data loaded",
    label: "Current",
    onOpenDiagnostics: fn(),
    themeMode: "dark",
    tone: "current",
  },
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof DigitalTwinMonitoringStatus>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Current: Story = {};

export const Degraded: Story = {
  args: {
    detail: "Live conditions may have changed.",
    label: "Stale weather",
    observedAt: new Date(Date.now() - 9000000).toISOString(),
    onOpenWeather: fn(),
    tone: "degraded",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "Stale weather. Live conditions may have changed."
    );
    await userEvent.click(
      canvas.getByRole("button", { name: /stale weather.*2 hours ago/i })
    );
    const menu = within(document.body);
    await expect(menu.getByText(/Last observation/)).toBeVisible();
    await userEvent.click(
      menu.getByRole("menuitem", { name: "Weather details" })
    );
    await expect(args.onOpenWeather).toHaveBeenCalledOnce();
  },
};

export const Offline: Story = {
  args: {
    detail: "Unable to connect",
    label: "Offline",
    tone: "offline",
  },
};

export const Light: Story = {
  args: {
    themeMode: "light",
  },
};

export const MenuOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: /monitoring status: current/i,
      })
    );
    await expect(within(document.body).getByText("Diagnostics")).toBeVisible();
  },
};
