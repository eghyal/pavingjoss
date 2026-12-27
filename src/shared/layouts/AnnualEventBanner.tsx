import React, { useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import {
  ANNUAL_EVENT_PRESETS,
  EVENT_ARTWORK,
  eventTemplate,
  type PublicCmsConfig,
} from "@/constants/cmsDefaults";
import "./annualEvent.css";

export function AnnualEventBanner({ cms }: { cms: PublicCmsConfig }) {
  const url = cms.event_ornament_url.trim();
  return <Artwork key={url} url={url} cms={cms} />;
}

function Artwork({ cms, url }: { cms: PublicCmsConfig; url: string }) {
  const [failed, setFailed] = useState(false);
  const [tiles, setTiles] = useState(1);
  const viewer = useRef<HTMLDialogElement>(null);
  const template = eventTemplate(url);
  const originalName =
    template && ANNUAL_EVENT_PRESETS.find((p) => p.ornament_svg_data_url === url)?.event_name;
  const name = cms.event_name?.trim();
  const label = name || "Paving Joss";
  const repeat = !template && cms.event_ornament_fit === "repeat-x";
  const hasImage = !failed && !template;
  const fit = template ? "template" : repeat ? "repeat-x" : "contain";

  return (
    <div className="event-frame">
      <div className="event-ornament" data-fit={fit} data-failed={failed || undefined}>
        {template ? (
          <>
            <img className="event-pattern" src={template.pattern} alt="" />
            <div className="event-copy">
              <strong>{name && name !== originalName ? name : template.title}</strong>
              <span>{template.subtitle}</span>
            </div>
          </>
        ) : failed ? (
          <strong className="event-caption">{label}</strong>
        ) : (
          <div className={repeat ? "event-repeat" : "event-artwork"}>
            <img
              alt={label}
              src={url}
              width={EVENT_ARTWORK.width}
              height={EVENT_ARTWORK.height}
              fetchPriority="high"
              draggable={false}
              className="event-image"
              onLoad={({ currentTarget: image }) => {
                if (!image.naturalWidth || !image.naturalHeight) return;
                // Repeat whole tiles only. The last tile must not be clipped.
                const count =
                  (EVENT_ARTWORK.width * image.naturalHeight) /
                  (EVENT_ARTWORK.height * image.naturalWidth);
                setTiles(Math.max(1, Math.min(32, Math.floor(count))));
              }}
              onError={() => setFailed(true)}
            />
            {repeat &&
              Array.from({ length: tiles - 1 }, (_, index) => (
                <img key={index} className="event-image" src={url} alt="" draggable={false} />
              ))}
          </div>
        )}
      </div>
      {hasImage && (
        <div className="event-edge" aria-hidden="true">
          <div className={repeat ? "event-repeat" : "event-artwork"}>
            {Array.from({ length: repeat ? tiles : 1 }, (_, index) => (
              <img key={index} className="event-image" src={url} alt="" draggable={false} />
            ))}
          </div>
        </div>
      )}
      {hasImage && !repeat && (
        <>
          <button
            type="button"
            className="event-enlarge"
            aria-haspopup="dialog"
            onClick={() => {
              const dialog = viewer.current;
              if (!dialog) return;
              dialog.showModal();
              dialog.querySelector("section")?.scrollTo(0, 0);
            }}
          >
            <span>
              Perbesar banner <Maximize2 size={13} aria-hidden="true" />
            </span>
          </button>
          <dialog ref={viewer} className="event-viewer" aria-label={label} data-lenis-prevent="">
            <div>
              <strong>{label}</strong>
              <button
                type="button"
                aria-label="Tutup gambar"
                onClick={() => viewer.current?.close()}
              >
                <X size={20} />
              </button>
            </div>
            <section tabIndex={0} aria-label="Geser untuk melihat detail gambar">
              <img loading="lazy" src={url} alt={label} />
            </section>
            <p>Geser untuk melihat detail gambar</p>
          </dialog>
        </>
      )}
    </div>
  );
}
