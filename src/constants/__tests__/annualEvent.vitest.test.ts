import { describe, expect, it } from "vitest";
import { ANNUAL_EVENT_PRESETS, mergePublicCms } from "../cmsDefaults";

describe("Annual Event ornaments", () => {
  it.each(ANNUAL_EVENT_PRESETS)("renders valid SVG and restores legacy $id artwork", (preset) => {
    const url = preset.ornament_svg_data_url;
    const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1));
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.querySelectorAll("text")).toHaveLength(2);

    const saved = url.replaceAll("%26amp%3B", "%26");
    expect(mergePublicCms({ event_ornament_url: saved }).event_ornament_url).toBe(url);
  });

  it("preserves custom artwork", () => {
    const url = "/uploads/banner.webp?fit=cover&size=large";
    expect(mergePublicCms({ event_ornament_url: url }).event_ornament_url).toBe(url);
  });
});
