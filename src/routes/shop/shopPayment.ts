export const shopOperationPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const paymentInstructions = {
  bank_transfer: {
    bank_name: "BCA (Bank Central Asia)",
    account_number: "8920-1111-3993",
    account_holder: "CV. Batu Emas Group (Paving Joss)",
  },
  qris: {
    merchant_name: "PAVING JOSS - CV BATU EMAS",
    nmid: "ID1020039201928",
  },
  pickup_location:
    "Pabrik Utama Paving Joss: Dusun Petahunan, Gambiran, Kab. Banyuwangi, Jawa Timur 68486",
  whatsapp_support: "+6281111113993",
};
