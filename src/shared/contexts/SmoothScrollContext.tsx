import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Lenis, { type ScrollToOptions } from "lenis";
import {
  prefersReducedMotion,
  cleanupScrollerTriggers,
  requestScrollTriggerRefresh,
} from "@/utils/gsapSetup";

export interface SmoothScrollContextValue {
  lenis: Lenis | null;
  scrollerElement: HTMLElement | null;
  scrollTo: (
    target: string | number | HTMLElement,
    options?: Partial<ScrollToOptions>,
  ) => void;
  refreshScrollTrigger: () => void;
}

const defaultScrollTo = (
  target: string | number | HTMLElement,
  options?: Partial<ScrollToOptions>,
) => {
  if (typeof window === "undefined") return;
  if (typeof target === "number") {
    window.scrollTo({
      top: target,
      behavior: options?.immediate || prefersReducedMotion() ? "auto" : "smooth",
    });
    return;
  }
  const el =
    typeof target === "string"
      ? (document.querySelector(target) as HTMLElement | null)
      : target;
  el?.scrollIntoView({
    behavior: options?.immediate || prefersReducedMotion() ? "auto" : "smooth",
    block: "start",
  });
};

const SmoothScrollContext = createContext<SmoothScrollContextValue>({
  lenis: null,
  scrollerElement: null,
  scrollTo: defaultScrollTo,
  refreshScrollTrigger: () => {
    requestScrollTriggerRefresh();
  },
});

export function useSmoothScroll(): SmoothScrollContextValue {
  return useContext(SmoothScrollContext);
}

function shouldPreventLenis(node: HTMLElement): boolean {
  if (!node || typeof node.closest !== "function") return false;
  return Boolean(
    node.closest(
      '[data-lenis-prevent], .react-flow, canvas, [role="dialog"], [aria-modal="true"]',
    ),
  );
}

let activeScrollers = 0;
const scrollSettledListeners = new Set<() => void>();

export function isAnyLenisScrolling(): boolean {
  return activeScrollers > 0;
}

export function subscribeLenisScrollSettled(cb: () => void): () => void {
  scrollSettledListeners.add(cb);
  return () => { scrollSettledListeners.delete(cb); };
}

// Lenis schedules frames on demand, including for nested scrollers. ScrollTrigger
// reads the same native scroll positions. Only polling needs an idle signal.
function trackScrollActivity(target: HTMLElement | Window) {
  let timer: number | undefined;
  const settle = () => {
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timer = undefined;
    activeScrollers--;
    if (activeScrollers === 0) {
      scrollSettledListeners.forEach((callback) => {
        try { callback(); } catch (error) { console.error(error); }
      });
    }
  };
  const onScroll = () => {
    if (timer === undefined) activeScrollers++;
    else window.clearTimeout(timer);
    timer = window.setTimeout(settle, 180);
  };
  target.addEventListener("scroll", onScroll, { passive: true, capture: true });
  return () => {
    target.removeEventListener("scroll", onScroll, true);
    settle();
  };
}

interface LenisRootProviderProps {
  active: boolean;
  routeKey: string;
  children: React.ReactNode;
}

/**
 * Window-level Lenis provider used for public & auth routes.
 * Disabled automatically inside fixed-height ERP/HRIS shells that own their inner <main> scroller.
 */
export function LenisRootProvider({
  active,
  routeKey,
  children,
}: LenisRootProviderProps) {
  const [lenisInstance, setLenisInstance] = useState<Lenis | null>(null);
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    if (!active || typeof window === "undefined") {
      setLenisInstance(null);
      lenisRef.current = null;
      return;
    }

    const lenis = new Lenis({
      lerp: 0.1,
      smoothWheel: true,
      syncTouch: false,
      autoRaf: true,
      allowNestedScroll: true,
      respectReducedMotion: true,
      stopInertiaOnNavigate: true,
      prevent: shouldPreventLenis,
    });

    lenisRef.current = lenis;
    setLenisInstance(lenis);

    const stopTracking = trackScrollActivity(window);

    requestScrollTriggerRefresh(80);

    return () => {
      stopTracking();
      lenis.destroy();
      lenisRef.current = null;
      setLenisInstance(null);
    };
  }, [active]);

  // Reset scroll to top on public/auth route transitions and recalculate ScrollTrigger geometry
  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    } else {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    requestScrollTriggerRefresh(180);
  }, [active, routeKey]);

  const scrollTo = useCallback(
    (target: string | number | HTMLElement, options?: Partial<ScrollToOptions>) => {
      if (lenisRef.current) {
        lenisRef.current.scrollTo(target, {
          offset: 0,
          ...options,
        });
      } else {
        defaultScrollTo(target, options);
      }
    },
    [],
  );

  const refreshScrollTrigger = useCallback(() => {
    lenisRef.current?.resize();
    requestScrollTriggerRefresh();
  }, []);

  const value = useMemo<SmoothScrollContextValue>(
    () => ({
      lenis: lenisInstance,
      scrollerElement: null,
      scrollTo,
      refreshScrollTrigger,
    }),
    [lenisInstance, scrollTo, refreshScrollTrigger],
  );

  return (
    <SmoothScrollContext.Provider value={value}>
      {children}
    </SmoothScrollContext.Provider>
  );
}

