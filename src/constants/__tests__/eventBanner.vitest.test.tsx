import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AnnualEventBanner } from "@/shared/layouts/AnnualEventBanner";
import { ANNUAL_EVENT_PRESETS, mergePublicCms } from "../cmsDefaults";

it("reserves one banner, recovers from broken artwork and keeps legacy cover artwork intact", () => {
  const cms = mergePublicCms({
    event_enabled: true,
    event_ornament_url: "/banner.webp",
    event_name: "Celebration",
  });
  const { rerender, container } = render(<AnnualEventBanner cms={cms} />);
  const image = screen.getByRole("img");
  expect(image.getAttribute("width")).toBe("1920");
  expect(image.getAttribute("height")).toBe("240");
  expect(container.querySelector(".event-ornament")?.getAttribute("data-fit")).toBe("contain");
  fireEvent.error(image);
  expect(screen.getByText("Celebration")).toBeTruthy();
  rerender(
    <AnnualEventBanner
      cms={{
        ...cms,
        event_ornament_url: "/new.webp",
        event_ornament_fit: "cover",
        event_ornament_pos_x: 70,
        event_ornament_pos_y: 25,
      }}
    />,
  );
  expect(container.querySelector(".event-ornament")?.getAttribute("data-fit")).toBe("contain");
  expect(screen.getByRole("img").getAttribute("src")).toBe("/new.webp");
  rerender(<AnnualEventBanner cms={{ ...cms, event_ornament_fit: "repeat-x" }} />);
  expect(container.querySelector(".event-repeat")).toBeTruthy();
  expect(container.querySelectorAll(".event-ornament")).toHaveLength(1);
});
it("renders preset text accessibly even for an old cropped configuration", () => {
  const cms = mergePublicCms({
    event_ornament_url: ANNUAL_EVENT_PRESETS[0].ornament_svg_data_url,
    event_ornament_fit: "cover",
  });
  const { container } = render(<AnnualEventBanner cms={cms} />);
  expect(container.querySelector(".event-copy strong")?.textContent).toContain("RAMADHAN");
  expect(container.querySelector(".event-pattern")?.getAttribute("alt")).toBe("");
});

it("keeps a single complete banner across all three admin previews and removes it when disabled", async () => {
  const { PublicCmsLivePreview } = await import("@/features/admin/components/PublicCmsLivePreview");
  const cms = mergePublicCms({
    event_enabled: true,
    event_name: "Hari jadi",
    event_ornament_url: "/anniversary.webp",
    event_ornament_fit: "cover",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false })),
  );
  try {
    const { container, rerender } = render(<PublicCmsLivePreview cms={cms} />);
    for (const name of ["Home", "Careers", "Shop"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(container.querySelectorAll(".event-ornament")).toHaveLength(1);
      expect(container.querySelector(".event-image")?.getAttribute("src")).toBe(
        "/anniversary.webp",
      );
      expect(container.querySelector(".event-ornament")?.getAttribute("data-fit")).toBe("contain");
    }
    rerender(<PublicCmsLivePreview cms={{ ...cms, event_enabled: false }} />);
    expect(container.querySelector(".event-frame")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
