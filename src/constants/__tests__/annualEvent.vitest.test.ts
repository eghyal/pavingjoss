import { describe, expect, it } from "vitest";
import { ANNUAL_EVENT_PRESETS, mergePublicCms } from "../cmsDefaults";

describe("Annual Event ornaments", () => {
  it.each(ANNUAL_EVENT_PRESETS)("renders valid SVG and restores legacy $id artwork", (preset) => {
    const url = preset.ornament_svg_data_url;
    const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1));
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.documentElement.getAttribute("viewBox")).toBe("0 0 1920 240");
    expect(doc.querySelectorAll("text")).toHaveLength(2);

    const saved = url.replaceAll("%26amp%3B", "%26");
    expect(mergePublicCms({ event_ornament_url: saved }).event_ornament_url).toBe(url);
  });

  it("preserves custom artwork", () => {
    const url = "/uploads/banner.webp?fit=cover&size=large";
    expect(mergePublicCms({ event_ornament_url: url }).event_ornament_url).toBe(url);
  });
});

import { eventTemplate, isAnnualEventActive } from "../cmsDefaults";
it("switches at WIB midnight, including the entire last day", () => {
  const cms = {
    event_enabled: true,
    event_ornament_url: "/banner.webp",
    event_start_date: "2026-12-31",
    event_end_date: "2027-01-01",
  };
  for (const [date, expected] of [
    ["2026-12-30T16:59:59Z", false],
    ["2026-12-30T17:00:00Z", true],
    ["2027-01-01T16:59:59Z", true],
    ["2027-01-01T17:00:00Z", false],
  ] as const) {
    expect(isAnnualEventActive(cms, new Date(date))).toBe(expected);
  }
  expect(
    isAnnualEventActive({ ...cms, event_start_date: "2026-02-30" }, new Date("2026-12-31")),
  ).toBe(false);
});
it("keeps preset copy out of the background and normalizes saved custom layouts", () => {
  for (const preset of ANNUAL_EVENT_PRESETS) {
    const template = eventTemplate(preset.ornament_svg_data_url)!;
    expect(template.title).toBeTruthy();
    expect(decodeURIComponent(template.pattern)).not.toContain("<text ");
  }
  expect(
    mergePublicCms({
      event_ornament_url: " /image.webp ",
      event_ornament_fit: "cover",
      event_ornament_height: 84,
      event_ornament_pos_x: -12,
      event_ornament_pos_y: 110,
    }),
  ).toMatchObject({
    event_ornament_url: "/image.webp",
    event_ornament_fit: "contain",
    event_ornament_height: 240,
    event_ornament_pos_x: 0,
    event_ornament_pos_y: 100,
  });
});