interface ScopedLenisProviderProps {
  wrapperRef: React.RefObject<HTMLElement | null>;
  contentRef?: React.RefObject<HTMLElement | null>;
  active?: boolean;
  refreshKey?: string;
  children: React.ReactNode;
}

/**
 * Container-scoped Lenis provider for ERP & HRIS <main> viewports.
 */
export function ScopedLenisProvider({
  wrapperRef,
  contentRef,
  active = true,
  refreshKey,
  children,
}: ScopedLenisProviderProps) {
  const [lenisInstance, setLenisInstance] = useState<Lenis | null>(null);
  const [scrollerEl, setScrollerEl] = useState<HTMLElement | null>(null);
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const wrapperEl = wrapperRef.current;
    if (!active || !wrapperEl || typeof window === "undefined") {
      setLenisInstance(null);
      setScrollerEl(null);
      lenisRef.current = null;
      return;
    }

    const resolvedContent =
      contentRef?.current ||
      (wrapperEl.firstElementChild as HTMLElement | null) ||
      wrapperEl;

    const lenis = new Lenis({
      wrapper: wrapperEl,
      content: resolvedContent,
      eventsTarget: wrapperEl,
      lerp: 0.1,
      smoothWheel: true,
      syncTouch: false,
      autoRaf: true,
      allowNestedScroll: true,
      respectReducedMotion: true,
      prevent: shouldPreventLenis,
    });

    lenisRef.current = lenis;
    setLenisInstance(lenis);
    setScrollerEl(wrapperEl);

    const stopTracking = trackScrollActivity(wrapperEl);

    requestScrollTriggerRefresh(80);

    return () => {
      stopTracking();
      cleanupScrollerTriggers(wrapperEl);
      lenis.destroy();
      lenisRef.current = null;
      setLenisInstance(null);
      setScrollerEl(null);
    };
  }, [active, wrapperRef, contentRef]);

  useEffect(() => {
    if (!active) return;
    const wrapperEl = wrapperRef.current;
    if (!wrapperEl) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
      lenisRef.current.resize();
    } else {
      wrapperEl.scrollTop = 0;
    }
    requestScrollTriggerRefresh(180);
  }, [active, refreshKey, wrapperRef]);

  const scrollTo = useCallback(
    (target: string | number | HTMLElement, options?: Partial<ScrollToOptions>) => {
      if (lenisRef.current) {
        lenisRef.current.scrollTo(target, {
          offset: 0,
          ...options,
        });
      } else if (wrapperRef.current) {
        if (typeof target === "number") {
          wrapperRef.current.scrollTo({
            top: target,
            behavior: options?.immediate || prefersReducedMotion() ? "auto" : "smooth",
          });
        } else {
          defaultScrollTo(target, options);
        }
      }
    },
    [wrapperRef],
  );

  const refreshScrollTrigger = useCallback(() => {
    lenisRef.current?.resize();
    requestScrollTriggerRefresh();
  }, []);

  const value = useMemo<SmoothScrollContextValue>(
    () => ({
      lenis: lenisInstance,
      scrollerElement: scrollerEl,
      scrollTo,
      refreshScrollTrigger,
    }),
    [lenisInstance, scrollerEl, scrollTo, refreshScrollTrigger],
  );

  return (
    <SmoothScrollContext.Provider value={value}>
      {children}
    </SmoothScrollContext.Provider>
  );
}
