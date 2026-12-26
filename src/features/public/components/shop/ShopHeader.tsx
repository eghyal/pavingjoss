import { Link, useNavigate } from "react-router-dom";
import { ShoppingBag, Search, Package, ArrowLeft, X, LogOut } from "lucide-react";


interface ShopHeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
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
  cartItemCount,
  orderCount = 0,
  onOpenCart,
  onOpenTracking,
  customer,
  onOpenAuth,
  onOpenProfile,
  onLogoutCustomer,
}: ShopHeaderProps) {

  const navigate = useNavigate();

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  };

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

          <Link to="/shop" className="public-focus-ring flex items-center gap-2.5 group shrink-0 rounded-lg py-1">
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
                    <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-xs font-bold text-stone-700">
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
