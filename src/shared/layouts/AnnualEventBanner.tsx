import React, { useState } from "react";
import { ANNUAL_EVENT_PRESETS, eventTemplate, type PublicCmsConfig } from "@/constants/cmsDefaults";
import "./annualEvent.css";

export function AnnualEventBanner({ cms }: { cms: PublicCmsConfig }) {
  const url = cms.event_ornament_url.trim();
  return <Artwork key={url} url={url} cms={cms} />;
}

function Artwork({ cms, url }: { cms: PublicCmsConfig; url: string }) {
  const [failed, setFailed] = useState(false);
  const [compact, setCompact] = useState(false);
  const template = eventTemplate(url);
  const originalName =
    template && ANNUAL_EVENT_PRESETS.find((p) => p.ornament_svg_data_url === url)?.event_name;
  const fit = template ? "template" : cms.event_ornament_fit;
  const label = cms.event_name?.trim() || "Paving Joss";
  const position =
    fit === "contain" ? "center" : `${cms.event_ornament_pos_x}% ${cms.event_ornament_pos_y}%`;
  const repeat = fit === "repeat-x";
  const caption = compact && fit === "contain" && !!cms.event_name?.trim();
  return (
    <div className="event-frame">
      <div className="event-ornament" data-fit={fit} data-failed={failed || undefined}>
        {template ? (
          <>
            <img className="event-pattern" src={template.pattern} alt="" />
            <div className="event-copy">
              <strong>
                {cms.event_name && cms.event_name !== originalName
                  ? cms.event_name
                  : template.title}
              </strong>
              <span>{template.subtitle}</span>
            </div>
          </>
        ) : failed ? (
          <strong className="event-caption">{label}</strong>
        ) : (
          <>
            <img
              alt={caption ? "" : label}
              src={url}
              draggable={false}
              className={repeat ? "event-probe" : "event-image"}
              onLoad={(e) =>
                setCompact(e.currentTarget.naturalWidth < 4 * e.currentTarget.naturalHeight)
              }
              onError={() => setFailed(true)}
              style={{ objectFit: fit === "cover" ? "cover" : "contain", objectPosition: position }}
            />
            {repeat && (
              <div
                className="event-repeat"
                aria-hidden="true"
                style={{
                  backgroundImage: `url(${JSON.stringify(url)})`,
                  backgroundPosition: position,
                }}
              />
            )}
            {!caption && fit === "contain" && cms.event_name && (
              <span className="event-mobile-name" aria-hidden="true">
                {label}
              </span>
            )}
            {caption && <strong className="event-caption">{label}</strong>}
          </>
        )}
      </div>
    </div>
  );
}
