import React, { useRef, useState } from "react";
import {
  ArrowRight,
  Eye,
  FileText,
  Heart,
  Layers,
  Package,
  RefreshCw,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import { ShopProduct } from "@/types/shop";
import { formatIDR } from "@/utils/format";

interface MobileSocialShopFeedProps {
  products: ShopProduct[];
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
  isWishlisted: (productId: string) => boolean;
  onToggleWishlist: (product: ShopProduct) => void;
  onSwipeAddWishlist: (product: ShopProduct) => void;
  onSwipeAddCart: (product: ShopProduct) => boolean;
  onViewDetail: (product: ShopProduct) => void;
  onOpenCatalog: () => void;
}

interface SlideCardProps {
  product: ShopProduct;
  wishlisted: boolean;
  onToggleWishlist: (product: ShopProduct) => void;
  onSwipeAddWishlist: (product: ShopProduct) => void;
  onSwipeAddCart: (product: ShopProduct) => boolean;
  onViewDetail: (product: ShopProduct) => void;
}

const SWIPE_THRESHOLD = 75;

function SocialProductSlide({
  product,
  wishlisted,
  onToggleWishlist,
  onSwipeAddWishlist,
  onSwipeAddCart,
  onViewDetail,
}: SlideCardProps) {
  const [failedImage, setFailedImage] = useState<string>();
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [feedbackPill, setFeedbackPill] = useState<{
    type: "CART" | "WISHLIST";
    label: string;
  } | null>(null);

  const gestureRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    lockedAxis: "NONE" | "H" | "V";
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    lockedAxis: "NONE",
  });

  const hasDiscount = product.promo_price > 0 && product.promo_price < product.unit_price;
  const displayPrice = hasDiscount ? product.promo_price : product.unit_price;
  const isB2B =
    product.availability_type === "MAKE_TO_ORDER" ||
    (product.availability_type === "AUTO" && displayPrice <= 0);
  const discountPct = hasDiscount
    ? Math.round(((product.unit_price - product.promo_price) / product.unit_price) * 100)
    : 0;
  const hasValidCover =
    Boolean(product.image_url && product.image_url.trim() !== "") &&
    failedImage !== product.image_url;

  const feedbackTimer = useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(feedbackTimer.current), []);
  const showActionFeedback = (type: "CART" | "WISHLIST", label: string) => {
    setFeedbackPill({ type, label });
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => {
      setFeedbackPill((prev) => (prev?.label === label ? null : prev));
    }, 1500);
  };

  const saveRequested = useRef(false);
  React.useEffect(() => {
    if (!wishlisted || !saveRequested.current) return;
    saveRequested.current = false;
    const frame = requestAnimationFrame(() =>
      showActionFeedback("WISHLIST", "Disimpan ke Wishlist"),
    );
    return () => cancelAnimationFrame(frame);
  }, [wishlisted]);

  const resetGesture = () => {
    gestureRef.current = {
      active: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      lockedAxis: "NONE",
    };
    setIsDragging(false);
    setDragX(0);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    gestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedAxis: "NONE",
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;

    if (g.lockedAxis === "NONE") {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        g.lockedAxis = "H";
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsDragging(true);
      } else if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        g.lockedAxis = "V";
        return;
      } else {
        return;
      }
    }

    if (g.lockedAxis === "H") {
      const clamped = Math.max(-150, Math.min(150, dx));
      setDragX(clamped);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;

    if (g.lockedAxis === "H") {
      if (e.clientX - g.startX >= SWIPE_THRESHOLD) {
        if (onSwipeAddCart(product))
          showActionFeedback("CART", isB2B ? "Ajukan RFQ Proyek" : "Ditambahkan ke Keranjang");
      } else if (e.clientX - g.startX <= -SWIPE_THRESHOLD) {
        saveRequested.current = !wishlisted;
        onSwipeAddWishlist(product);
      }
    }

    resetGesture();
  };

  const swipeRightRatio = Math.max(0, Math.min(1, dragX / SWIPE_THRESHOLD));
  const swipeLeftRatio = Math.max(0, Math.min(1, -dragX / SWIPE_THRESHOLD));

  return (
    <div
      className="relative h-full w-full max-w-full snap-start shrink-0 overflow-hidden bg-[#f6f5f2] select-none"
      style={{ touchAction: "pan-y" }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={resetGesture}
      onLostPointerCapture={resetGesture}
    >
      {/* Underlying High-Contrast Light Action Tint Behind Swiped Card */}
      <div
        className="absolute inset-0 pointer-events-none transition-colors duration-150"
        style={{
          backgroundColor:
            dragX > 20
              ? `rgba(176, 37, 36, ${0.08 + swipeRightRatio * 0.16})`
              : dragX < -20
                ? `rgba(225, 29, 72, ${0.08 + swipeLeftRatio * 0.16})`
                : "transparent",
        }}
      />

      {/* Interactive Card Canvas */}
      <div
        className="relative h-full w-full  overflow-hidden"
        style={{
          transform: `translate3d(${dragX}px, 0, 0) rotate(${(dragX * 0.02).toFixed(2)}deg)`,
          transition:
            isDragging || window.matchMedia("(prefers-reduced-motion: reduce)").matches
              ? "none"
              : "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        {/* Background Visual Area (Crisp Bright Light Surface + Full Product Display) */}
        {hasValidCover ? (
          <>
            <img
              loading="lazy"
              decoding="async"
              src={product.image_url}
              alt={product.name}
              draggable={false}
              referrerPolicy="no-referrer"
              onError={() => setFailedImage(product.image_url)}
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
            {/* Top & Bottom Soft Light Feathering so Floating Badges & Text Remain Razor Sharp */}
            <div
              className="absolute inset-x-0 top-0 h-24 pointer-events-none"
              style={{
                background:
                  "linear-gradient(180deg, rgba(250,249,246,0.72) 0%, rgba(250,249,246,0.18) 60%, rgba(250,249,246,0) 100%)",
              }}
            />
            <div
              className="absolute inset-x-0 bottom-0 h-[56%] pointer-events-none"
              style={{
                background:
                  "linear-gradient(0deg, #faf9f6 0%, rgba(250,249,246,0.92) 38%, rgba(250,249,246,0) 100%)",
              }}
            />
          </>
        ) : (
          <div className="absolute inset-0 grid place-items-center pb-[20dvh] bg-linear-to-br from-[#e2dbd0] to-[#a79a8b]">
            <img
              loading="lazy"
              draggable={false}
              className="object-contain max-h-[55dvh]"
              alt="Ilustrasi Paving Joss, foto produk belum tersedia"
              src={
                /paving/i.test(product.name)
                  ? /hexa/i.test(product.name)
                    ? "/images/paving-hex.webp"
                    : "/images/paving-single-640.webp"
                  : "/logo.png"
              }
              style={{ width: /paving/i.test(product.name) ? "100%" : "92px" }}
            />
          </div>
        )}

        {/* Swipe Visual Stamp: RIGHT -> Add to Cart */}
        {dragX > 24 && (
          <div
            className="absolute top-20 left-4 z-30 px-4 py-2 rounded-2xl border-2 border-white bg-[#b02524] text-white shadow-xl flex items-center gap-2 pointer-events-none"
            style={{ opacity: Math.min(1, swipeRightRatio * 1.15) }}
          >
            {isB2B ? <FileText className="w-4 h-4" /> : <ShoppingBag className="w-4 h-4" />}
            <span className="text-xs font-black uppercase tracking-wider">
              {isB2B ? "Ajukan RFQ" : "Masuk Keranjang"}
            </span>
          </div>
        )}

        {/* Swipe Visual Stamp: LEFT -> Wishlist */}
        {dragX < -24 && (
          <div
            className="absolute top-20 right-4 z-30 px-4 py-2 rounded-2xl border-2 border-white bg-rose-600 text-white shadow-xl flex items-center gap-2 pointer-events-none"
            style={{ opacity: Math.min(1, swipeLeftRatio * 1.15) }}
          >
            <Heart className="w-4 h-4 fill-white" />
            <span className="text-xs font-black uppercase tracking-wider">Simpan Wishlist</span>
          </div>
        )}

        {/* Floating Confirmation Toast inside Card */}
        {feedbackPill && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-white border border-stone-200 text-stone-950 text-xs font-extrabold shadow-xl flex items-center gap-2 whitespace-nowrap animate-in fade-in zoom-in-95 duration-150 pointer-events-none">
            {feedbackPill.type === "WISHLIST" ? (
              <Heart className="w-3.5 h-3.5 text-rose-600 fill-rose-600" />
            ) : (
              <ShoppingBag className="w-3.5 h-3.5 text-emerald-700" />
            )}
            <span>{feedbackPill.label}</span>
          </div>
        )}

        {/* Compact Bottom-Left Card: Focal-Point Title + Harga + Compact 3-Button Row */}
        <div className="absolute left-3 bottom-[max(6rem,calc(env(safe-area-inset-bottom)+5rem))] z-20 w-[calc(100%-24px)] max-w-[272px] min-w-0 pointer-events-auto">
          <div className="bg-white/95 backdrop-blur-md border border-stone-200/95 rounded-2xl px-3.5 py-4  shadow-[0_14px_32px_-12px_rgba(28,25,23,0.18)] flex flex-col justify-between gap-3.5">
            {/* 1. Focal-Point Nama Item & 2. Harga (Base + Promo) */}
            <div
              onClick={() => onViewDetail(product)}
              className="cursor-pointer space-y-1.5 min-w-0"
            >
              <h2 className="text-[19px] font-black text-stone-950 leading-[1.16] tracking-tight line-clamp-2">
                {product.name}
              </h2>

              <div className="flex items-baseline gap-1.5 flex-wrap">
                {isB2B ? (
                  <span className="text-xs font-extrabold text-[#b02524] tracking-tight">
                    Harga Khusus Proyek (RFQ)
                  </span>
                ) : (
                  <>
                    <div className="flex items-baseline gap-1">
                      <span className="text-sm font-black font-mono tabular-nums text-[#b02524] tracking-tight">
                        {formatIDR(displayPrice)}
                      </span>
                      <span className="text-[10.5px] font-bold text-stone-600">/{product.uom}</span>
                    </div>
                    {hasDiscount && (
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-mono tabular-nums text-stone-400 line-through">
                          {formatIDR(product.unit_price)}
                        </span>
                        <span className="px-1 py-0.5 rounded bg-red-50 border border-red-200/80 text-[#b02524] text-[9.5px] font-mono font-extrabold leading-none">
                          -{discountPct}%
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Compact 3-Button Row: [♥ Icon] + [Show] + [Buy / RFQ stretched] */}
            <div className="flex items-center gap-1.5 pt-2.5 border-t border-stone-100 w-full min-w-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  saveRequested.current = !wishlisted;
                  onToggleWishlist(product);
                }}
                aria-label={
                  wishlisted
                    ? `Hapus ${product.name} dari wishlist`
                    : `Simpan ${product.name} ke wishlist`
                }
                title={wishlisted ? "Disukai" : "Wishlist"}
                className={`w-11 h-11 shrink-0 rounded-lg border flex items-center justify-center transition-all active:scale-95 cursor-pointer touch-manipulation ${
                  wishlisted
                    ? "bg-rose-600 border-rose-600 text-white shadow-2xs"
                    : "bg-stone-50 hover:bg-stone-100 border-stone-200 text-rose-600"
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${wishlisted ? "fill-white" : ""}`} />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewDetail(product);
                }}
                aria-label={`Detail ${product.name}`}
                className="h-11 px-2.5 shrink-0 rounded-lg bg-stone-50 hover:bg-stone-100 border border-stone-200 text-stone-900 text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer touch-manipulation"
              >
                <Eye className="w-3.5 h-3.5 shrink-0 text-stone-700" />
                <span>Detail</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onSwipeAddCart(product))
                    showActionFeedback(
                      "CART",
                      isB2B ? "Ajukan RFQ Proyek" : "Ditambahkan ke Keranjang",
                    );
                }}
                aria-label={isB2B ? `Ajukan RFQ ${product.name}` : `Beli ${product.name}`}
                className="flex-1 min-w-0 h-11 px-3 rounded-lg bg-[#b02524] hover:bg-[#961f1e] border border-[#b02524] text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5 shadow-2xs transition-all active:scale-95 cursor-pointer touch-manipulation"
              >
                {isB2B ? (
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{isB2B ? "RFQ" : "Beli"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MobileSocialShopFeed({
  products,
  isLoading,
  hasError,
  onRetry,
  isWishlisted,
  onToggleWishlist,
  onSwipeAddWishlist,
  onSwipeAddCart,
  onViewDetail,
  onOpenCatalog,
}: MobileSocialShopFeedProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const scrollToSlide = (targetIndex: number) => {
    if (!containerRef.current) return;
    const h = containerRef.current.clientHeight;
    containerRef.current.scrollTo({
      top: targetIndex * h,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };

  if (isLoading && products.length === 0) {
    return (
      <div className="h-[calc(100dvh-60px)] min-h-[320px] w-full max-w-full overflow-hidden bg-[#faf9f6] flex flex-col items-center justify-center p-6 pb-24 text-center text-stone-900">
        <div className="w-14 h-14 rounded-2xl bg-white border border-stone-200 shadow-xs animate-pulse flex items-center justify-center mb-3">
          <Sparkles className="w-6 h-6 text-[#b02524]" />
        </div>
        <p className="text-sm font-black text-stone-900">Memuat Feed Toko Pabrik...</p>
        <p className="text-xs text-stone-500 mt-1">
          Menyiapkan katalog material &amp; stok terkini
        </p>
      </div>
    );
  }

  if (hasError && products.length === 0) {
    return (
      <div className="h-[calc(100dvh-60px)] min-h-[320px] w-full max-w-full overflow-hidden bg-[#faf9f6] flex flex-col items-center justify-center p-6 pb-24 text-center text-stone-900 space-y-4">
        <p className="text-sm font-black text-stone-900">Gagal Memuat Feed Produk</p>
        <button
          type="button"
          onClick={onRetry}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b02524] text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Muat Ulang</span>
        </button>
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="h-[calc(100dvh-60px)] min-h-[320px] w-full max-w-full overflow-hidden bg-[#faf9f6] flex flex-col items-center justify-center p-6 pb-24 text-center text-stone-900 space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-white border border-stone-200 flex items-center justify-center text-stone-500 shadow-2xs">
          <Package className="w-7 h-7" />
        </div>
        <div>
          <p className="text-sm font-black text-stone-900">Belum Ada Produk di Feed</p>
          <p className="text-xs text-stone-600 mt-1 max-w-xs">
            Buka tab Katalog untuk melihat semua item &amp; pengajuan RFQ custom.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenCatalog}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b02524] text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
        >
          <Layers className="w-4 h-4" />
          <span>Buka Katalog</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-lenis-prevent
      ref={containerRef}
      className="h-[calc(100dvh-60px)] min-h-[320px] w-full max-w-full overflow-y-auto overflow-x-hidden snap-y snap-mandatory overscroll-y-contain scrollbar-none bg-[#f6f5f2] relative"
    >
      {products.map((product) => (
        <SocialProductSlide
          key={product.id}
          product={product}
          wishlisted={isWishlisted(product.id)}
          onToggleWishlist={onToggleWishlist}
          onSwipeAddWishlist={onSwipeAddWishlist}
          onSwipeAddCart={onSwipeAddCart}
          onViewDetail={onViewDetail}
        />
      ))}

      {/* Final End-of-Feed Slide linking directly to Full ERP Catalog Grid */}
      <div className="h-full w-full max-w-full snap-start shrink-0 bg-[#faf9f6] text-stone-900 flex flex-col items-center justify-center p-6 pb-24 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-red-50 border border-red-200 text-[#b02524] flex items-center justify-center shadow-2xs">
          <Layers className="w-7 h-7" />
        </div>
        <div className="space-y-1.5 max-w-xs">
          <h3 className="text-lg font-black text-stone-950 tracking-tight">
            Anda Sudah Melihat Semua Produk
          </h3>
          <p className="text-xs text-stone-600 leading-relaxed">
            Bandingkan seluruh spesifikasi teknis, dimensi, paket bundling proyek, dan filter
            kategori lengkap di Katalog ERP.
          </p>
        </div>
        <div className="flex flex-col gap-2.5 w-full max-w-xs">
          <button
            type="button"
            onClick={onOpenCatalog}
            className="min-h-[46px] w-full rounded-xl bg-[#b02524] hover:bg-[#961f1e] text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-xs"
          >
            <span>Lihat Grid Katalog Lengkap</span>
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollToSlide(0)}
            className="min-h-[44px] w-full rounded-xl bg-white hover:bg-stone-50 border border-stone-200 text-stone-900 font-bold text-xs cursor-pointer shadow-2xs"
          >
            Kembali ke Produk Pertama
          </button>
        </div>
      </div>
    </div>
  );
}
