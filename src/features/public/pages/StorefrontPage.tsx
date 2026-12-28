import { QuickMenu, CategoryRail, ShopGuide } from "../components/shop/MobileShopExperience";
import { MobileSocialShopFeed } from "../components/shop/MobileSocialShopFeed";
import { ShopMobileBottomNav, type ShopMobileTab } from "../components/shop/ShopMobileBottomNav";
import {
  Maximize,
  ListFilter,
  UserRound,
  Heart,
  LayoutGrid,
  List as ListIcon,
  GalleryVertical,
} from "lucide-react";
import { useWishlist } from "../components/shop/useWishlist";
import { ProductReviews } from "../components/shop/ProductReviews";
import type { CatalogMode } from "../components/shop/ProductCard";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { ShopHeader } from "@/features/public/components/shop/ShopHeader";
import {
  PublicFooter,
  PublicTopExperience,
  usePublicCmsConfig,
  usePublicScene,
} from "@/shared/layouts/PublicLayout";
import { ProductCard } from "@/features/public/components/shop/ProductCard";
import { ProductDetailModal } from "@/features/public/components/shop/ProductDetailModal";
import { CartDrawer } from "@/features/public/components/shop/CartDrawer";
import { CheckoutModal } from "@/features/public/components/shop/CheckoutModal";
import { OrderSuccessModal } from "@/features/public/components/shop/OrderSuccessModal";
import { OrderTrackingModal } from "@/features/public/components/shop/OrderTrackingModal";
import {
  CustomerAuthModal,
  PendingAuthAction,
} from "@/features/public/components/shop/CustomerAuthModal";
import { CustomerProfileModal } from "@/features/public/components/shop/CustomerProfileModal";
import { StorefrontRfqModal } from "@/features/public/components/shop/StorefrontRfqModal";
import { useShopCart } from "@/hooks/useShopCart";
import { ShopProduct } from "@/types/shop";
import { formatIDR } from "@/utils/format";
import {
  ShieldCheck,
  Truck,
  Sparkles,
  Filter,
  ChevronDown,
  RefreshCw,
  ArrowRight,
  FileText,
  Package,
  HelpCircle,
} from "lucide-react";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { fetchJsonWithSmartCache, invalidateSmartCache } from "@/utils/clientCache";
import {
  trackPageView,
  trackSearch,
  trackFilter,
  trackProductView,
  trackCartAdd,
  rotateVisitorSession,
} from "@/services/visitorAnalyticsService";
import {
  DEFAULT_SHOP_CMS,
  mergeShopCms,
  ShopCmsConfig,
  ShopBundleItem,
} from "@/constants/cmsDefaults";
import {
  getLatestCmsSnapshot,
  recordServerCmsSnapshot,
  subscribeToCmsUpdates,
} from "@/utils/cmsLiveSync";
import { subscribeToCatalogUpdates } from "@/utils/shopLiveSync";
import { gsap, useGSAP } from "@/utils/gsapSetup";
import { useSmoothScroll } from "@/shared/contexts/SmoothScrollContext";
import { GsapReveal, KpiCounter, useStaggerBatch } from "@/shared/motion/GsapMotion";

