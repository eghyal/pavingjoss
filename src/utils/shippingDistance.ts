/** Estimasi jarak kirim dari pabrik (68486). Dipakai bersama oleh server (penentu) dan web (tampilan). */
export const SHIPPING_RATE_PER_KM = 10_000;

export const calculateDistanceByPostalCode = (code: string): number => {
  const cleanCode = code.trim().replace(/[^0-9]/g, "");
  if (!cleanCode || cleanCode.length < 5) return 10; // Default distance

  // Origin is CV Batu Emas Group factory location at 68486
  if (cleanCode === "68486") return 0;

  // Known exact match lookup for high precision Banyuwangi Gambiran region
  const lookup: Record<string, number> = {
    "68486": 0,   // Gambiran (Factory Location)
    "68485": 5,   // Cluring
    "68461": 10,  // Genteng
    "68465": 15,  // Sempu
    "68482": 25,  // Tegaldlimo
    "68481": 22,  // Muncar
    "68484": 18,  // Purwoharjo
    "68483": 35,  // Pesanggaran
    "68431": 28,  // Rogojampi
    "68453": 30,  // Glenmore
    "68454": 40,  // Kalibaru
    "68411": 50,  // Banyuwangi City
  };

  if (lookup[cleanCode] !== undefined) {
    return lookup[cleanCode];
  }

  const numericCode = parseInt(cleanCode, 10);
  if (isNaN(numericCode)) return 10;

  const prefix1 = cleanCode[0];
  const prefix2 = cleanCode.slice(0, 2);
  const prefix3 = cleanCode.slice(0, 3);

  // 1. Banyuwangi Region (684xx)
  if (prefix3 === "684") {
    const diff = Math.abs(numericCode - 68486);
    return Math.max(5, Math.min(65, Math.round(diff * 0.75)));
  }

  // 2. Neighboring East Java regions (Jember, Bondowoso, Situbondo, Lumajang, Probolinggo)
  if (prefix2 === "68") {
    const diff = Math.abs(numericCode - 68486);
    return Math.max(70, Math.min(180, 70 + (diff % 110)));
  }

  // 3. Rest of East Java (6xxxx)
  if (prefix1 === "6") {
    const diff = Math.abs(numericCode - 68486);
    return Math.max(180, Math.min(450, 180 + (diff % 270)));
  }

  // 4. Bali, NTB, NTT (8xxxx)
  if (prefix1 === "8") {
    if (prefix2 === "82" || prefix2 === "80" || prefix2 === "81") {
      // Bali (Gilimanuk to Denpasar etc)
      return Math.max(60, Math.min(220, 60 + (numericCode % 160)));
    }
    if (prefix2 === "83" || prefix2 === "84") {
      // NTB (Lombok, Sumbawa)
      return Math.max(220, Math.min(450, 220 + (numericCode % 230)));
    }
    // NTT
    return Math.max(500, Math.min(1200, 500 + (numericCode % 700)));
  }

  // 5. Central Java & DIY Yogyakarta (5xxxx)
  if (prefix1 === "5") {
    return Math.max(450, Math.min(700, 450 + (Math.abs(numericCode - 50000) % 250)));
  }

  // 6. West Java & Banten (4xxxx)
  if (prefix1 === "4") {
    return Math.max(700, Math.min(1000, 700 + (Math.abs(numericCode - 40000) % 300)));
  }

  // 7. DKI Jakarta (1xxxx)
  if (prefix1 === "1") {
    return Math.max(950, Math.min(1100, 950 + (Math.abs(numericCode - 10000) % 150)));
  }

  // 8. Kalimantan (7xxxx)
  if (prefix1 === "7") {
    return Math.max(800, Math.min(1800, 800 + (numericCode % 1000)));
  }

  // 9. Sumatra (2xxxx or 3xxxx)
  if (prefix1 === "2" || prefix1 === "3") {
    return Math.max(1100, Math.min(2500, 1100 + (numericCode % 1400)));
  }

  // 10. Sulawesi, Maluku, Papua (9xxxx)
  if (prefix1 === "9") {
    const subNum = parseInt(prefix2, 10);
    if (subNum >= 90 && subNum <= 95) {
      // Sulawesi general fallback
      return Math.max(1000, Math.min(2000, 1000 + (numericCode % 1000)));
    }
    // Maluku & Papua general fallback
    return Math.max(2000, Math.min(3500, 2000 + (numericCode % 1500)));
  }

  return 350; // General Global Indonesia fallback
};
