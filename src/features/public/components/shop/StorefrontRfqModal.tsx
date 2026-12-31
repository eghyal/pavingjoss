import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Mail,
  Package,
  Phone,
  Send,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Modal } from "@/shared/ui/Modal";
import { Textarea } from "@/shared/ui/Textarea";
import { useToast } from "@/shared/contexts/ToastContext";
import { inquiryOnly } from "@/utils/shopPurchase";
import { ShopProduct } from "@/types/shop";
import { formatIDR } from "@/utils/format";
import { apiFetch } from "@/utils/api";

interface StorefrontRfqModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProduct: ShopProduct | null;
  initialPrefill?: { qty?: string; notes?: string } | null;
  customer: {
    customer_name?: string;
    company?: string;
    phone?: string;
    email?: string;
  } | null;
}

export const StorefrontRfqModal: React.FC<StorefrontRfqModalProps> = ({
  isOpen,
  onClose,
  selectedProduct,
  initialPrefill,
  customer,
}) => {
  const bundle = selectedProduct?.category === "Paket Bundling Proyek" ? selectedProduct : null;
  const { showToast } = useToast();
  const [contactImgError, setContactImgError] = useState(false);
  const attempt = React.useRef<{body:string;key:string} | null>(null);
  const [rfqSubmitting, setRfqSubmitting] = useState(false);
  const [rfqResult, setRfqResult] = useState<{
    quotation_number: string;
    item_name: string;
    qty: number | string;
    uom: string;
  } | null>(null);
  const [rfqForm, setRfqForm] = useState({
    customer_name: "",
    company: "",
    phone: "",
    email: "",
    project_location: "",
    item_name: "",
    uom: "M2",
    qty: "",
    notes: "",
  });

  useEffect(() => {
    setContactImgError(false);
  }, [selectedProduct]);

  useEffect(() => {
    if (!isOpen) return;
    setRfqResult(null);
    setRfqForm({
      customer_name: customer?.customer_name || "",
      company: customer?.company || "",
      phone: customer?.phone || "",
      email: customer?.email || "",
      item_name: "",
      uom: "M2",
      project_location: "",
      qty: initialPrefill?.qty || "",
      notes: initialPrefill?.notes ?? "",
    });
  }, [isOpen, customer, initialPrefill]);

  const handleClose = () => {
    setRfqResult(null);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      maxWidth="2xl"
      title="Kirim Inquiry"
    >
      <div className="space-y-5 text-stone-800">
        {selectedProduct && !bundle && (
          <div className="flex items-center gap-3 p-3 bg-stone-50 border border-stone-200/80 rounded-2xl">
            {selectedProduct.image_url && !contactImgError ? (
              <img
                src={selectedProduct.image_url}
                alt={selectedProduct.name}
                width={48}
                height={48}
                loading="lazy"
                decoding="async"
                onError={() => setContactImgError(true)}
                className="w-12 h-12 rounded-xl object-cover border border-stone-200 shrink-0"
              />
            ) : (
              <div
                className={`w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 ${
                  selectedProduct.category === "Paket Bundling Proyek" ||
                  selectedProduct.item_code?.startsWith("BND-")
                    ? "bg-red-50 border-red-200/80 text-[#b02524]"
                    : "bg-stone-100 border-stone-200 text-stone-500"
                }`}
              >
                <Package className="w-5 h-5" strokeWidth={1.75} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-mono text-stone-400 font-bold">
                {selectedProduct.item_code}
              </div>
              <div className="text-xs font-bold text-stone-900 truncate">
                {selectedProduct.name}
              </div>
              <div className="text-[11px] text-amber-800 font-semibold mt-0.5">
                Satuan pemesanan ({selectedProduct.uom})
              </div>
            </div>
          </div>
        )}

        {rfqResult ? (
          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-center space-y-3">
            <div className="w-11 h-11 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-white px-2.5 py-0.5 rounded-full border border-emerald-200">
                Tersinkronisasi ke Sales ERP
              </span>
              <h4 className="text-base font-black text-stone-900 mt-1.5">
                Draf Quotation Resmi Terbit:{" "}
                <span className="font-mono text-[#b02524]">
                  {rfqResult.quotation_number}
                </span>
              </h4>
              <p className="text-xs text-stone-600 mt-1">
                Permintaan penawaran untuk{" "}
                <strong>
                  {rfqResult.item_name} ({rfqResult.qty} {rfqResult.uom})
                </strong>{" "}
                telah masuk ke daftar Quotations Sales ERP kami.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <a
                href={`https://wa.me/6281111113993?text=${encodeURIComponent(
                  `Halo Sales Paving Joss, saya sudah mengajukan RFQ di Toko Pabrik dengan Nomor Quotation: ${rfqResult.quotation_number} (${rfqResult.item_name} - ${rfqResult.qty} ${rfqResult.uom}).`,
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Konfirmasi via WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={() => setRfqResult(null)}
                className="px-4 py-2 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-bold cursor-pointer"
              >
                Buat RFQ Lain
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (rfqSubmitting) return;
              if (selectedProduct && !bundle && !inquiryOnly(selectedProduct)) {
                showToast("Gunakan keranjang untuk produk katalog.", "error");
                return;
              }
              if (!rfqForm.project_location.trim() || (!selectedProduct && (!rfqForm.item_name.trim() || !rfqForm.uom.trim()))) {
                showToast("Lengkapi material, satuan, dan lokasi proyek.", "error");
                return;
              }
              const cName = rfqForm.customer_name.trim();
              const cPhone = rfqForm.phone.trim();
              const cEmail = rfqForm.email.trim();
              if (!cName || (!cPhone && !cEmail)) {
                showToast(
                  "Mohon isi Nama serta Nomor WhatsApp atau Email Anda.",
                  "error",
                );
                return;
              }
              if (!Number.isSafeInteger(Number(rfqForm.qty)) || Number(rfqForm.qty) < 1) {
                showToast("Gunakan jumlah bulat positif.", "error");
                return;
              }
              setRfqSubmitting(true);
              try {
                const body = JSON.stringify({
                    customer_name: cName,
                    company: rfqForm.company.trim() || customer?.company || cName,
                    phone: cPhone,
                    email: cEmail,
                    project_location:
                      rfqForm.project_location.trim(),
                    package_id: bundle?.id,
                    item_id: bundle ? null : selectedProduct?.id || null,
                    item_name: selectedProduct?.name || rfqForm.item_name.trim(),
                    item_code: selectedProduct?.item_code || null,
                    uom: selectedProduct?.uom || rfqForm.uom.trim(),
                    unit_price: selectedProduct?.unit_price || 0,
                    qty: Number(rfqForm.qty),
                    notes: rfqForm.notes,
                    source_module: "SHOP_STOREFRONT",
                  });
                if(attempt.current?.body !== body) attempt.current = {body,key:crypto.randomUUID()};
                const key = attempt.current.key;
                const res = await apiFetch("/api/public/rfq", {
                  method:"POST", body, idempotencyKey:key, headers:{"Idempotency-Key":key},
                });
                if (res.ok && res.data) {
                  attempt.current = null;
                  setRfqResult(res.data.data || res.data);
                  showToast(
                    "Permintaan Penawaran (RFQ) tercatat di Sales ERP!",
                    "success",
                  );
                } else {
                  showToast(
                    res.error || "Gagal mengirim permintaan penawaran",
                    "error",
                  );
                }
              } catch {
                showToast("Kesalahan jaringan saat mengirim RFQ", "error");
              } finally {
                setRfqSubmitting(false);
              }
            }}
            className="space-y-5 [&_label]:normal-case [&_label]:tracking-normal [&_label]:text-sm [&_label]:text-stone-700 [&_input]:min-h-12 [&_input]:rounded-xl [&_input]:bg-stone-50 [&_input]:text-base [&_textarea]:rounded-xl [&_textarea]:bg-stone-50 [&_textarea]:text-base"
          >
            <fieldset className="min-w-0 space-y-4 rounded-2xl border border-stone-200 p-4">
              <legend className="px-2 text-lg font-bold"><span className="mr-2 text-[#b02524]">01</span>{bundle ? "Paket pilihan" : "Kebutuhan material"}</legend>
              {bundle && (
                <div className="space-y-2 text-sm leading-relaxed text-stone-600 wrap-anywhere">
                  <h3 className="text-xl font-bold leading-tight text-stone-900">{bundle.name}</h3>
                  <p>{bundle.description}</p>
                  <p>{bundle.technical_specs}</p>
                  {bundle.unit_price > 0 && <p className="font-bold text-[#b02524]">{formatIDR(bundle.unit_price)} / paket</p>}
                </div>
              )}
              {!selectedProduct && <p className="text-sm text-stone-600">Untuk produk custom, permintaan khusus, atau material di luar katalog.</p>}
              {!selectedProduct && <Input label="Nama material" required placeholder="Contoh: Paving dengan logo proyek"
                value={rfqForm.item_name} onChange={e=>setRfqForm({...rfqForm,item_name:e.target.value})}/>}
              <div className="grid grid-cols-2 gap-3">
                <Input type="number" label={bundle ? "Jumlah paket" : "Jumlah"} min={1} step={1} required placeholder={bundle ? "1" : "Contoh: 200"}
                  value={rfqForm.qty} onChange={e=>setRfqForm({...rfqForm,qty:e.target.value})}/>
                <Input label="Satuan" required readOnly={!!selectedProduct?.uom} placeholder="m², buah"
                  value={selectedProduct?.uom || rfqForm.uom} onChange={e=>setRfqForm({...rfqForm,uom:e.target.value})}/>
              </div>
            </fieldset>
            <fieldset className="min-w-0 space-y-4 rounded-2xl border border-stone-200 p-4">
              <legend className="px-2 text-lg font-bold"><span className="mr-2 text-[#b02524]">02</span>Detail proyek</legend>
              <Input label="Lokasi proyek" required placeholder="Kecamatan dan kota tujuan"
                value={rfqForm.project_location} onChange={e=>setRfqForm({...rfqForm,project_location:e.target.value})}/>
              <Textarea label="Spesifikasi dan jadwal (opsional)" rows={3}
                placeholder="Contoh: Mutu K-300, tebal 8 cm, kirim minggu pertama Mei"
                value={rfqForm.notes} onChange={e=>setRfqForm({...rfqForm,notes:e.target.value})}/>
            </fieldset>
            <fieldset className="min-w-0 rounded-2xl border border-stone-200 p-4">
              <legend className="px-2 text-lg font-bold"><span className="mr-2 text-[#b02524]">03</span>Kontak pemohon</legend>
              <p className="mb-4 text-sm text-stone-600">Isi WhatsApp atau email agar tim kami dapat menghubungi Anda.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="Nama lengkap" required autoComplete="name" placeholder="Nama penanggung jawab"
                  value={rfqForm.customer_name} onChange={e=>setRfqForm({...rfqForm,customer_name:e.target.value})}/>
                <Input label="Perusahaan (opsional)" autoComplete="organization" placeholder="Nama perusahaan"
                  value={rfqForm.company} onChange={e=>setRfqForm({...rfqForm,company:e.target.value})}/>
                <Input label="WhatsApp" type="tel" autoComplete="tel" required={!rfqForm.email.trim()} placeholder="08…"
                  value={rfqForm.phone} onChange={e=>setRfqForm({...rfqForm,phone:e.target.value})}/>
                <Input label="Email" type="email" autoComplete="email" required={!rfqForm.phone.trim()} placeholder="nama@contoh.id"
                  value={rfqForm.email} onChange={e=>setRfqForm({...rfqForm,email:e.target.value})}/>
              </div>
            </fieldset>
            <Button type="submit" variant="primary" isLoading={rfqSubmitting}
              leftIcon={<Send className="size-4" />} className="w-full min-h-12 rounded-xl bg-[#b02524] hover:bg-[#961f1e] border-[#b02524]">
              {rfqSubmitting ? "Mengirim…" : "Kirim permintaan"}
            </Button>
          </form>
        )}

        <div className="space-y-2.5 pt-2 border-t border-stone-100">
          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
            Atau Hubungi Langsung Tim Komersial
          </span>
          <div className="p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-emerald-300 transition-colors flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center justify-center shrink-0">
                <Phone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                  Telepon / WhatsApp
                </span>
                <div className="text-sm font-bold text-stone-900 font-mono tracking-tight truncate">
                  0811-1111-3993
                </div>
              </div>
            </div>

            <a
              href={`https://wa.me/6281111113993?text=${encodeURIComponent(
                `Halo Sales Paving Joss, saya ingin meminta penawaran harga untuk produk: ${
                  selectedProduct?.name || "Material Made to Order"
                } (${selectedProduct?.item_code || "-"})`,
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 transition-colors shadow-2xs inline-flex items-center gap-1.5"
            >
              <span>WhatsApp</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-300 transition-colors flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 border border-blue-100 flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                  Email Resmi
                </span>
                <div className="text-sm font-bold text-stone-900 font-mono tracking-tight truncate">
                  pavingjoss@gmail.com
                </div>
              </div>
            </div>

            <a
              href={`mailto:pavingjoss@gmail.com?subject=${encodeURIComponent(
                `Permintaan Penawaran Harga - ${selectedProduct?.name || "Material Made to Order"}`,
              )}&body=${encodeURIComponent(
                `Halo Tim Sales Paving Joss,\n\nSaya ingin mengajukan permintaan penawaran harga untuk produk:\nNama Produk: ${
                  selectedProduct?.name || "-"
                }\nKode SKU: ${selectedProduct?.item_code || "-"}\n\nNama / Perusahaan: \nNo. Telp / WhatsApp: \nEstimasi Kebutuhan Volume: \n\nTerima kasih.`,
              )}`}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shrink-0 transition-colors shadow-2xs inline-flex items-center gap-1.5"
            >
              <span>Kirim Email</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </Modal>
  );
};