export default function Shop() {
  const { showToast } = useToast();
  const { refreshScrollTrigger } = useSmoothScroll();
  const shopHeroRef = useRef<HTMLElement | null>(null);
  const bundlesGridRef = useRef<HTMLDivElement | null>(null);
  const productsGridRef = useRef<HTMLDivElement | null>(null);
  const infoSectionsRef = useRef<HTMLElement | null>(null);

  // Customer authentication state (hydrated cleanly from cache, immediately verified by HttpOnly session cookie)
  const [customer, setCustomer] = useState<any | null>(() => {
    try {
      const raw = localStorage.getItem("shop_customer_session_v1");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const provider = String(parsed?.auth_provider || "").toUpperCase();
      if (!["OTP", "GOOGLE"].includes(provider)) {
        localStorage.removeItem("shop_customer_session_v1");
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const {
    items: cartItems,
    totalItems,
    subtotal,
    totalWeightKg,
    addToCart,
    updateQty,
    removeFromCart,
    clearCart,
    hydrateFromSnapshot,
  } = useShopCart(customer?.id);

  const [products, setProducts] = useState<ShopProduct[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [mobile, setMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [bundlesOpen, setBundlesOpen] = useState(false);
  const [tab, setTab] = useState<ShopMobileTab>("HOME");
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setMobile(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const [mode, setMode] = useState<CatalogMode>("grid");
  const [savedOnly, setSavedOnly] = useState(false);
  const wishlist = useWishlist(customer?.shop_customer_id || customer?.id);
  const shown = savedOnly ? products.filter((p) => wishlist.ids.includes(p.id)) : products;
  const [sortBy, setSortBy] = useState<string>("popular");
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [shopCms, setShopCms] = useState<ShopCmsConfig>(() => {
    const snap = getLatestCmsSnapshot<Partial<ShopCmsConfig>>("shop");
    return snap ? mergeShopCms(snap) : DEFAULT_SHOP_CMS;
  });
  const publicCms = usePublicCmsConfig();
  const { sceneProps, sceneThemeActive, palette: harmonized } = usePublicScene(publicCms);
  const activePrimaryColor = harmonized.primary;
  const activeSecondaryColor = harmonized.secondary;

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [pendingAuthAction, setPendingAuthAction] = useState<PendingAuthAction | null>(null);

  // Modals state
  const [selectedProduct, setSelectedProduct] = useState<ShopProduct | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isTrackingOpen, setIsTrackingOpen] = useState(false);
  const [lastPlacedOrder, setLastPlacedOrder] = useState<any>(null);
  const [trackingOrderNumber, setTrackingOrderNumber] = useState<string>("");

  // Customer Orders state ("Pesanan Saya")
  const [customerOrders, setCustomerOrders] = useState<any[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);

  // Contact Person & Project RFQ Modal State
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [selectedProductForContact, setSelectedProductForContact] = useState<ShopProduct | null>(
    null,
  );
  const [rfqPrefill, setRfqPrefill] = useState<{ qty?: string; notes?: string } | null>(null);

  const getSavedOrderNumbers = (): string[] => {
    try {
      const raw = localStorage.getItem("pavingjoss_customer_order_numbers_v1");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const rememberOrderNumber = (orderNum: string) => {
    if (!orderNum) return;
    try {
      const existing = getSavedOrderNumbers();
      if (!existing.includes(orderNum)) {
        const next = [orderNum, ...existing].slice(0, 30);
        localStorage.setItem("pavingjoss_customer_order_numbers_v1", JSON.stringify(next));
      }
    } catch {}
  };

  const ordersRequest = useRef<AbortController | null>(null);
  const fetchCustomerOrders = async (activeCust = customer) => {
    ordersRequest.current?.abort();
    const controller = new AbortController();
    ordersRequest.current = controller;
    if (!activeCust?.id) {
      setCustomerOrders([]);
      return;
    }

    setIsLoadingOrders(true);
    try {
      const res = await fetch("/api/shop/customer-orders?scope=owned", {
        signal: controller.signal,
        credentials: "include",
      });
      const json = await res.json();
      if (controller.signal.aborted) return;
      if (res.ok && json?.success && Array.isArray(json.data)) {
        setCustomerOrders(json.data);
      } else if (res.status === 401) {
        setCustomerOrders([]);
      }
    } catch (err) {
      if (!controller.signal.aborted) console.warn("Failed to load customer orders:", err);
    } finally {
      if (!controller.signal.aborted) setIsLoadingOrders(false);
    }
  };

  // Listen for customer auth changes across components/tabs and validate session with server
  useEffect(() => {
    const syncLocalAuthState = () => {
      try {
        const raw = localStorage.getItem("shop_customer_session_v1");
        if (!raw) {
          setCustomer(null);
          return;
        }
        const parsed = JSON.parse(raw);
        const provider = String(parsed?.auth_provider || "").toUpperCase();
        if (!["OTP", "GOOGLE"].includes(provider)) {
          localStorage.removeItem("shop_customer_session_v1");
          setCustomer(null);
          return;
        }
        setCustomer(parsed);
      } catch {
        setCustomer(null);
      }
    };

    window.addEventListener("shop_customer_auth_changed", syncLocalAuthState);
    window.addEventListener("storage", syncLocalAuthState);
    return () => {
      window.removeEventListener("shop_customer_auth_changed", syncLocalAuthState);
      window.removeEventListener("storage", syncLocalAuthState);
    };
  }, []);

  // Validate and restore active customer session from HttpOnly cookie on mount
  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/shop/customer-session", {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          if (
            !controller.signal.aborted &&
            (res.status === 401 || res.status === 403 || res.status === 404)
          ) {
            localStorage.removeItem("shop_customer_session_v1");
            setCustomer(null);
          }
          return null;
        }
        return json;
      })
      .then((json) => {
        if (controller.signal.aborted || !json?.success || !json?.data) return;
        localStorage.setItem("shop_customer_session_v1", JSON.stringify(json.data));
        setCustomer(json.data);
      })
      .catch(() => {});

    return () => {
      controller.abort();
    };
  }, []);

  // Fetch customer's orders whenever customer logs in or changes
  useEffect(() => {
    setCustomerOrders([]);
    if (customer) void fetchCustomerOrders(customer);
    else setIsLoadingOrders(false);
    return () => ordersRequest.current?.abort();
  }, [customer?.id, customer?.email, customer?.phone]);

  // Sync cart updates to server if customer is authenticated
  const syncCustomerCart = async (customerId: string, updatedItems: any[]) => {
    if (!customerId) return;
    try {
      await fetch("/api/shop/customer-cart-sync", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          cart_items: updatedItems,
        }),
      });
    } catch (err) {
      console.warn("Background cart sync note:", err);
    }
  };

  const isInitialCartSyncMount = useRef(true);

  useEffect(() => {
    if (isInitialCartSyncMount.current) {
      isInitialCartSyncMount.current = false;
      return;
    }
    if (!customer?.id) return;
    const timer = setTimeout(() => {
      syncCustomerCart(customer.id, cartItems);
    }, 400);
    return () => clearTimeout(timer);
  }, [cartItems, customer?.id]);

  const isInitialSearchMount = useRef(true);
  const fetchProductsRef = useRef<((opts?: { forceRefresh?: boolean }) => Promise<void>) | null>(
    null,
  );

  const applyCatalogResponse = (json: any) => {
    if (json?.success) {
      const nextProducts: ShopProduct[] = json.data || [];
      setProducts(nextProducts);
      if (Array.isArray(json.categories)) {
        setCategories([
          ...new Set<string>(
            json.categories.filter(
              (item: unknown) => typeof item === "string" && item.trim() && item !== "ALL",
            ),
          ),
        ]);
      }
      setSelectedProduct((prev) => {
        if (!prev) return prev;
        const updatedMatch = nextProducts.find((p) => String(p.id) === String(prev.id));
        return updatedMatch || prev;
      });
    } else {
      setProducts([]);
    }
  };

  const catalogRequest = useRef(0);
  const fetchProducts = async (options?: { forceRefresh?: boolean }) => {
    const request = ++catalogRequest.current;
    setHasError(false);
    const params = new URLSearchParams();
    if (selectedCategory && selectedCategory !== "ALL") {
      params.append("category", selectedCategory);
    }
    if (searchQuery.trim()) {
      params.append("q", searchQuery.trim());
    }
    if (sortBy) {
      params.append("sort", sortBy);
    }
    const url = `/api/shop/products?${params.toString()}`;

    if (products.length === 0) {
      setIsLoading(true);
    }

    try {
      const json = await fetchJsonWithSmartCache<any>(url, {
        ttlMs: 10_000,
        forceRefresh: options?.forceRefresh,
        onRevalidate: (freshJson) => {
          if (request === catalogRequest.current) applyCatalogResponse(freshJson);
        },
      });
      if (request === catalogRequest.current) applyCatalogResponse(json);
    } catch (err) {
      if (request !== catalogRequest.current) return;
      console.error("Failed to load shop products:", err);
      setHasError(true);
    } finally {
      if (request === catalogRequest.current) {
        setIsLoading(false);
        refreshScrollTrigger();
      }
    }
  };

  fetchProductsRef.current = fetchProducts;

  useEffect(() => {
    trackPageView("SHOP", "Katalog Produk & Toko Online Paving Joss", "/shop");
    const unsubscribeLive = subscribeToCmsUpdates<Partial<ShopCmsConfig>>("shop", (data) => {
      setShopCms(mergeShopCms(data));
    });

    const unsubscribeCatalog = subscribeToCatalogUpdates(() => {
      invalidateSmartCache("/api/shop/products");
      fetchProductsRef.current?.({ forceRefresh: true });
    });

    const controller = new AbortController();
    apiFetch("/api/cms/shop", { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted || res.aborted) return;
        if (res.ok && res.data && typeof res.data === "object") {
          const merged = mergeShopCms(res.data);
          recordServerCmsSnapshot("shop", merged);
          setShopCms(merged);
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
      unsubscribeLive();
      unsubscribeCatalog();
    };
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [selectedCategory, sortBy]);

  // Debounced search (skips duplicate initial mount call)
  useEffect(() => {
    if (isInitialSearchMount.current) {
      isInitialSearchMount.current = false;
      return;
    }
    const handler = setTimeout(() => {
      fetchProducts();
      if (searchQuery.trim().length >= 2) {
        trackSearch(searchQuery.trim(), "SHOP");
      }
    }, 350);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  const handleViewDetail = useCallback((product: ShopProduct) => {
    setSelectedProduct(product);
    trackProductView(product);
  }, []);

  const handleOpenRfqModal = useCallback(
    (productForRfq?: ShopProduct | null) => {
      if (!customer) {
        showToast("Silakan masuk untuk mengirim inquiry.", "info");
        setPendingAuthAction({
          actionType: "OPEN_RFQ",
          product: productForRfq || undefined,
        });
        setIsAuthModalOpen(true);
        return;
      }

      setSelectedProductForContact(productForRfq || null);
      setIsContactModalOpen(true);
    },
    [customer, showToast],
  );

  const handleAddToCart = useCallback(
    (product: ShopProduct, qty: number) => {
      const isMto =
        product.availability_type === "MAKE_TO_ORDER" ||
        (product.availability_type === "AUTO" &&
          (product.promo_price > 0 ? product.promo_price : product.unit_price) <= 0);

      if (isMto) {
        handleOpenRfqModal(product);
        return;
      }

      if (
        (cartItems.find((line) => line.product.id === product.id)?.qty || 0) + qty >
        product.available_qty
      ) {
        showToast("Jumlah melebihi stok tersedia.", "error");
        return;
      }
      trackCartAdd(product, qty);
      addToCart(product, qty);
    },
    [addToCart, handleOpenRfqModal, cartItems, showToast],
  );

  const handleInstantBuy = useCallback(
    (product: ShopProduct, qty: number) => {
      if (
        (cartItems.find((line) => line.product.id === product.id)?.qty || 0) + qty >
        product.available_qty
      ) {
        showToast("Jumlah melebihi stok tersedia.", "error");
        return;
      }
      trackCartAdd(product, qty);
      addToCart(product, qty);
      setIsCartOpen(false);
      setIsCheckoutOpen(true);
    },
    [addToCart, cartItems, showToast],
  );

  const promoProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.availability_type !== "MAKE_TO_ORDER" &&
          Number(p.unit_price) > 0 &&
          ((Number(p.promo_price) > 0 && Number(p.promo_price) < Number(p.unit_price)) ||
            (p.badge && p.badge.trim() !== "") ||
            p.is_featured === 1),
      ),
    [products],
  );

  const handleAddPromoItem = useCallback(
    (promoProduct: ShopProduct) => handleAddToCart(promoProduct, 1),
    [handleAddToCart],
  );

  const handleAuthSuccess = (newCustomer: any) => {
    rotateVisitorSession();
    setCustomer(newCustomer);
    fetchCustomerOrders(newCustomer);

    // Hydrate any saved server cart snapshot items into the customer's cart
    if (
      Array.isArray(newCustomer?.cart_snapshot) &&
      newCustomer.cart_snapshot.length > 0 &&
      products.length > 0
    ) {
      hydrateFromSnapshot(newCustomer.cart_snapshot, products, newCustomer.id);
    }

    if (pendingAuthAction) {
      if (pendingAuthAction.actionType === "OPEN_RFQ") {
        setSelectedProductForContact(pendingAuthAction.product || null);
        setIsContactModalOpen(true);
      } else if (pendingAuthAction.actionType === "OPEN_ORDERS") {
        setTrackingOrderNumber("");
        setIsTrackingOpen(true);
      } else if (pendingAuthAction.actionType === "VIEW_DETAIL" && pendingAuthAction.product) {
        setSelectedProduct(pendingAuthAction.product);
        trackProductView(pendingAuthAction.product);
      } else if (
        (pendingAuthAction.isInstantBuy || pendingAuthAction.actionType === "INSTANT_BUY") &&
        pendingAuthAction.product
      ) {
        addToCart(pendingAuthAction.product, pendingAuthAction.qty || 1);
        setIsCheckoutOpen(true);
      } else if (pendingAuthAction.product) {
        addToCart(pendingAuthAction.product, pendingAuthAction.qty || 1);
      }
      setPendingAuthAction(null);
    }
  };

  const handleLogoutCustomer = async () => {
    try {
      await fetch("/api/shop/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
    } catch {}
    localStorage.removeItem("shop_customer_session_v1");
    window.dispatchEvent(new Event("shop_customer_auth_changed"));
    rotateVisitorSession();
    setCustomer(null);
    setCustomerOrders([]);
  };

  const handleProceedToCheckout = () => {
    setIsCartOpen(false);
    setIsCheckoutOpen(true);
  };

  const handleOrderPlaced = (orderData: any, recovered = false) => {
    if (orderData?.order_number) {
      rememberOrderNumber(orderData.order_number);
    }
    setIsCheckoutOpen(false);
    if (recovered) {
      setTrackingOrderNumber(orderData.order_number);
      setIsTrackingOpen(true);
      showToast("Pesanan sebelumnya ditemukan. Isi keranjang tetap tersimpan.", "success");
      fetchCustomerOrders(customer);
      return;
    }
    setLastPlacedOrder(orderData);
    clearCart();
    fetchCustomerOrders(customer);
  };

  const handleOpenTrackingWithOrder = (orderNumber: string) => {
    if (orderNumber) {
      rememberOrderNumber(orderNumber);
    }
    setTrackingOrderNumber(orderNumber);
    fetchCustomerOrders(customer);
    setIsTrackingOpen(true);
  };

  const handleOpenOrdersButton = () => {
    if (!customer) {
      setPendingAuthAction({ actionType: "OPEN_ORDERS" });
      setIsAuthModalOpen(true);
      return;
    }
    setTrackingOrderNumber("");
    fetchCustomerOrders(customer);
    setIsTrackingOpen(true);
  };

  const handleOrderLinked = (linkedOrder: any) => {
    if (!linkedOrder?.order_number) return;
    rememberOrderNumber(linkedOrder.order_number);
    setCustomerOrders((prev) => {
      const idx = prev.findIndex((o) => o.order_number === linkedOrder.order_number);
      if (idx > -1) {
        const updated = [...prev];
        updated[idx] = linkedOrder;
        return updated;
      }
      return [linkedOrder, ...prev];
    });
  };

  const handleBuyAgain = (order: any) => {
    const orderItems = Array.isArray(order?.items) ? order.items : [];
    if (orderItems.length === 0) return;

    for (const item of orderItems) {
      const matchedProduct = products.find(
        (p) =>
          p.id === item.item_id ||
          (p.item_code && p.item_code === item.item_code) ||
          p.name === item.item_name,
      );

      const qtyToBuy = Math.max(1, Number(item.qty) || 1);

      if (matchedProduct) {
        addToCart(matchedProduct, qtyToBuy);
      } else {
        const unitPrice =
          Number(item.unit_price) ||
          (item.total_price && item.qty ? Number(item.total_price) / Number(item.qty) : 0);
        const fallbackProduct: ShopProduct = {
          id: item.item_id || item.item_code || `ITEM-${Date.now()}`,
          item_code: item.item_code || "SKU",
          name: item.item_name || "Material Paving Joss",
          category: item.category || "Material Beton",
          uom: item.uom || "Unit",
          unit_price: unitPrice,
          promo_price: 0,
          weight_kg: Number(item.weight_kg) || 2.5,
          image_url: item.image_url || "",
          gallery_urls: [],
          badge: "",
          is_featured: 0,
          availability_type: "READY_STOCK",
          lead_time_days: 3,
          moq: Number(item.moq) || 1,
          technical_specs: "",
          description: "",
          available_qty: 999,
        };
        addToCart(fallbackProduct, qtyToBuy);
      }
    }

    setIsTrackingOpen(false);
    setIsCartOpen(true);
  };

  const handleSelectBundleForRfq = useCallback(
    (bundle: ShopBundleItem) => {
      const syntheticProduct: ShopProduct = {
        id: bundle.id,
        item_code: bundle.id,
        name: bundle.name,
        category: "Paket Bundling Proyek",
        uom: "paket",
        unit_price: bundle.bundle_price,
        promo_price: 0,
        weight_kg: 100,
        image_url: "",
        gallery_urls: [],
        badge: bundle.saving_badge,
        is_featured: 1,
        availability_type: "MAKE_TO_ORDER",
        lead_time_days: 7,
        moq: 1,
        technical_specs: bundle.items_summary,
        description: bundle.area_coverage,
        available_qty: 999,
      };
      setRfqPrefill({ qty: "1", notes: "" });
      handleOpenRfqModal(syntheticProduct);
    },
    [handleOpenRfqModal],
  );

  const promoBannerThemeClasses =
    shopCms.promo_theme === "dark"
      ? "from-stone-900 via-stone-800 to-stone-950 text-white"
      : shopCms.promo_theme === "emerald"
        ? "from-emerald-900 via-emerald-800 to-teal-950 text-white"
        : "from-[#b02524] via-[#961f1e] to-stone-900 text-white";

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(
        {
          reduce: "(prefers-reduced-motion: reduce)",
          motion: "(prefers-reduced-motion: no-preference)",
        },
        (context) => {
          if (context.conditions?.reduce) {
            gsap.set(".shop-hero-stagger", { clearProps: "all" });
            return;
          }
          gsap.from(".shop-hero-stagger", {
            autoAlpha: 0.76,
            y: 16,
            duration: 0.38,
            stagger: 0.045,
            ease: "power3.out",
            clearProps: "transform,opacity,visibility",
          });
        },
      );
      return () => mm.revert();
    },
    { scope: shopHeroRef },
  );

  useStaggerBatch(bundlesGridRef, {
    selector: "[data-gsap-card]",
    deps: [mobile, tab, bundlesOpen, shopCms.show_bundles, shopCms.bundles?.length],
  });

  useStaggerBatch(productsGridRef, {
    selector: "[data-gsap-card]",
    deps: [mobile, tab, isLoading, shown.length, selectedCategory, sortBy, mode, savedOnly],
  });

  useStaggerBatch(infoSectionsRef, {
    selector: "[data-gsap-card]",
    deps: [mobile, tab, shopCms.show_info_sections, shopCms.fleets?.length, shopCms.faqs?.length],
  });

  function navigateShop(next: ShopMobileTab) {
    if (next === tab) return;
    if (next === "HOME") {
      setSearchQuery("");
      setSelectedCategory("ALL");
      setSavedOnly(false);
      setSortBy("popular");
    }
    if (next === "ORDERS" && customer) void fetchCustomerOrders(customer);
    setTab(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const catalogVisible = !mobile || tab === "CATALOG";
  return (
    <div
      {...sceneProps}
      className={`min-h-screen bg-[#faf9f6] text-stone-900 flex flex-col font-sans antialiased ${mobile ? "shop-mobile-experience" : ""}`}
    >
      {/* Unified Light-Gray ASCII Marquee Top Bar + Annual Event Ornament Banner & Scene Theme */}
      {catalogVisible && (
        <PublicTopExperience
          hideAnnouncement={mobile}
          landing
          cmsOverride={publicCms}
          extraAnnouncementText={
            shopCms.announcement_enabled && shopCms.announcement_text
              ? shopCms.announcement_text
              : undefined
          }
        />
      )}

      {mobile && <ShopGuide navigate={navigateShop} />}
      <ShopHeader
        mobile={mobile}
        onWishlist={
          mobile && tab === "HOME"
            ? () => {
                setSavedOnly(true);
                wishlist.refresh();
                navigateShop("CATALOG");
              }
            : undefined
        }
        onHome={mobile && tab !== "HOME" ? () => navigateShop("HOME") : undefined}
        onMobileSearchActivate={() => navigateShop("CATALOG")}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartItemCount={totalItems}
        orderCount={customerOrders.length}
        onOpenCart={() => setIsCartOpen(true)}
        onOpenTracking={handleOpenOrdersButton}
        customer={customer}
        onOpenAuth={() => {
          setPendingAuthAction(null);
          setIsAuthModalOpen(true);
        }}
        onOpenProfile={() => setIsProfileModalOpen(true)}
        onLogoutCustomer={handleLogoutCustomer}
      />

      {mobile && tab === "HOME" && wishlist.error && (
        <button
          onClick={wishlist.refresh}
          className="fixed z-30 top-20 left-4 right-4 rounded-xl bg-white p-3 shadow"
        >
          Gagal menyinkronkan favorit. Coba lagi
        </button>
      )}
      {mobile && tab === "HOME" && (
        <QuickMenu catalog={() => navigateShop("CATALOG")} inquiry={() => handleOpenRfqModal(null)}>
          <MobileSocialShopFeed
            products={products}
            isLoading={isLoading}
            hasError={hasError}
            onRetry={() => fetchProducts({ forceRefresh: true })}
            isWishlisted={(id) => wishlist.ids.includes(id)}
            onToggleWishlist={(p) => void wishlist.toggle(p.id)}
            onSwipeAddWishlist={(p) => {
              if (!wishlist.ids.includes(p.id)) void wishlist.toggle(p.id);
            }}
            onSwipeAddCart={(p) => {
              const qty = Math.max(1, p.moq || 1);
              handleAddToCart(p, qty);
              return (
                (cartItems.find((line) => line.product.id === p.id)?.qty || 0) + qty <=
                p.available_qty
              );
            }}
            onViewDetail={handleViewDetail}
            onOpenCatalog={() => navigateShop("CATALOG")}
          />
        </QuickMenu>
      )}
      {mobile && (tab === "ORDERS" || tab === "PROFILE") && (
        <main className="p-4 pb-28 space-y-3">
          <h1
            className={
              tab === "PROFILE"
                ? !customer
                  ? "p-6 rounded-2xl border border-stone-200 bg-white text-xl font-bold text-stone-900 mb-4"
                  : "p-6 rounded-2xl bg-linear-to-br from-[#801d35] to-[#b02524] text-xl font-bold text-white mb-4"
                : "text-2xl font-black tracking-tight mt-4 mb-6"
            }
          >
            {tab === "ORDERS"
              ? "Pesanan saya"
              : customer?.customer_name || (
                  <span className="flex items-center gap-4">
                    <span className="rounded-full bg-stone-100 size-16 grid place-items-center">
                      <UserRound size={30} />
                    </span>
                    <span>
                      Tamu
                      <small className="block text-sm text-stone-600 font-normal">
                        Belanja sebagai tamu
                      </small>
                    </span>
                  </span>
                )}
          </h1>
          <div className="rounded-2xl bg-white border border-stone-200 divide-y divide-stone-100 overflow-hidden flex flex-col [&>button]:text-left [&>button]:p-4 [&>button]:font-bold [&>button]:text-sm">
            {tab === "ORDERS" ? (
              <>
                {isLoadingOrders && <p className="p-4">Memuat pesanan…</p>}
                {customerOrders.map((o) => (
                  <button
                    key={o.order_number}
                    onClick={() => handleOpenTrackingWithOrder(o.order_number)}
                  >
                    {o.order_number} · {formatIDR(o.total_amount)}
                    <span className="block text-xs text-stone-500 mt-1">{o.order_status}</span>
                  </button>
                ))}
                <button onClick={handleOpenOrdersButton}>
                  {customer ? "Lacak pesanan" : "Masuk untuk melihat pesanan"}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() =>
                    customer ? setIsProfileModalOpen(true) : setIsAuthModalOpen(true)
                  }
                >
                  {customer ? "Edit profil" : "Masuk / Daftar"}
                </button>
                <button
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedCategory("ALL");
                    setSavedOnly(true);
                    wishlist.refresh();
                    navigateShop("CATALOG");
                  }}
                >
                  Wishlist ({wishlist.ids.length})
                </button>
                <button onClick={() => navigateShop("ORDERS")}>Pesanan saya</button>
                {customer && (
                  <button className="text-[#b02524]" onClick={handleLogoutCustomer}>
                    Keluar
                  </button>
                )}
              </>
            )}
          </div>
        </main>
      )}
      <section hidden={mobile} ref={shopHeroRef} className="brand-banner shop-banner">
        <div className="brand-banner-inner">
          <div>
            <h1 className="shop-hero-stagger">{shopCms.header_title}</h1>
            <p className="shop-hero-stagger brand-description">{shopCms.header_subtitle}</p>
            <div className="shop-hero-stagger shop-trust">
              {shopCms.trust_badge_1 && (
                <span>
                  <ShieldCheck size={17} />
                  {shopCms.trust_badge_1}
                </span>
              )}
              {shopCms.trust_badge_2 && (
                <span>
                  <Truck size={17} />
                  {shopCms.trust_badge_2}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Main Catalog Viewport */}
      {catalogVisible && (
        <main className="max-w-[1280px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 flex-1 w-full pb-28 md:pb-12">
          {/* Campaign Promo Banner (CMS Controlled & Harmonized with Scene Palette) */}
          {!mobile && shopCms.promo_banner_enabled && (
            <div
              className={`mb-6 sm:mb-8 rounded-2xl bg-gradient-to-r ${promoBannerThemeClasses} p-5 sm:p-7 shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-5`}
              style={
                shopCms.promo_theme === "crimson" || sceneThemeActive
                  ? {
                      background: `linear-gradient(115deg, ${activePrimaryColor} 0%, ${activeSecondaryColor} 68%, #1c1917 100%)`,
                    }
                  : undefined
              }
            >
              {shopCms.promo_mobile_image_url &&
                /^(https:\/\/|\/(?!\/))/i.test(shopCms.promo_mobile_image_url) && (
                  <img
                    src={shopCms.promo_mobile_image_url}
                    alt=""
                    className="w-full md:w-1/3 max-h-52 object-contain rounded-xl"
                  />
                )}
              <div className="space-y-1.5 max-w-2xl">
                {shopCms.promo_badge && (
                  <span className="text-[10px] font-extrabold uppercase tracking-widest text-white/85 block">
                    {shopCms.promo_badge}
                  </span>
                )}
                <h2 className="text-lg sm:text-2xl font-black tracking-tight leading-snug">
                  {shopCms.promo_title}
                </h2>
                <p className="text-xs sm:text-sm text-white/85 leading-relaxed">
                  {shopCms.promo_subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenRfqModal(null)}
                className="px-5 py-3 rounded-full bg-black/30 hover:bg-black/45 border border-white/50 text-white text-xs font-extrabold inline-flex items-center gap-2 shrink-0 shadow-sm transition-all cursor-pointer active:scale-95"
              >
                <FileText className="w-4 h-4" />
                <span>{shopCms.promo_cta_text}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Curated Project Bundles Section (CMS Controlled) */}
          {(!mobile || (!searchQuery.trim() && !savedOnly)) &&
            shopCms.show_bundles &&
            Array.isArray(shopCms.bundles) &&
            shopCms.bundles.length > 0 && (
              <section className="mb-3 md:mb-10">
                {mobile && (
                  <button
                    type="button"
                    className="flex items-center gap-2 justify-between text-left text-sm font-bold min-h-11 w-full rounded-xl border border-stone-200 bg-white px-3"
                    aria-controls="shop-bundles"
                    aria-expanded={bundlesOpen}
                    onClick={() => setBundlesOpen(!bundlesOpen)}
                  >
                    Paket bundling ({shopCms.bundles.length})
                    <ChevronDown
                      aria-hidden
                      className={`motion-safe:transition-transform ${bundlesOpen ? "rotate-180" : ""}`}
                      size={16}
                    />
                  </button>
                )}
                <div id="shop-bundles" hidden={mobile && !bundlesOpen} className="pt-3 md:pt-0">
                  <div className="hidden md:flex md:flex-row md:items-end justify-between gap-2 mb-4">
                    <div>
                      <h2 className="text-base sm:text-xl font-black text-stone-900 tracking-tight flex items-center gap-2">
                        <Package className="w-5 h-5 text-[#b02524]" />
                        <span>{shopCms.bundles_section_title}</span>
                      </h2>
                      <p className="text-xs text-stone-500 mt-0.5">
                        {shopCms.bundles_section_subtitle}
                      </p>
                    </div>
                  </div>

                  <div
                    ref={bundlesGridRef}
                    className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
                  >
                    {shopCms.bundles.map((bundle, idx) => (
                      <div
                        key={bundle.id || idx}
                        data-gsap-card
                        className="flex min-w-0 flex-col gap-4 rounded-[20px] border border-stone-200 bg-white p-5 wrap-anywhere"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-stone-600">
                          <span>{bundle.area_coverage}</span>
                          {bundle.saving_badge && (
                            <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-[#b02524]">
                              {bundle.saving_badge}
                            </span>
                          )}
                        </div>
                        <div>
                          <h3 className="text-xl font-extrabold tracking-tight leading-tight text-stone-900">
                            {bundle.name}
                          </h3>
                          <p className="mt-1.5 text-sm leading-relaxed text-stone-600">
                            {bundle.target_use}
                          </p>
                        </div>
                        {bundle.items_summary && (
                          <div className="border-t border-stone-100 pt-4">
                            <p className="text-sm font-bold text-stone-800">Isi paket</p>
                            <p className="mt-1 text-sm leading-relaxed text-stone-600">
                              {bundle.items_summary}
                            </p>
                          </div>
                        )}
                        <div className="mt-auto border-t border-stone-100 pt-4">
                          <p className="text-sm text-stone-500">Estimasi per paket</p>
                          <p className="mt-1 text-xl font-extrabold tabular-nums text-[#b02524]">
                            {bundle.bundle_price > 0
                              ? formatIDR(bundle.bundle_price)
                              : "Hubungi tim penjualan"}
                          </p>
                          <button
                            type="button"
                            onClick={() => handleSelectBundleForRfq(bundle)}
                            className="mt-4 inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-[#b02524] px-3 py-2 text-sm font-bold text-white transition-colors hover:bg-[#961f1e]"
                          >
                            Ajukan penawaran <ArrowRight size={17} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          {/* Controls Bar: Categories & Sorting */}
          <div className="shop-catalog-filters flex flex-col md:flex-row items-start md:items-center justify-between gap-3.5 sm:gap-4 pb-4 sm:pb-6 border-b border-stone-200/80 mb-6 sm:mb-8">
            {mobile && (
              <div className="flex items-center justify-between w-full">
                <h2 className="text-xl font-extrabold tracking-tight">Katalog</h2>
                <button
                  className="size-11 grid place-items-center"
                  aria-label={mode === "list" ? "Tampilan grid" : "Tampilan daftar"}
                  onClick={() => setMode(mode === "list" ? "grid" : "list")}
                >
                  {mode === "list" ? <LayoutGrid size={20} /> : <ListIcon size={20} />}
                </button>
              </div>
            )}
            {mobile ? (
              <CategoryRail
                categories={categories}
                selected={selectedCategory}
                choose={(name) => {
                  setSelectedCategory(name);
                  trackFilter("Kategori Produk", name, "SHOP");
                }}
              />
            ) : (
              <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto w-full md:w-auto pb-1.5 md:pb-0 scrollbar-none touch-pan-x">
                <button
                  onClick={() => {
                    setSelectedCategory("ALL");
                    trackFilter("Kategori Produk", "Semua Produk", "SHOP");
                  }}
                  aria-pressed={selectedCategory === "ALL"}
                  className="shop-filter"
                >
                  {mobile ? "Semua" : "Semua Produk"}
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => {
                      setSelectedCategory(cat);
                      trackFilter("Kategori Produk", cat, "SHOP");
                    }}
                    aria-pressed={selectedCategory === cat}
                    className="shop-filter"
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
            {/* Sort Selector & Product Count */}
            <div className="flex flex-wrap items-center justify-between md:justify-end gap-3 w-full md:w-auto md:max-w-[70%] shrink-0">
              <span className="hidden md:inline text-xs font-medium text-stone-500">
                Menampilkan{" "}
                <KpiCounter value={shown.length} className="font-bold font-mono text-stone-900" />{" "}
                Produk
              </span>

              {mobile && (
                <button
                  className="size-11 grid place-items-center"
                  aria-pressed={mode === "feed"}
                  aria-label="Lihat produk layar penuh"
                  onClick={() => setMode(mode === "feed" ? "grid" : "feed")}
                >
                  <Maximize size={17} />
                </button>
              )}
              <div className="relative flex items-center ml-auto">
                {mobile && <ListFilter size={20} className="absolute left-1 pointer-events-none" />}
                <Filter className="hidden md:block w-3.5 h-3.5 text-stone-400 absolute left-3 pointer-events-none" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Urutkan produk"
                  className={
                    mobile
                      ? "bg-transparent appearance-none pl-8 text-sm min-h-11"
                      : "shop-filter appearance-none px-8 max-w-full ml-auto"
                  }
                >
                  <option value="popular">Unggulan</option>
                  <option value="price_asc">Termurah</option>
                  <option value="price_desc">Termahal</option>
                  <option value="name_asc">Nama: A ke Z</option>
                </select>
                <ChevronDown className="hidden md:block w-3.5 h-3.5 text-stone-400 absolute right-3 pointer-events-none" />
              </div>

              <button
                type="button"
                onClick={() => handleOpenRfqModal(null)}
                title={customer ? "Kirim Inquiry ke Sales ERP" : "Masuk untuk Kirim Inquiry"}
                className="group shop-filter hidden md:inline-flex items-center gap-2"
              >
                <span className="w-6 h-6 rounded-full bg-black/5 flex items-center justify-center transition-colors shrink-0">
                  <FileText className="w-3.5 h-3.5" />
                </span>
                <span className="tracking-tight">Kirim Inquiry</span>
                <ArrowRight className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" />
              </button>
            </div>
          </div>

          <div className="mb-4 flex items-center flex-wrap gap-2">
            {mobile && (
              <>
                <span className="text-sm font-bold">{shown.length} produk</span>
                <button
                  className="text-sm font-semibold text-[#b02524] ml-auto px-1 min-h-11"
                  onClick={() => handleOpenRfqModal(null)}
                >
                  Kirim Inquiry
                </button>
              </>
            )}
            {(
              [
                ["grid", "Grid", LayoutGrid],
                ["list", "Daftar", ListIcon],
                ["feed", "Feed", GalleryVertical],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                hidden={mobile}
                key={value}
                title={label}
                aria-label={label}
                aria-pressed={mode === value}
                className="shop-filter"
                onClick={() => setMode(mode === "feed" && value === "feed" ? "grid" : value)}
              >
                <Icon size={18} />
              </button>
            ))}
            <button
              aria-pressed={savedOnly}
              className={
                mobile && !savedOnly
                  ? "hidden"
                  : "shop-filter inline-flex gap-2 items-center ml-auto"
              }
              onClick={() => {
                setSavedOnly(!savedOnly);
                if (!savedOnly) wishlist.refresh();
              }}
            >
              <Heart size={16} /> Favorit ({wishlist.ids.length})
            </button>
            {wishlist.error && (
              <button className="text-red-700 text-xs" onClick={wishlist.refresh}>
                Gagal menyinkronkan favorit. Coba lagi
              </button>
            )}
          </div>
          {/* Product Cards Grid or Simple Elegant Empty State */}
          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <div
                  key={n}
                  className="bg-white rounded-2xl border border-stone-200/80 p-4 animate-pulse flex flex-col gap-3"
                >
                  <div className="w-full aspect-4/3 bg-stone-100 rounded-xl" />
                  <div className="h-4 bg-stone-100 rounded w-3/4" />
                  <div className="h-3 bg-stone-100 rounded w-1/2" />
                  <div className="h-8 bg-stone-100 rounded-xl mt-auto" />
                </div>
              ))}
            </div>
          ) : hasError ? (
            <div className="max-w-md mx-auto py-12 px-6 bg-white rounded-3xl border border-stone-200/80 shadow-xs text-center my-6">
              <h3 className="text-lg font-bold text-stone-900 mb-2">Gagal Memuat Katalog Produk</h3>
              <p className="text-xs text-stone-500 mb-6">
                Terjadi kendala saat menyinkronkan data katalog dari server pabrik.
              </p>
              <button
                type="button"
                onClick={() => fetchProducts({ forceRefresh: true })}
                className="px-5 py-2.5 bg-[#b02524] hover:bg-[#8e1d1c] text-white rounded-lg text-xs font-bold transition-all shadow-xs inline-flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Coba Muat Ulang</span>
              </button>
            </div>
          ) : savedOnly && !shown.length ? (
            <p className="py-12 text-center">
              Tidak ada favorit yang sesuai.{" "}
              <button className="font-bold text-red-700" onClick={() => setSavedOnly(false)}>
                Lihat katalog
              </button>
            </p>
          ) : products.length === 0 ? (
            /* Simple, Elegant, Non-Overinformative Showcase */
            <div className="max-w-xl mx-auto py-12 px-6 sm:px-8 bg-white rounded-xl border border-stone-200/80 shadow-xs text-center my-6">
              <div className="w-14 h-14 rounded-xl bg-red-50 text-[#b02524] flex items-center justify-center mx-auto mb-4">
                <Sparkles className="w-6 h-6" />
              </div>

              <h2 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight">
                Katalog Sedang Dipersiapkan
              </h2>

              <p className="text-xs sm:text-sm text-stone-500 mt-2.5 max-w-md mx-auto leading-relaxed">
                Kirim spesifikasi proyek untuk mendapatkan penawaran langsung dari tim kami.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mt-6">
                <a
                  href="https://wa.me/6281111113993?text=Halo%20Paving%20Joss,%20saya%20ingin%20konsultasi%20spesifikasi%20dan%20permintaan%20penawaran%20harga%20custom."
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:w-auto px-6 py-3 bg-[#b02524] hover:bg-[#8e1d1c] text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-all shadow-sm active:scale-95 inline-flex items-center justify-center gap-2"
                >
                  <span>Konsultasi WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() => handleOpenRfqModal(null)}
                  className="group w-full sm:w-auto px-5 py-3 bg-gradient-to-r from-red-50 via-white to-amber-50/70 hover:from-[#b02524] hover:to-[#961f1e] text-[#b02524] hover:text-white border border-[#b02524]/25 hover:border-[#b02524] rounded-xl font-bold text-xs uppercase tracking-wider transition-all inline-flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
                >
                  <FileText className="w-4 h-4" />
                  <span>Kirim Inquiry</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </button>
              </div>

              <div className="mt-8 pt-6 border-t border-stone-100 hidden md:flex flex-wrap items-center justify-center gap-3 text-[11px] font-medium text-stone-400">
                <span>✓ Standar Mutu SNI &amp; Teruji</span>
                <span>•</span>
                <span>✓ Custom Dimensi &amp; CAD</span>
                <span>•</span>
                <span>✓ Pengiriman Langsung ke Site</span>
              </div>
            </div>
          ) : (
            <div
              ref={productsGridRef}
              key={mode}
              data-lenis-prevent={mode === "feed" ? true : undefined}
              className={
                mode === "grid"
                  ? "grid grid-cols-2 min-[348px]:grid-cols-3 gap-2.5 md:gap-5"
                  : mode === "list"
                    ? "grid gap-3"
                    : "mx-auto max-w-lg h-[75svh] min-h-80 snap-y snap-mandatory overflow-y-auto"
              }
            >
              {shown.map((product) => (
                <div
                  key={product.id}
                  data-gsap-card={mode === "feed" ? undefined : true}
                  className={mode === "feed" ? "snap-start snap-always h-full pb-3" : "h-full"}
                >
                  <ProductCard
                    mode={mode}
                    saved={wishlist.ids.includes(product.id)}
                    pending={wishlist.pending}
                    toggle={() => wishlist.toggle(product.id)}
                    product={product}
                    onAddToCart={handleAddToCart}
                    onViewDetail={handleViewDetail}
                  />
                </div>
              ))}
            </div>
          )}

          {/* Delivery Fleet Guide, Quality Guarantees & FAQ Section (CMS Controlled) */}
          {!mobile && shopCms.show_info_sections && (
            <section
              ref={infoSectionsRef}
              className="mt-12 sm:mt-16 pt-10 border-t border-stone-200/80 space-y-10"
            >
              {/* Fleet Guide */}
              {Array.isArray(shopCms.fleets) && shopCms.fleets.length > 0 && (
                <div>
                  <GsapReveal y={18} className="mb-5">
                    <h2 className="text-lg sm:text-xl font-black text-stone-900 tracking-tight flex items-center gap-2">
                      <Truck className="w-5 h-5 text-[#b02524]" />
                      <span>{shopCms.fleet_section_title}</span>
                    </h2>
                    <p className="text-xs sm:text-sm text-stone-500 mt-1">
                      {shopCms.fleet_section_subtitle}
                    </p>
                  </GsapReveal>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {shopCms.fleets.map((fl, i) => (
                      <div
                        key={fl.id || i}
                        data-gsap-card
                        className="bg-white rounded-2xl border border-stone-200/90 p-4 shadow-2xs space-y-2"
                      >
                        <h3 className="text-sm font-black text-stone-900">{fl.name}</h3>
                        <div className="text-xs font-extrabold text-[#b02524]">
                          Kapasitas: {fl.capacity}
                        </div>
                        <div className="text-xs font-semibold text-stone-700">
                          Syarat Akses: {fl.road_access}
                        </div>
                        <p className="text-xs text-stone-500 leading-relaxed pt-1 border-t border-stone-100">
                          {fl.notes}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quality Guarantees */}
              {Array.isArray(shopCms.quality_guarantees) &&
                shopCms.quality_guarantees.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {shopCms.quality_guarantees.map((q, i) => (
                      <div
                        key={q.id || i}
                        data-gsap-card
                        className="bg-stone-900 text-white rounded-2xl p-5 space-y-2"
                      >
                        <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs">
                          <ShieldCheck className="w-4 h-4 shrink-0" />
                          <span>Jaminan Resmi Pabrik</span>
                        </div>
                        <h3 className="text-sm font-black text-white">{q.title}</h3>
                        <p className="text-xs text-stone-300 leading-relaxed">{q.description}</p>
                      </div>
                    ))}
                  </div>
                )}

              {/* FAQs */}
              {Array.isArray(shopCms.faqs) && shopCms.faqs.length > 0 && (
                <div>
                  <h2 className="text-lg sm:text-xl font-black text-stone-900 tracking-tight flex items-center gap-2 mb-4">
                    <HelpCircle className="w-5 h-5 text-[#b02524]" />
                    <span>Informasi &amp; Tanya Jawab Pembelian (FAQ)</span>
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {shopCms.faqs.map((faq, i) => (
                      <div
                        key={faq.id || i}
                        data-gsap-card
                        className="bg-white rounded-2xl border border-stone-200/90 p-5 space-y-1.5 shadow-2xs"
                      >
                        <h3 className="text-sm font-black text-stone-900">{faq.question}</h3>
                        <p className="text-xs text-stone-600 leading-relaxed">{faq.answer}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </main>
      )}
      {mobile ? (
        <ShopMobileBottomNav
          activeTab={tab}
          onSelectTab={navigateShop}
          orderCount={customerOrders.length}
          wishlistCount={wishlist.ids.length}
          isAuthenticated={!!customer}
        />
      ) : (
        <div className="mt-16">
          <PublicFooter />
        </div>
      )}

      {/* Contact Sales & Direct B2B Project RFQ Window (Connected to Sales Quotations ERP) */}
      <StorefrontRfqModal
        isOpen={isContactModalOpen}
        onClose={() => {
          setIsContactModalOpen(false);
          setSelectedProductForContact(null);
          setRfqPrefill(null);
        }}
        selectedProduct={selectedProductForContact}
        initialPrefill={rfqPrefill}
        customer={customer}
      />

      {/* Cart Window */}
      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        items={cartItems}
        subtotal={subtotal}
        totalWeightKg={totalWeightKg}
        onUpdateQty={updateQty}
        onRemoveItem={removeFromCart}
        onClearCart={clearCart}
        onProceedCheckout={handleProceedToCheckout}
        promoProducts={promoProducts}
        onAddPromoItem={handleAddPromoItem}
      />

      {/* Product Detail Modal */}
      <ProductDetailModal
        product={selectedProduct}
        onClose={() => setSelectedProduct(null)}
        onAddToCart={handleAddToCart}
        onInstantBuy={handleInstantBuy}
        onOpenContactSales={(p) => {
          setSelectedProduct(null);
          handleOpenRfqModal(p);
        }}
      >
        {selectedProduct && (
          <>
            <button
              className="md:hidden flex items-center justify-center w-full rounded-xl py-3 gap-2 border border-stone-200 text-sm font-bold text-[#b02524]"
              disabled={wishlist.pending}
              aria-pressed={wishlist.ids.includes(selectedProduct.id)}
              onClick={() => wishlist.toggle(selectedProduct.id)}
            >
              <Heart
                size={17}
                fill={wishlist.ids.includes(selectedProduct.id) ? "currentColor" : "none"}
              />
              {wishlist.ids.includes(selectedProduct.id)
                ? "Hapus dari wishlist"
                : "Simpan ke wishlist"}
            </button>
            <ProductReviews
              key={selectedProduct.id + "-" + customer?.id}
              id={selectedProduct.id}
              signedIn={!!customer}
              login={() => {
                setSelectedProduct(null);
                setIsAuthModalOpen(true);
              }}
              refresh={() => void fetchProductsRef.current?.({ forceRefresh: true })}
            />
          </>
        )}
      </ProductDetailModal>

      {/* Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        items={cartItems}
        subtotal={subtotal}
        totalWeightKg={totalWeightKg}
        onOrderPlaced={handleOrderPlaced}
        customer={customer}
      />

      {/* Customer Auth / Progressive Gating Modal */}
      <CustomerAuthModal
        isOpen={isAuthModalOpen}
        onClose={() => {
          setIsAuthModalOpen(false);
          setPendingAuthAction(null);
        }}
        pendingProduct={pendingAuthAction}
        onSuccess={handleAuthSuccess}
      />

      {/* Customer Profile Modal (Complete/Update WhatsApp & Company post-OAuth) */}
      <CustomerProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        customer={customer}
        onUpdated={(updatedCustomer) => {
          setCustomer(updatedCustomer);
          showToast("Profil pelanggan berhasil diperbarui.", "success");
        }}
      />

      {/* Order Confirmation Screen */}
      <OrderSuccessModal
        orderData={lastPlacedOrder}
        onClose={() => {
          setLastPlacedOrder(null);
        }}
        onTrackOrder={handleOpenTrackingWithOrder}
      />

      {/* Customer Orders Hub Modal ("Pesanan Saya") */}
      <OrderTrackingModal
        isOpen={isTrackingOpen}
        onClose={() => setIsTrackingOpen(false)}
        initialOrderNumber={trackingOrderNumber}
        customer={customer}
        orders={customerOrders}
        isLoadingOrders={isLoadingOrders}
        onRefreshOrders={() => fetchCustomerOrders(customer)}
        onBuyAgain={handleBuyAgain}
        onOrderLinked={handleOrderLinked}
      />
    </div>
  );
}
