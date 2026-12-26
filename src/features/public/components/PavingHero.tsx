import { useEffect, useRef, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Award, ShieldCheck, Zap } from "lucide-react";
import type { PublicCmsConfig } from "@/constants/cmsDefaults";
import { trackActivity } from "@/services/visitorAnalyticsService";
import { GsapStatStringCounter } from "@/shared/motion/GsapMotion";
import { gsap, useGSAP } from "@/utils/gsapSetup";
import "./pavingHero.css";

const desktopArt = "(min-width: 1100px) and (not (pointer: coarse))";
function watchDesktop(onChange: () => void) {
  const query = window.matchMedia(desktopArt);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const hasDesktopArt = () => window.matchMedia(desktopArt).matches;

const badges = [ShieldCheck, Zap, Award];

export function PavingHero({ cms, onCatalog, themed }: { themed: boolean; cms: PublicCmsConfig; onCatalog: () => void }) {
  const showProducts = useSyncExternalStore(watchDesktop, hasDesktopArt, () => false);
  const field = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLSpanElement>(null);

  const intro = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      if (!intro.current) return;
      gsap.from(intro.current.children, {
        opacity: 0.76,
        y: 12,
        duration: 0.38,
        stagger: 0.045,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });
    });
    return () => media.revert();
  }, { scope: intro });

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: no-preference)");
    const background = field.current;
    const icon = arrow.current;
    if (!background || !icon) return;
    let dispose: (() => void)[] = [];
    let version = 0;

    const reset = () => {
      version += 1;
      dispose.forEach((cleanup) => cleanup());
      dispose = [];
      icon.classList.remove("paving-cta-animated");
    };

    const start = () => {
      reset();
      if (!preference.matches || (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency < 4)) return;
      const current = version;

      const animateArrow = () => {
        void import("lottie-web/build/player/lottie_light").then(({ default: lottie }) => {
          if (current !== version) return;
          const animation = lottie.loadAnimation({
            container: icon,
            renderer: "svg",
            autoplay: true,
            loop: false,
            animationData: {
              v: "5.12.0", fr: 30, ip: 0, op: 15, w: 24, h: 24,
              layers: [{
                ty: 4, ip: 0, op: 15, st: 0,
                ks: { o: { k: 100 }, r: { k: 0 }, a: { k: [0, 0, 0] }, s: { k: [100, 100, 100] },
                  p: { a: 1, k: [{ t: 0, s: [-2, 0, 0], e: [2, 0, 0], i: { x: 0.3, y: 1 }, o: { x: 0.3, y: 0 } }, { t: 8, s: [2, 0, 0], e: [0, 0, 0], i: { x: 0.3, y: 1 }, o: { x: 0.3, y: 0 } }, { t: 14, s: [0, 0, 0] }] } },
                shapes: [
                  { ty: "sh", ks: { a: 0, k: { v: [[5, 12], [19, 12], [13, 6], [19, 12], [13, 18]], i: [[0, 0],[0, 0],[0, 0],[0, 0],[0, 0]], o: [[0, 0],[0, 0],[0, 0],[0, 0],[0, 0]], c: false } } },
                  { ty: "st", c: { k: [0.35, 0.08, 0.08, 1] }, o: { k: 100 }, w: { k: 1.65 }, lc: 2, lj: 2 },
                ],
              }],
            },
          });
          icon.classList.add("paving-cta-animated");
          dispose.push(() => animation.destroy());
        }).catch(() => {});
      };
      const cta = icon.closest("a");
      cta?.addEventListener("pointerenter", animateArrow, { once: true });
      dispose.push(() => cta?.removeEventListener("pointerenter", animateArrow));

      if (!showProducts || themed || typeof IntersectionObserver !== "function" || !matchMedia("(min-width: 768px) and (pointer: fine)").matches) return;
      let effect: ReturnType<typeof import("vanta/dist/vanta.fog.min").default> | undefined;
      const releaseFog = () => {
        const renderer = effect?.renderer;
        effect?.destroy();
        effect = undefined;
        renderer?.dispose();
        renderer?.forceContextLoss();
      };
      let started = false;
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) {
          releaseFog();
          started = false;
          return;
        }
        if (started) return;
        started = true;
        void Promise.all([import("vanta/dist/vanta.fog.min"), import("three")]).then(([{ default: fog }, THREE]) => {
          if (current !== version || !started || effect) return;
          effect = fog({ el: background, THREE, mouseControls: false, touchControls: false, gyroControls: false,
            highlightColor: 0xf33221, midtoneColor: 0xce0909, lowlightColor: 0xa30808, baseColor: 0xbb0a09,
            blurFactor: 0.8, speed: 0.35, zoom: 0.85, scale: Math.max(2, window.devicePixelRatio * 1.5), minHeight: 200, minWidth: 200 });
        }).catch(() => {});
      });
      observer.observe(background);
      dispose.push(() => { observer.disconnect(); releaseFog(); });
    };

    start();
    preference.addEventListener("change", start);
    return () => { preference.removeEventListener("change", start); reset(); };
  }, [themed, showProducts]);

  return (
    <section className="paving-hero" aria-labelledby="paving-headline">
      <div ref={field} className="paving-hero-field" aria-hidden="true" />
      <div className="paving-hero-content">
        <div ref={intro} className="paving-hero-intro">
          <h1 id="paving-headline">
            {cms.hero_title_line1}<br />
            <span className="paving-title-accent">
              {cms.hero_title_highlight}
              <svg viewBox="0 0 600 24" preserveAspectRatio="none" aria-hidden="true">
                <path d="M1 6 Q294 26 593 1 C601 0 602 10 594 11 Q294 29 1 8 Q-1 7 1 6Z" />
              </svg>
            </span>
          </h1>
          <p className="paving-hero-copy">{cms.hero_subtitle}</p>
          <div className="paving-actions">
            <Link to="/shop" className="paving-action paving-primary" onClick={() => trackActivity({
              module: "PUBLIC", activity_type: "SECTION_VIEW", title: "Klik Pesan Sekarang menuju Toko", page_url: "/shop",
            })}>
              {cms.hero_primary_cta}
              <span className="paving-cta-icon" aria-hidden="true">
                <ArrowRight size={19} />
                <span ref={arrow} />
              </span>
            </Link>
            <button type="button" className="paving-action paving-secondary" onClick={() => {
              trackActivity({ module: "PUBLIC", activity_type: "SECTION_VIEW", title: "Membuka Modal Galeri Katalog Produk", page_url: "/" });
              onCatalog();
            }}>{cms.hero_secondary_cta}</button>
          </div>
          {cms.show_stats && cms.stats?.length > 0 && (
            <ul className="paving-trust">
              {cms.stats.slice(0, 3).map((stat, index) => {
                const Icon = badges[index];
                return <li key={index}>
                  <Icon size={19} aria-hidden="true" />
                  <div><strong><GsapStatStringCounter value={stat.value} /></strong><span>{stat.label}</span></div>
                </li>;
              })}
            </ul>
          )}
        </div>
        {showProducts && (
          <div className="paving-hero-product" aria-hidden="true">
            <img className="paving-hex" src="/images/paving-hex.webp" alt="" width={840} height={768} decoding="async" />
            <img className="paving-brick" src="/images/paving-single.webp" alt="" width={1440} height={960} decoding="async" fetchPriority="high" />
          </div>
        )}
      </div>
    </section>
  );
}
