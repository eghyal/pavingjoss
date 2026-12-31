import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ShopCmsEditor } from "../components/shop/ShopCmsEditor";
import { ShopHighlights } from "../components/shop/ShopHighlights";
import { DEFAULT_SHOP_CMS } from "@/constants/cmsDefaults";
import { apiFetch } from "@/utils/api";
import { broadcastCmsUpdate } from "@/utils/cmsLiveSync";

vi.mock("@/utils/api", () => ({ apiFetch: vi.fn() }));
vi.mock("@/utils/cmsLiveSync", () => ({ broadcastCmsUpdate: vi.fn() }));
vi.mock("@/shared/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { username: "editor" } }),
}));
vi.mock("@/shared/contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));

it("publishes three inspiration messages with per-card defaults and preserves other settings", async () => {
  const fetch = vi.mocked(apiFetch);
  fetch.mockResolvedValue({ ok: true, error: null, data: { promo_title: "Existing campaign" } });
  const view = render(<ShopCmsEditor />);
  const publish = screen.getAllByRole("button", { name: "Publish to Storefront" })[0];
  await waitFor(() => expect(publish.hasAttribute("disabled")).toBe(false));
  const fields = screen.getAllByLabelText(/^Card [123] ·/);
  expect(fields).toHaveLength(3);
  for (const [i, field] of fields.entries()) {
    fireEvent.change(field, { target: { value: i === 1 ? "  Pesan toko uji  " : " " } });
  }
  fireEvent.click(publish);
  await waitFor(() => expect(broadcastCmsUpdate).toHaveBeenCalledTimes(1));
  const data = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body));
  expect(data.home_messages).toEqual([
    DEFAULT_SHOP_CMS.home_messages[0],
    "Pesan toko uji",
    DEFAULT_SHOP_CMS.home_messages[2],
  ]);
  expect(data.promo_title).toBe("Existing campaign");
  expect(broadcastCmsUpdate).toHaveBeenCalledWith("shop", data);
  view.unmount();
  render(
    <ShopHighlights products={[]} messages={data.home_messages} catalog={vi.fn()} open={vi.fn()} />,
  );
  expect(screen.getByText("Pesan toko uji")).toBeTruthy();
  expect(screen.getAllByText("Yang Mungkin Anda Suka")).toHaveLength(3);
});
