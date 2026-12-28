import { ShopMark } from "./MobileShopExperience";
import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShoppingBag, Heart, Search, Package, ArrowLeft, X, LogOut } from "lucide-react";
import { cn } from "@/utils/format";

interface ShopHeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  mobile?: boolean;
  onWishlist?: () => void;
  onHome?: () => void;
  onMobileSearchActivate?: () => void;
  cartItemCount: number;
  orderCount?: number;
  onOpenCart: () => void;
  onOpenTracking: () => void;
  customer?: any | null;
  onOpenAuth?: () => void;
  onOpenProfile?: () => void;
  onLogoutCustomer?: () => void;
}

export function ShopHeader({
  searchQuery,
  onSearchChange,
  mobile,
  onHome,
  onWishlist,
  onMobileSearchActivate,
  cartItemCount,
  orderCount = 0,
  onOpenCart,
  onOpenTracking,
  customer,
  onOpenAuth,
  onOpenProfile,
  onLogoutCustomer,
}: ShopHeaderProps) {
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const navigate = useNavigate();

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  };

  if (mobile)
    return (
      <header className="shop-mobile-header sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-stone-200 transition-colors">
        {/* Compact Mobile Single-Row Header: [← Kembali] [Cari...] [🛍️ Cart] */}
        <div className="md:hidden w-full max-w-full min-w-0 overflow-hidden px-3 h-[60px] flex items-center gap-2">
          {onWishlist ? (
            <>
              <button
                aria-label="Kembali"
                onClick={handleBack}
                className="flex items-center gap-2 font-extrabold text-[clamp(12px,4vw,16px)] mr-auto whitespace-nowrap"
              >
                <ShopMark />
                Paving Joss
              </button>
              <button
                aria-label="Cari produk"
                className="size-11 grid place-items-center"
                onClick={() => {
                  onMobileSearchActivate?.();
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLInputElement>(".shop-mobile-header input")?.focus(),
                  );
                }}
              >
                <Search size={22} />
              </button>
              <button
                aria-label="Wishlist"
                className="size-11 grid place-items-center"
                onClick={onWishlist}
              >
                <Heart size={22} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onHome ?? handleBack}
                className="public-focus-ring flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] px-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 active:scale-[0.98] text-stone-800 font-bold text-xs border border-stone-200 transition-all touch-manipulation cursor-pointer shrink-0"
                title="Kembali"
                aria-label="Kembali"
              >
                <ArrowLeft className="w-4 h-4 text-stone-700" />
                <span className="hidden xs:inline">Kembali</span>
              </button>

              <div
                className={cn(
                  "flex-1 min-w-0 relative flex items-center bg-stone-50 rounded-xl border transition-all duration-200 min-h-[44px]",
                  isSearchFocused
                    ? "bg-white border-stone-900 ring-2 ring-stone-900/5"
                    : "border-stone-200",
                )}
              >
                <Search className="w-4 h-4 text-stone-400 ml-3 shrink-0" />
                <input
                  type="search"
                  aria-label="Cari produk"
                  maxLength={160}
                  value={searchQuery}
                  onChange={(e) => {
                    onSearchChange(e.target.value);
                    onMobileSearchActivate?.();
                  }}
                  onFocus={() => {
                    setIsSearchFocused(true);
                    onMobileSearchActivate?.();
                  }}
                  onBlur={() => setIsSearchFocused(false)}
                  placeholder="Cari paving, kanstin, U-ditch..."
                  className="no-base-style border-0 w-full bg-transparent py-2 px-2.5 text-xs font-medium text-stone-900 placeholder:text-stone-400 focus:outline-hidden"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange("")}
                    className="min-w-[36px] min-h-[36px] mr-1 flex items-center justify-center text-stone-400 hover:text-stone-700 rounded-lg cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
          <button
            type="button"
            onClick={onOpenCart}
            className={cn(
              "public-focus-ring relative grid place-items-center size-11 rounded-xl shrink-0",
              onWishlist ? "text-stone-900" : "bg-[#b02524] text-white",
            )}
            aria-label="Lihat Keranjang"
            title="Keranjang Belanja"
          >
            <ShoppingBag size={21} />
            {cartItemCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-white text-[#b02524] text-[10px] font-black font-mono tabular-nums px-1.5 py-0.5 rounded-full min-w-[18px] text-center leading-none">
                {cartItemCount > 99 ? "99+" : cartItemCount}
              </span>
            )}
          </button>
        </div>
      </header>
    );

  const search = (
    <div className="shop-search">
      <Search size={17} aria-hidden="true" />
      <input
        className="no-base-style bg-transparent border-0"
        aria-label="Cari produk"
        placeholder="Cari paving, kanstin, saluran air…"
        enterKeyHint="search"
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
      />
      {searchQuery && (
        <button type="button" aria-label="Hapus pencarian" onClick={() => onSearchChange("")}>
          <X size={16} />
        </button>
      )}
    </div>
  );

  return (
    <header className="shop-brand-header sticky top-0 z-40 transition-colors">
      {/* Main Navbar Row */}
      <div className="max-w-[1400px] mx-auto px-3 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
        {/* Brand & Prominent Back Button (Always visible on mobile & desktop) */}
        <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
          <button
            type="button"
            onClick={handleBack}
            className="shop-back public-focus-ring"
            title="Kembali"
            aria-label="Kembali"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Kembali</span>
          </button>

          <Link
            to="/shop"
            className="public-focus-ring flex items-center gap-2.5 group shrink-0 rounded-lg py-1"
          >
            <img
              src="/logo.png"
              alt="Logo Paving Joss"
              className="h-8 sm:h-9 w-auto object-contain transition-transform group-hover:scale-105"
            />
            <span className="hidden min-[800px]:inline font-sans text-base sm:text-lg font-extrabold tracking-[-0.025em] text-stone-900 whitespace-nowrap">
              Toko Pabrik
            </span>
          </Link>
        </div>

        <div className="hidden lg:flex min-w-0 flex-1 max-w-xl">{search}</div>

        {/* Actions in exact order: 1. Sign In / Customer Profile -> 2. Pesanan -> 3. Keranjang */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* 1. Customer Authentication Chip / Sign In Button */}
          {customer ? (
            <div className="shop-profile flex items-center gap-1 p-1 shrink-0">
              <button
                type="button"
                onClick={onOpenProfile}
                data-testid="shop-customer-profile-btn"
                title={
                  customer.phone
                    ? "Lihat & Lengkapi Profil Pelanggan"
                    : "Lengkapi Nomor WhatsApp & Perusahaan di Profil"
                }
                aria-label="Profil Pelanggan"
                className="public-focus-ring flex items-center gap-1.5 px-1 py-0.5 rounded-md hover:bg-white/10 transition-colors cursor-pointer min-h-[34px]"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-md overflow-hidden bg-stone-200 shrink-0 border border-white">
                  {customer.avatar_url ? (
                    <img src={customer.avatar_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex h-full w-full items-center justify-center text-xs font-bold text-stone-700"
                    >
                      {(customer.customer_name || "C").trim().slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="hidden lg:block text-left px-1 min-w-0 max-w-[130px]">
                  <div className="text-[11px] font-bold text-white truncate">
                    {customer.customer_name}
                  </div>
                  <div className="text-[10px] text-white/80 truncate">
                    {customer.company || (!customer.phone ? "Lengkapi WA" : "Profil Pelanggan")}
                  </div>
                </div>
              </button>
              {onLogoutCustomer && (
                <button
                  type="button"
                  onClick={onLogoutCustomer}
                  title="Sign Out"
                  aria-label="Sign Out"
                  className="public-focus-ring p-1.5 text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer shrink-0 min-w-[32px] min-h-[32px] flex items-center justify-center"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="public-focus-ring shop-action"
                title="Masuk"
                aria-label="Masuk"
              >
                <span className="font-bold">Masuk</span>
              </button>
            )
          )}

          {/* 2. Orders Button */}
          <button
            type="button"
            onClick={onOpenTracking}
            className="public-focus-ring shop-action"
            title={customer ? "Lihat Pesanan Saya" : "Masuk untuk Melihat Pesanan"}
            aria-label="Pesanan Saya"
          >
            <Package className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Pesanan</span>
            {customer && orderCount > 0 && (
              <span className="bg-white/20 text-white text-[10px] sm:text-[11px] font-bold font-mono tabular-nums px-1.5 py-0.5 shop-count rounded-full min-w-[20px] text-center leading-none">
                {orderCount > 99 ? "99+" : orderCount}
              </span>
            )}
          </button>

          {/* 3. Cart Button */}
          <button
            type="button"
            onClick={onOpenCart}
            className="public-focus-ring shop-action shop-cart"
            aria-label="Lihat Keranjang"
            title="Keranjang Belanja"
          >
            <ShoppingBag className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Keranjang</span>
            {cartItemCount > 0 && (
              <span className="bg-white/20 text-white text-[10px] sm:text-[11px] font-bold font-mono tabular-nums px-1.5 py-0.5 shop-count rounded-full min-w-[20px] text-center leading-none">
                {cartItemCount > 99 ? "99+" : cartItemCount}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="lg:hidden px-3 pb-3">{search}</div>
    </header>
  );
}
