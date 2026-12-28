import React from "react";
import { Home, LayoutGrid, PackageCheck, User } from "lucide-react";

export type ShopMobileTab = "HOME" | "CATALOG" | "ORDERS" | "PROFILE";

interface ShopMobileBottomNavProps {
  activeTab: ShopMobileTab;
  onSelectTab: (tab: ShopMobileTab) => void;
  orderCount?: number;
  wishlistCount?: number;
  isAuthenticated?: boolean;
}

export function ShopMobileBottomNav({
  activeTab,
  onSelectTab,
  orderCount = 0,
  wishlistCount = 0,
}: ShopMobileBottomNavProps) {
  const tabs: Array<{
    id: ShopMobileTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "HOME", label: "Beranda", icon: Home },
    { id: "CATALOG", label: "Katalog", icon: LayoutGrid },
    {
      id: "ORDERS",
      label: "Pesanan",
      icon: PackageCheck,
      badge: orderCount > 0 ? orderCount : undefined,
    },
    {
      id: "PROFILE",
      label: "Akun",
      icon: User,
      badge: wishlistCount > 0 ? wishlistCount : undefined,
    },
  ];

  return (
    <nav
      aria-label="Navigasi Toko Pabrik Mobile"
      className="md:hidden fixed inset-x-0 bottom-[max(24px,calc(env(safe-area-inset-bottom)+12px))] z-40 flex justify-center px-4 pointer-events-none"
    >
      <div className="pointer-events-auto inline-flex w-[90vw] max-w-[460px] shrink-0 items-center justify-between p-1.5 rounded-full bg-white/95 backdrop-blur-xl border border-stone-200/95 shadow-[0_14px_34px_-10px_rgba(28,25,23,0.24),0_4px_12px_-4px_rgba(28,25,23,0.1)]">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const IconComp = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? "page" : undefined}
              aria-label={tab.label}
              title={tab.label}
              data-testid={`shop-mobile-dock-${tab.id.toLowerCase()}`}
              className={`relative h-14 min-w-0 rounded-full flex items-center justify-center transition-all duration-300 ease-in-out motion-reduce:transition-none cursor-pointer touch-manipulation active:scale-95 ${
                isActive
                  ? "w-[47%] max-w-[146px] bg-[#b02524] text-white shadow-[0_6px_16px_-4px_rgba(176,37,36,0.45)]"
                  : "w-[17%] max-w-14 text-stone-600 hover:text-stone-950 hover:bg-stone-100"
              }`}
            >
              <IconComp className="size-6 shrink-0" />
              <span
                aria-hidden
                className={`overflow-hidden whitespace-nowrap text-sm font-bold transition-all duration-300 motion-reduce:transition-none ${isActive ? "max-w-20 ml-1.5 opacity-100" : "max-w-0 opacity-0"}`}
              >
                {tab.label}
              </span>
              {tab.badge !== undefined && (
                <span
                  className={`absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9.5px] font-mono font-black flex items-center justify-center leading-none ${
                    isActive
                      ? "bg-white text-[#b02524] shadow-2xs"
                      : "bg-[#b02524] text-white ring-2 ring-white"
                  }`}
                >
                  {tab.badge > 99 ? "99+" : tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
