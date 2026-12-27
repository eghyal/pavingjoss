import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AnnualEventBanner } from "@/shared/layouts/AnnualEventBanner";
import { ANNUAL_EVENT_PRESETS, mergePublicCms } from "../cmsDefaults";

it("reserves one banner, recovers from broken artwork and respects a new focal point", () => {
  const cms = mergePublicCms({
    event_enabled: true,
    event_ornament_url: "/banner.webp",
    event_name: "Celebration",
  });
  const { rerender, container } = render(<AnnualEventBanner cms={cms} />);
  const image = screen.getByRole("img");
  expect(image.style.objectFit).toBe("contain");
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
  expect(screen.getByRole("img").style.objectPosition).toBe("70% 25%");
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
