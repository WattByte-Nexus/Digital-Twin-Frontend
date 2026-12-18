import { toast } from "@geolibre/ui";
import type { GroundOverlay } from "../scene/ground-overlay";

// Read in the render callback, before WebGL clears its drawing buffer.
export function exportScene(overlay: GroundOverlay, attribution: string) {
  const { canvas } = overlay;
  const unsubscribe = overlay.subscribe(() => {
    unsubscribe();
    try {
      const output = document.createElement("canvas");
      const scale = canvas.width / canvas.clientWidth;
      output.width = canvas.width;
      output.height = canvas.height + Math.ceil(30 * scale);
      const ctx = output.getContext("2d")!;
      ctx.drawImage(canvas, 0, 0);
      const labels = canvas.parentElement?.querySelector<HTMLCanvasElement>("canvas[aria-hidden]");
      if (labels?.width && labels.height) ctx.drawImage(labels, 0, 0, canvas.width, canvas.height);
      ctx.translate(0, canvas.height);
      ctx.scale(scale, scale);
      const style = getComputedStyle(canvas);
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(0, 0, canvas.clientWidth, 30);
      ctx.fillStyle = style.color;
      ctx.font = "12px " + style.fontFamily;
      const logo = canvas.parentElement?.parentElement?.querySelector<HTMLImageElement>('img[alt="Mapbox"]');
      if (logo?.naturalWidth) ctx.drawImage(logo, 8, 5, 81, 20);
      const start = logo ? 98 : 10;
      ctx.fillText(attribution, start, 19, canvas.clientWidth - start - 8);
      output.toBlob(blob => {
        if (!blob) { toast.error("Scene export failed."); return; }
        const link = document.createElement("a");
        link.download = "nexus-scene.png";
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
      });
    } catch { toast.error("Could not capture this scene."); }
  });
}
