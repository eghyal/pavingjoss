import React from "react";
import {
  LayoutTemplate,
  ArrowRight,
  Building2,
  MapPin,
} from "lucide-react";
import { PublicCmsConfig, DEFAULT_SHOP_CMS } from "@/constants/cmsDefaults";
import { PublicTopExperience, usePublicScene } from "@/shared/layouts/PublicLayout";
import { Badge } from "@/shared/ui";

export interface PublicCmsLivePreviewProps {
  cms: PublicCmsConfig;
}

export const PublicCmsLivePreview = React.memo(function PublicCmsLivePreview({ cms }: PublicCmsLivePreviewProps) {
  const [page, setPage] = React.useState<"Home" | "Careers" | "Shop">("Home");
  const { sceneProps, eventActive: eventCurrentlyActive, palette } = usePublicScene(cms);
  const previewPrimaryColor = palette.primary;
  const [careers, setCareers] = React.useState<{ hero_title?: string; hero_subtitle?: string }>({});
  const [shop, setShop] = React.useState(DEFAULT_SHOP_CMS);
  React.useEffect(() => {
    if (page === "Home") return;
    const controller = new AbortController();
    fetch("/api/cms/" + page.toLowerCase(), { signal: controller.signal, cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!data || controller.signal.aborted) return;
        if (page === "Shop") setShop({ ...DEFAULT_SHOP_CMS, ...data });
        else setCareers(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [page]);

  return (
    <div className="xl:col-span-5 xl:sticky xl:top-6 space-y-4">
      <div className="bg-white rounded-xl border border-stone-200/90 shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LayoutTemplate className="w-4 h-4 text-stone-600" />
            <span className="text-xs font-bold text-stone-800">
              Live Preview — Public, Careers &amp; Shop Scene
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-full border border-black/15"
              style={{ backgroundColor: previewPrimaryColor }}
            />
            <Badge variant={eventCurrentlyActive ? "success" : "neutral"}>
              {eventCurrentlyActive ? "Event Scene" : "Default Scene"}
            </Badge>
          </div>
        </div>

        <div className="flex gap-1 p-2">
          {(["Home", "Careers", "Shop"] as const).map(name => (
            <button type="button" key={name} aria-pressed={page === name} onClick={() => setPage(name)}
              className="flex-1 rounded-full px-2 py-2 text-xs font-bold aria-pressed:bg-stone-900 aria-pressed:text-white">
              {name}
            </button>
          ))}
        </div>
        <div {...sceneProps} data-home-event={(page === "Home" && eventCurrentlyActive) || undefined} className="home-preview-frame bg-[#F5F5F4] max-h-[680px] overflow-y-auto">
          <PublicTopExperience cmsOverride={cms} previewMode landing home={page === "Home"}
            extraAnnouncementText={page === "Shop" && shop.announcement_enabled ? shop.announcement_text : undefined} />
          <div className={`brand-banner p-5 text-white [overflow-wrap:anywhere] ${page === "Home" ? "" : "text-center"}`}>
            <h3 className="text-2xl font-black tracking-tight leading-tight">
              {page === "Home" ? <>{cms.hero_title_line1}<br />{cms.hero_title_highlight}</> :
                page === "Shop" ? shop.header_title : careers.hero_title || "Membangun Masa Depan Infrastruktur Berkualitas"}
            </h3>
            <p className="mt-2 text-xs leading-relaxed">
              {page === "Home" ? cms.hero_subtitle : page === "Shop" ? shop.header_subtitle : careers.hero_subtitle}
            </p>
            <div className={`mt-4 flex flex-wrap gap-2 text-xs font-bold ${page === "Home" ? "" : "justify-center"}`}>
              <span className="inline-flex items-center gap-1 rounded-full px-3 py-2" style={{ background: palette.surfaceTint, color: palette.badgeText }}>
                {page === "Home" ? cms.hero_primary_cta : page === "Shop" ? shop.trust_badge_1 : "Jelajahi Lowongan Kerja"}
                {page === "Home" && <ArrowRight size={14} />}
              </span>
              <span className="rounded-full border border-white/50 px-3 py-2">
                {page === "Home" ? cms.hero_secondary_cta : page === "Shop" ? shop.trust_badge_2 : "Lacak Status Berkas Lamaran"}
              </span>
            </div>
            {page === "Home" && cms.show_stats && (
              <div className="mt-4 flex flex-wrap gap-3 text-xs">
                {cms.stats.slice(0, 3).map(stat => <span key={stat.label}>{stat.value} · {stat.label}</span>)}
              </div>
            )}
          </div>

          {/* About & Experts Preview */}
          {page === "Home" && (cms.show_about || cms.show_experts) && (
            <div className="p-5 bg-stone-50/70 space-y-3">
              {cms.show_about && (
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-stone-900">
                    {cms.about_title}
                  </div>
                  <p className="text-[11px] text-stone-600 mt-1 leading-relaxed">
                    {cms.about_description}
                  </p>
                </div>
              )}
              {cms.show_experts && (
                <div className="pt-2 space-y-2">
                  <div className="text-[11px] font-bold text-stone-700">
                    {cms.experts_section_title} ({cms.experts.length})
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {cms.experts.map((ex) => (
                      <div
                        key={ex.id}
                        className="p-2.5 rounded-lg bg-white border border-stone-200/80"
                      >
                        <div className="text-xs font-bold text-stone-900">
                          {ex.name}
                        </div>
                        <div
                          className="text-[10px] font-semibold"
                          style={{ color: previewPrimaryColor }}
                        >
                          {ex.role}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Portfolio Preview */}
          {page === "Home" && cms.show_portfolio && (
            <div className="p-5 bg-white space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span
                    className="text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: previewPrimaryColor }}
                  >
                    {cms.portfolio_section_badge}
                  </span>
                  <h4 className="text-sm font-black text-stone-900">
                    {cms.portfolio_section_title}
                  </h4>
                </div>
                <Badge variant="neutral">
                  {cms.portfolio_items.length} Projects
                </Badge>
              </div>
              <div className="space-y-2">
                {cms.portfolio_items.slice(0, 2).map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl bg-stone-50 border border-stone-200/80 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[10px] font-bold text-stone-500">
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-stone-400" />
                        {item.client_name}
                      </span>
                      <span
                        className="font-mono"
                        style={{ color: previewPrimaryColor }}
                      >
                        {item.supply_volume}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-stone-900">
                      {item.project_name}
                    </div>
                    <div className="text-[11px] italic text-stone-600 line-clamp-2">
                      "{item.testimonial_quote}"
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Contact & Footer Preview */}
          <div className="p-5 bg-stone-900 text-white space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
              <MapPin className="w-3.5 h-3.5" />
              <span>{cms.address_headline}</span>
            </div>
            <div className="text-xs text-stone-300">{cms.address_full}</div>
            {page === "Home" && cms.show_cta_banner && (
              <div
                className="mt-3 p-3 rounded-lg border border-white/15 flex items-center justify-between gap-2"
                style={{ backgroundColor: `${previewPrimaryColor}45` }}
              >
                <div>
                  <div className="text-xs font-bold">
                    {cms.cta_banner_title}
                  </div>
                  <div className="text-[10px] text-stone-200">
                    {cms.phone_display} · {cms.email}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded bg-emerald-500 text-stone-950 text-[10px] font-black shrink-0">
                  {cms.cta_banner_button}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
