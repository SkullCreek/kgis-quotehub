"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Customer, Product } from "@/db/schema";
import {
  saveDocument,
  type ChallanSourceDoc,
} from "@/lib/actions/documents";
import { computeDocument, resolveTaxMode, GST_SLABS } from "@/lib/gst";
import { computeDocumentProfit } from "@/lib/analytics";
import { formatMoney, minorToDecimalString } from "@/lib/money";
import { CURRENCIES, getCurrency } from "@/lib/currency";
import { COMPANY, COMPANY_PHONE_OPTIONS } from "@/config/company";
import { Button, Field, Select, TextArea, TextInput } from "@/components/ui";
import {
  blankLine,
  blankSection,
  flattenSections,
  groupIntoSections,
  numStr,
  buildCompanyPhone,
  parseCompanyPhone,
  CUSTOM_TAX_PRESETS,
  REMARK_PRESETS,
  UNITS,
  CHALLAN_REASONS,
  INCOTERMS_PRESETS,
  SHIPMENT_MODES,
  INDIAN_PORTS,
  type EditorLine,
  type EditorSection,
  type EditorValues,
} from "@/lib/document-defaults";

const num = (v: string) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

const INR = getCurrency("INR");

export function DocumentEditor({
  initial,
  customers,
  products,
  sourceDocs = [],
}: {
  initial: EditorValues;
  customers: Customer[];
  products: Product[];
  sourceDocs?: ChallanSourceDoc[];
}) {
  const router = useRouter();
  const [values, setValues] = useState<EditorValues>(initial);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [showInternalPanel, setShowInternalPanel] = useState(
    () =>
      num(initial.actualShippingCost) > 0 ||
      num(initial.otherExpenses) > 0 ||
      num(initial.inputGst) > 0 ||
      initial.sections.some((s) => s.items.some((i) => num(i.costPrice) > 0)),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const isInvoice = values.type === "invoice";
  const isProforma = values.type === "proforma";
  const isChallan = values.type === "challan";
  const customer = customers.find((c) => c.id === values.customerId) ?? null;
  const currency = getCurrency(values.currency);

  const taxMode = resolveTaxMode(
    COMPANY.address.stateCode,
    customer?.stateCode,
    customer?.country,
  );
  const isExportDoc = taxMode === "export";

  const parsedPhone = useMemo(
    () => parseCompanyPhone(values.companyPhone),
    [values.companyPhone],
  );

  function togglePhoneOption(opt: string) {
    const exists = parsedPhone.selectedOptions.includes(opt);
    const nextSelected = exists
      ? parsedPhone.selectedOptions.filter((o) => o !== opt)
      : [...parsedPhone.selectedOptions, opt];
    set("companyPhone", buildCompanyPhone(nextSelected, parsedPhone.customPhone));
  }

  function updateCustomPhone(customText: string) {
    set("companyPhone", buildCompanyPhone(parsedPhone.selectedOptions, customText));
  }

  const flatLines = useMemo(
    () => flattenSections(values.sections),
    [values.sections],
  );

  /** Recomputed on every keystroke so the totals panel is always live. */
  const computed = useMemo(
    () =>
      computeDocument({
        taxMode,
        currency,
        discountPercent: num(values.discountPercent),
        shipping: num(values.shipping),
        customTaxes: values.customTaxes.map((t) => ({
          name: t.name,
          percent: num(t.percent),
        })),
        lines: flatLines.map((i) => ({
          name: i.name || "Item",
          hsn: i.hsn,
          unit: i.unit,
          quantity: num(i.quantity),
          rate: num(i.rate),
          discountPercent: num(i.discountPercent),
          gstRate: num(i.gstRate),
        })),
      }),
    [values, taxMode, currency, flatLines],
  );

  const money = (minor: number) => formatMoney(minor, currency);

  /** Live internal P&L calculation (never printed on customer documents). */
  const liveProfit = useMemo(
    () =>
      computeDocumentProfit({
        currency: values.currency,
        exchangeRate: values.exchangeRate,
        subtotal: minorToDecimalString(computed.subtotal, currency),
        discountAmount: minorToDecimalString(computed.discountAmount, currency),
        shipping: minorToDecimalString(computed.shipping, currency),
        taxableValue: minorToDecimalString(computed.taxableValue, currency),
        cgst: minorToDecimalString(computed.cgst, currency),
        sgst: minorToDecimalString(computed.sgst, currency),
        igst: minorToDecimalString(computed.igst, currency),
        total: minorToDecimalString(computed.total, currency),
        actualShippingCost: values.actualShippingCost,
        otherExpenses: values.otherExpenses,
        inputGst: values.inputGst,
        items: flatLines.map((i) => ({
          quantity: num(i.quantity),
          costPrice: num(i.costPrice),
        })),
      }),
    [values, computed, currency, flatLines],
  );

  /** Per-section subtotals, keyed by section index. */
  const sectionTotals = useMemo(() => {
    const totals: number[] = [];
    let cursor = 0;
    for (const section of values.sections) {
      let sum = 0;
      for (const item of section.items) {
        if (item.name.trim() === "") continue;
        sum += computed.lines[cursor]?.lineTotal ?? 0;
        cursor++;
      }
      totals.push(sum);
    }
    return totals;
  }, [values.sections, computed.lines]);

  /** Maps a (section, line) pair to its index in the flattened list. */
  function flatIndexOf(sectionIndex: number, lineIndex: number): number {
    let n = 0;
    for (let s = 0; s < sectionIndex; s++) {
      n += values.sections[s].items.filter((i) => i.name.trim() !== "").length;
    }
    for (let i = 0; i < lineIndex; i++) {
      if (values.sections[sectionIndex].items[i].name.trim() !== "") n++;
    }
    return n;
  }

  function set<K extends keyof EditorValues>(key: K, v: EditorValues[K]) {
    setValues((s) => ({ ...s, [key]: v }));
  }

  function setSections(updater: (s: EditorSection[]) => EditorSection[]) {
    setValues((s) => ({ ...s, sections: updater(s.sections) }));
  }

  function setLine(si: number, li: number, patch: Partial<EditorLine>) {
    setSections((sections) =>
      sections.map((sec, i) =>
        i !== si
          ? sec
          : {
              ...sec,
              items: sec.items.map((l, j) =>
                j === li ? { ...l, ...patch } : l,
              ),
            },
      ),
    );
  }

  function addLine(si: number) {
    setSections((sections) =>
      sections.map((sec, i) =>
        i === si ? { ...sec, items: [...sec.items, blankLine()] } : sec,
      ),
    );
  }

  function removeLine(si: number, li: number) {
    setSections((sections) =>
      sections.map((sec, i) =>
        i !== si
          ? sec
          : {
              ...sec,
              items:
                sec.items.length === 1
                  ? [blankLine()]
                  : sec.items.filter((_, j) => j !== li),
            },
      ),
    );
  }

  function addSection() {
    setSections((s) => [...s, blankSection("")]);
  }

  function removeSection(si: number) {
    setSections((s) => (s.length === 1 ? [blankSection()] : s.filter((_, i) => i !== si)));
  }

  /** Picking a saved product fills the whole row in one go. */
  function applyProduct(si: number, li: number, productId: string) {
    if (!productId) {
      setLine(si, li, { productId: null });
      return;
    }
    const p = products.find((x) => String(x.id) === productId);
    if (!p) return;
    setLine(si, li, {
      productId: p.id,
      name: p.name,
      description: p.description ?? "",
      hsn: p.hsn ?? "",
      unit: p.unit,
      rate: numStr(p.rate),
      costPrice: numStr(p.costPrice),
      gstRate: numStr(p.gstRate),
    });
  }

  // ---- custom taxes -------------------------------------------------
  function addCustomTax(preset?: { name: string; percent: string }) {
    set("customTaxes", [
      ...values.customTaxes,
      preset ? { ...preset } : { name: "", percent: "0" },
    ]);
  }

  function setCustomTax(index: number, patch: Partial<{ name: string; percent: string }>) {
    set(
      "customTaxes",
      values.customTaxes.map((t, i) => (i === index ? { ...t, ...patch } : t)),
    );
  }

  function removeCustomTax(index: number) {
    set(
      "customTaxes",
      values.customTaxes.filter((_, i) => i !== index),
    );
  }

  /** Selecting a customer adopts their default currency. */
  function selectCustomer(id: number | null) {
    const next = customers.find((c) => c.id === id) ?? null;
    setValues((s) => ({
      ...s,
      customerId: id,
      currency: next?.currency ?? s.currency,
    }));
  }

  /** Auto-fills a Delivery Challan from an existing Invoice, Proforma, or Quotation. */
  function applySourceDocument(sourceIdStr: string) {
    setSelectedSourceId(sourceIdStr);
    if (!sourceIdStr) return;
    const src = sourceDocs.find((d) => String(d.id) === sourceIdStr);
    if (!src) return;

    const mappedItems = src.items.map((i) => ({
      productId: i.productId,
      section: i.section,
      name: i.name,
      description: i.description ?? "",
      remark: i.remark ?? "",
      hsn: i.hsn ?? "",
      unit: i.unit || "Nos",
      quantity: numStr(i.quantity),
      rate: "0",
      costPrice: "0",
      discountPercent: "0",
      gstRate: "0",
    }));

    setValues((s) => ({
      ...s,
      customerId: src.customerId,
      machineRef: src.machineRef ?? "",
      poNumber: src.poNumber || src.number,
      totalPackages: src.totalPackages ?? "",
      netWeight: src.netWeight ?? "",
      grossWeight: src.grossWeight ?? "",
      notes: src.notes ?? "",
      companyPhone: src.companyPhone ?? s.companyPhone,
      sections: groupIntoSections(mappedItems),
    }));
  }

  function submit() {
    setError(null);

    const items = flatLines.map((i) => ({
      productId: i.productId,
      section: i.section,
      name: i.name,
      description: i.description,
      remark: i.remark,
      hsn: i.hsn,
      unit: i.unit,
      quantity: num(i.quantity),
      rate: num(i.rate),
      costPrice: num(i.costPrice),
      discountPercent: num(i.discountPercent),
      gstRate: num(i.gstRate),
    }));

    if (!values.customerId) {
      setError("Pick a customer first.");
      return;
    }
    if (!values.number?.trim()) {
      setError(
        `${isChallan ? "Challan" : isProforma ? "Proforma" : isInvoice ? "Invoice" : "Quotation"} number is required.`,
      );
      return;
    }
    if (items.length === 0) {
      setError("Add at least one line item with a description.");
      return;
    }

    const payload = {
      ...values,
      dueDate: values.dueDate || null,
      validUntil: values.validUntil || null,
      customTaxes: values.customTaxes
        .filter((t) => t.name.trim() !== "")
        .map((t) => ({ name: t.name, percent: num(t.percent) })),
      items,
    };

    startTransition(async () => {
      const result = await saveDocument(payload);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(`/documents/${result.data.id}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-slate-900">
            {values.id ? "Edit" : "New"}{" "}
            {isChallan
              ? "delivery challan"
              : isProforma
                ? "proforma invoice"
                : isInvoice
                  ? "invoice"
                  : "quotation"}
          </h1>
          {isChallan ? (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
              No prices printed
            </span>
          ) : isExportDoc ? (
            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
              Export · zero-rated under GST
            </span>
          ) : null}
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <Link
            href={
              isChallan || isInvoice
                ? "/invoices"
                : isProforma
                  ? "/proformas"
                  : "/quotations"
            }
            className="flex-1 sm:flex-none text-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Cancel
          </Link>
          <Button onClick={submit} disabled={pending} className="flex-1 sm:flex-none">
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {/* ---- Quick Auto-Fill from Existing Invoice / Document (Challans only) ---- */}
      {isChallan && !values.id && sourceDocs.length > 0 ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-bold uppercase tracking-wider text-indigo-950">
                Copy items from an existing Invoice / Document
              </label>
              <p className="mt-0.5 text-xs text-indigo-700">
                Pick an invoice below to auto-fill the customer, PO ref, and all
                items (without prices) — no need to re-type anything.
              </p>
              <Select
                value={selectedSourceId}
                onChange={(e) => applySourceDocument(e.target.value)}
                className="mt-2 bg-white"
              >
                <option value="">
                  Select an invoice, proforma, or quotation…
                </option>
                {(
                  [
                    { type: "invoice", label: "Tax & Export Invoices" },
                    { type: "proforma", label: "Proforma Invoices" },
                    { type: "quotation", label: "Quotations" },
                  ] as const
                ).map((group) => {
                  const groupDocs = sourceDocs.filter(
                    (d) => d.type === group.type,
                  );
                  if (groupDocs.length === 0) return null;
                  return (
                    <optgroup key={group.type} label={group.label}>
                      {groupDocs.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.number} — {d.customerName} ({d.items.length} item
                          {d.items.length === 1 ? "" : "s"}, {d.issueDate})
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </Select>
            </div>
          </div>
        </div>
      ) : null}

      {/* ---- Header details ---- */}
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 lg:grid-cols-3">
        <div className="space-y-3">
          <Field
            label="Customer"
            hint={
              customer
                ? isChallan
                  ? `${[customer.city, customer.state, customer.country].filter(Boolean).join(", ")}`
                  : isExportDoc
                    ? `${customer.country} — export, no GST charged.`
                    : taxMode === "igst"
                      ? `${customer.state ?? "Other state"} — IGST will be charged.`
                      : `${customer.state ?? COMPANY.address.state} — CGST + SGST will be charged.`
                : "Not sure who? Add them under Customers first."
            }
          >
            <Select
              value={values.customerId ? String(values.customerId) : ""}
              onChange={(e) =>
                selectCustomer(e.target.value ? Number(e.target.value) : null)
              }
            >
              <option value="">Select a customer…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.city ? ` — ${c.city}` : ""}
                  {c.country && c.country !== "India" ? ` (${c.country})` : ""}
                </option>
              ))}
            </Select>
          </Field>

          <div className={`grid grid-cols-1 ${isChallan ? "" : "sm:grid-cols-2"} gap-3`}>
            {!isChallan ? (
              <Field label="Currency">
                <Select
                  value={values.currency}
                  onChange={(e) => set("currency", e.target.value)}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label="Machine / project ref.">
              <TextInput
                value={values.machineRef}
                onChange={(e) => set("machineRef", e.target.value)}
                placeholder="M2407 / M2408"
              />
            </Field>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:col-span-2">
          <Field
            label={
              isChallan
                ? "Challan number"
                : isProforma
                  ? "Proforma number"
                  : isInvoice
                    ? "Invoice number"
                    : "Quotation number"
            }
          >
            <TextInput
              value={values.number}
              onChange={(e) => set("number", e.target.value)}
              placeholder={
                isChallan
                  ? "DC-2026-KGIS001"
                  : isProforma
                    ? "PI-2026-KGIS001"
                    : isInvoice
                      ? "INV-2026-KGIS001"
                      : "QTN-2026-KGIS001"
              }
            />
          </Field>

          <Field label={isChallan ? "Challan date" : "Issue date"}>
            <TextInput
              type="date"
              value={values.issueDate}
              onChange={(e) => set("issueDate", e.target.value)}
            />
          </Field>

          {isChallan ? (
            <Field label="Challan reason">
              <Select
                value={values.challanReason}
                onChange={(e) => set("challanReason", e.target.value)}
              >
                {CHALLAN_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
          ) : isInvoice ? (
            <Field label="Due date">
              <TextInput
                type="date"
                value={values.dueDate}
                onChange={(e) => set("dueDate", e.target.value)}
              />
            </Field>
          ) : (
            <Field label="Valid until">
              <TextInput
                type="date"
                value={values.validUntil}
                onChange={(e) => set("validUntil", e.target.value)}
              />
            </Field>
          )}

          <Field label="Customer PO / reference">
            <TextInput
              value={values.poNumber}
              onChange={(e) => set("poNumber", e.target.value)}
            />
          </Field>

          <Field label="Status">
            <Select
              value={values.status}
              onChange={(e) => set("status", e.target.value)}
            >
              <option value="draft">Draft</option>
              {isChallan ? (
                <>
                  <option value="dispatched">Dispatched</option>
                  <option value="delivered">Delivered</option>
                  <option value="cancelled">Cancelled</option>
                </>
              ) : (
                <>
                  <option value="sent">Sent</option>
                  {isInvoice ? (
                    <>
                      <option value="paid">Paid</option>
                      <option value="cancelled">Cancelled</option>
                    </>
                  ) : (
                    <>
                      <option value="accepted">Accepted</option>
                      <option value="rejected">Rejected</option>
                    </>
                  )}
                </>
              )}
            </Select>
          </Field>
        </div>

        {/* Company Phone Selection for Print Header */}
        <div className="lg:col-span-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Header Phone Number Options (Appears on Print &amp; PDF)
            </label>
            <span className="text-xs text-slate-500">
              Preview:{" "}
              <span className="font-mono font-semibold text-slate-900">
                Mobile: {values.companyPhone || "—"}
              </span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {COMPANY_PHONE_OPTIONS.map((opt) => {
              const isChecked = parsedPhone.selectedOptions.includes(opt);
              return (
                <label
                  key={opt}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition select-none ${
                    isChecked
                      ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => togglePhoneOption(opt)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900 accent-slate-900"
                  />
                  <span>{opt}</span>
                </label>
              );
            })}
            <div className="flex-1 min-w-[200px]">
              <TextInput
                placeholder="Or type custom phone number..."
                value={parsedPhone.customPhone}
                onChange={(e) => updateCustomPhone(e.target.value)}
                className="text-xs py-1"
              />
            </div>
          </div>
        </div>
      </div>

      {/* ---- Dispatch & Transport card (Delivery Challan only) ---- */}
      {isChallan ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="border-b border-slate-100 pb-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Dispatch &amp; Transport Details
            </h2>
            <p className="text-xs text-slate-500">
              Printed on the Delivery Challan. All fields are optional.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Transporter / Courier">
              <TextInput
                value={values.transporterName}
                onChange={(e) => set("transporterName", e.target.value)}
                placeholder="e.g. VRL Logistics / Blue Dart / Self"
              />
            </Field>
            <Field label="Vehicle number">
              <TextInput
                value={values.vehicleNumber}
                onChange={(e) => set("vehicleNumber", e.target.value)}
                placeholder="e.g. GJ-15-AB-1234"
                className="font-mono uppercase"
              />
            </Field>
            <Field label="LR / Docket / AWB no.">
              <TextInput
                value={values.lrNumber}
                onChange={(e) => set("lrNumber", e.target.value)}
                placeholder="e.g. LR-99812"
                className="font-mono"
              />
            </Field>
            <Field label="Total packages">
              <TextInput
                value={values.totalPackages}
                onChange={(e) => set("totalPackages", e.target.value)}
                placeholder="e.g. 4 Boxes / 2 Wooden Crates"
              />
            </Field>
            <Field label="Net weight">
              <TextInput
                value={values.netWeight}
                onChange={(e) => set("netWeight", e.target.value)}
                placeholder="e.g. 450 Kg"
              />
            </Field>
            <Field label="Gross weight">
              <TextInput
                value={values.grossWeight}
                onChange={(e) => set("grossWeight", e.target.value)}
                placeholder="e.g. 510 Kg"
              />
            </Field>
          </div>
        </div>
      ) : null}

      {/* ---- Export & Customs details card ---- */}
      {isExportDoc && !isChallan ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 pb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-indigo-950">
                Indian Export Compliance &amp; Customs Details
              </h2>
              <p className="text-xs text-indigo-700">
                Required under IGST Act Section 16 &amp; Indian Customs (ICEGATE)
              </p>
            </div>
            <span className="rounded-md bg-indigo-100 px-2 py-1 text-[11px] font-mono font-medium text-indigo-800">
              IEC: {COMPANY.iec}
              {COMPANY.adCode ? ` | AD Code: ${COMPANY.adCode}` : ""}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Field label="Export GST Scheme" hint="Zero-rated supply under Sec 16">
              <Select
                value={values.exportScheme}
                onChange={(e) => set("exportScheme", e.target.value as "lut" | "paid")}
              >
                <option value="lut">Under LUT (Without payment of IGST)</option>
                <option value="paid">On Payment of IGST</option>
              </Select>
            </Field>

            {values.exportScheme === "lut" ? (
              <>
                <Field label="LUT Reference Number" hint="e.g. AD240325000123E">
                  <TextInput
                    value={values.exportLutNumber}
                    onChange={(e) => set("exportLutNumber", e.target.value)}
                    placeholder="LUT ARN / Ref No."
                  />
                </Field>

                <Field label="LUT Date">
                  <TextInput
                    type="date"
                    value={values.exportLutDate}
                    onChange={(e) => set("exportLutDate", e.target.value)}
                  />
                </Field>
              </>
            ) : null}

            <Field label="Port of Loading (India)">
              <TextInput
                value={values.portOfLoading}
                list="indian-ports-list"
                onChange={(e) => set("portOfLoading", e.target.value)}
                placeholder="Nhava Sheva (INNSA1) / ICD Vapi"
              />
            </Field>

            <Field label="Port of Discharge / Destination">
              <TextInput
                value={values.portOfDischarge}
                onChange={(e) => set("portOfDischarge", e.target.value)}
                placeholder="Jebel Ali (AEJEA) / Hamburg"
              />
            </Field>

            <Field label="Incoterms (Price/Delivery Terms)">
              <Select
                value={values.incoterms}
                onChange={(e) => set("incoterms", e.target.value)}
              >
                <option value="">Select Incoterms…</option>
                {INCOTERMS_PRESETS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Mode of Shipment">
              <Select
                value={values.modeOfShipment}
                onChange={(e) => set("modeOfShipment", e.target.value)}
              >
                <option value="">Select Mode…</option>
                {SHIPMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Country of Origin">
              <TextInput
                value={values.countryOfOrigin}
                onChange={(e) => set("countryOfOrigin", e.target.value)}
                placeholder="India"
              />
            </Field>

            <Field label="Packages (Count & Type)">
              <TextInput
                value={values.totalPackages}
                onChange={(e) => set("totalPackages", e.target.value)}
                placeholder="4 Wooden Crates / 10 Boxes"
              />
            </Field>

            <Field label="Net Weight">
              <TextInput
                value={values.netWeight}
                onChange={(e) => set("netWeight", e.target.value)}
                placeholder="450.00 Kg"
              />
            </Field>

            <Field label="Gross Weight">
              <TextInput
                value={values.grossWeight}
                onChange={(e) => set("grossWeight", e.target.value)}
                placeholder="510.00 Kg"
              />
            </Field>
          </div>

          <datalist id="indian-ports-list">
            {INDIAN_PORTS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
      ) : null}

      {/* ---- Sections of line items ---- */}
      {values.sections.map((section, si) => (
        <div key={si} className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3">
            <input
              value={section.name}
              onChange={(e) =>
                setSections((s) =>
                  s.map((sec, i) =>
                    i === si ? { ...sec, name: e.target.value } : sec,
                  ),
                )
              }
              placeholder={
                values.sections.length > 1
                  ? "Section name, e.g. M2407 — SPARE ELECTRICAL"
                  : "Section name (optional)"
              }
              className="min-w-64 flex-1 rounded-lg border border-transparent bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900 outline-none focus:border-slate-900 focus:bg-white"
            />
            <span className="text-sm text-slate-500">
              {isChallan
                ? `${section.items.filter((i) => i.name.trim() !== "").length} item(s)`
                : money(sectionTotals[si] ?? 0)}
            </span>
            <Button variant="secondary" onClick={() => addLine(si)}>
              Add line
            </Button>
            {values.sections.length > 1 ? (
              <Button variant="ghost" onClick={() => removeSection(si)}>
                Remove section
              </Button>
            ) : null}
          </div>

          <div className="overflow-x-auto">
            <table
              className={`w-full ${isChallan ? "min-w-[680px]" : "min-w-[1040px]"} text-sm`}
            >
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="w-40 px-3 py-2 font-medium">Remark</th>
                  <th className="w-24 px-3 py-2 font-medium">HSN</th>
                  <th className="w-24 px-3 py-2 font-medium">Qty</th>
                  <th className="w-24 px-3 py-2 font-medium">Unit</th>
                  {!isChallan ? (
                    <>
                      <th className="w-28 px-3 py-2 font-medium">Rate</th>
                      {showInternalPanel ? (
                        <th className="w-28 px-3 py-2 font-medium text-indigo-700">
                          Cost (₹)
                        </th>
                      ) : null}
                      <th className="w-20 px-3 py-2 font-medium">Disc %</th>
                      {!isExportDoc ? (
                        <th className="w-24 px-3 py-2 font-medium">GST</th>
                      ) : null}
                      <th className="w-28 px-3 py-2 text-right font-medium">
                        Amount
                      </th>
                    </>
                  ) : null}
                  <th className="w-10 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {section.items.map((line, li) => {
                  const fi =
                    line.name.trim() === "" ? -1 : flatIndexOf(si, li);
                  const computedLine = fi >= 0 ? computed.lines[fi] : null;
                  return (
                    <tr key={li} className="border-b border-slate-100 align-top">
                      <td className="px-3 py-2">
                        {products.length ? (
                          <Select
                            value={line.productId ? String(line.productId) : ""}
                            onChange={(e) =>
                              applyProduct(si, li, e.target.value)
                            }
                            className="mb-1.5"
                          >
                            <option value="">Type manually…</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </Select>
                        ) : null}
                        <TextInput
                          value={line.name}
                          placeholder="Item description"
                          onChange={(e) =>
                            setLine(si, li, { name: e.target.value })
                          }
                        />
                        <TextInput
                          value={line.description}
                          placeholder="Extra detail / part number (optional)"
                          onChange={(e) =>
                            setLine(si, li, { description: e.target.value })
                          }
                          className="mt-1.5 text-xs"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <TextInput
                          value={line.remark}
                          list="remark-presets"
                          placeholder="SAME TO SAME"
                          onChange={(e) =>
                            setLine(si, li, { remark: e.target.value })
                          }
                          className="text-xs"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <TextInput
                          value={line.hsn}
                          onChange={(e) =>
                            setLine(si, li, { hsn: e.target.value })
                          }
                          className="font-mono"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <TextInput
                          type="number"
                          step="0.001"
                          min="0"
                          value={line.quantity}
                          onChange={(e) =>
                            setLine(si, li, { quantity: e.target.value })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Select
                          value={line.unit}
                          onChange={(e) =>
                            setLine(si, li, { unit: e.target.value })
                          }
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </Select>
                      </td>
                      {!isChallan ? (
                        <>
                          <td className="px-3 py-2">
                            <TextInput
                              type="number"
                              step="0.01"
                              min="0"
                              value={line.rate}
                              onChange={(e) =>
                                setLine(si, li, { rate: e.target.value })
                              }
                            />
                          </td>
                          {showInternalPanel ? (
                            <td className="px-3 py-2">
                              <TextInput
                                type="number"
                                step="0.01"
                                min="0"
                                value={line.costPrice}
                                onChange={(e) =>
                                  setLine(si, li, { costPrice: e.target.value })
                                }
                                placeholder="0"
                                className="border-indigo-200 bg-indigo-50/40"
                              />
                            </td>
                          ) : null}
                          <td className="px-3 py-2">
                            <TextInput
                              type="number"
                              step="0.01"
                              min="0"
                              max="100"
                              value={line.discountPercent}
                              onChange={(e) =>
                                setLine(si, li, {
                                  discountPercent: e.target.value,
                                })
                              }
                            />
                          </td>
                          {!isExportDoc ? (
                            <td className="px-3 py-2">
                              <Select
                                value={line.gstRate}
                                onChange={(e) =>
                                  setLine(si, li, { gstRate: e.target.value })
                                }
                              >
                                {GST_SLABS.map((s) => (
                                  <option key={s} value={String(s)}>
                                    {s}%
                                  </option>
                                ))}
                              </Select>
                            </td>
                          ) : null}
                          <td className="px-3 py-2 text-right">
                            <div className="pt-1.5 font-medium text-slate-900">
                              {money(computedLine?.lineTotal ?? 0)}
                            </div>
                            {!isExportDoc && computedLine?.lineTax ? (
                              <div className="text-xs text-slate-400">
                                incl.{" "}
                                {formatMoney(
                                  computedLine.lineTax,
                                  currency,
                                  false,
                                )}{" "}
                                tax
                              </div>
                            ) : null}
                          </td>
                        </>
                      ) : null}
                      <td className="px-2 py-2 text-right">
                        <button
                          onClick={() => removeLine(si, li)}
                          aria-label="Remove line"
                          className="mt-1.5 rounded px-2 py-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <datalist id="remark-presets">
        {REMARK_PRESETS.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={addSection}>
          Add section
        </Button>
        {!isChallan ? (
          <Button
            variant="secondary"
            onClick={() => setShowInternalPanel((v) => !v)}
            className={
              showInternalPanel
                ? "border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                : "border-indigo-200 text-indigo-700 hover:bg-indigo-50"
            }
          >
            {showInternalPanel
              ? "Hide Buying Cost & Profit"
              : "Enter Buying Cost, GST Paid & Shipping (Not Printed)"}
          </Button>
        ) : null}
      </div>

      {/* ---- Internal Cost, Buying Price, Shipping & Live Profit Panel (Never Printed) ---- */}
      {showInternalPanel && !isChallan ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 pb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-indigo-950">
                Internal Buying Cost, GST Paid, Shipping &amp; Live Profit
              </h2>
              <p className="text-xs text-indigo-700">
                Strictly internal — never printed on customer quotations or
                invoices. Enter what you paid your supplier for each item below.
              </p>
            </div>
            {liveProfit.hasCostData ? (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  liveProfit.netMarginPct >= 20
                    ? "bg-emerald-100 text-emerald-800"
                    : liveProfit.netMarginPct >= 10
                      ? "bg-amber-100 text-amber-800"
                      : "bg-red-100 text-red-800"
                }`}
              >
                Est. Net Profit: {formatMoney(liveProfit.netProfitInr, INR)} (
                {liveProfit.netMarginPct}%)
              </span>
            ) : null}
          </div>

          {/* Per-item Buying Cost Table (synced with line items) */}
          <div className="rounded-lg border border-indigo-100 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-2">
              <span className="text-xs font-semibold text-slate-800">
                1. Item Buying Costs (Purchase Price from Supplier, Excl. GST)
              </span>
              <span className="text-xs font-medium text-slate-600">
                Total Buying Cost:{" "}
                <strong className="text-slate-900">
                  {formatMoney(liveProfit.cogsInr, INR)}
                </strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2 font-medium">Item</th>
                    <th className="w-20 px-3 py-2 text-right font-medium">Qty</th>
                    <th className="w-28 px-3 py-2 text-right font-medium">
                      Sell Rate ({currency.code})
                    </th>
                    <th className="w-36 px-3 py-2 font-medium text-indigo-700">
                      Buying Cost / Unit (₹)
                    </th>
                    <th className="w-28 px-3 py-2 text-right font-medium">
                      Total Cost (₹)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {values.sections.flatMap((section, si) =>
                    section.items.map((line, li) => {
                      if (!line.name.trim()) return null;
                      const qty = num(line.quantity);
                      const unitCost = num(line.costPrice);
                      const rowCostPaise = Math.round(qty * unitCost * 100);
                      return (
                        <tr
                          key={`${si}-${li}`}
                          className="border-b border-slate-100 last:border-0"
                        >
                          <td className="px-3 py-2 font-medium text-slate-800">
                            {line.name}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-600">
                            {line.quantity} {line.unit}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-600">
                            {line.rate || "0"}
                          </td>
                          <td className="px-3 py-1.5">
                            <TextInput
                              type="number"
                              step="0.01"
                              min="0"
                              value={line.costPrice}
                              onChange={(e) =>
                                setLine(si, li, { costPrice: e.target.value })
                              }
                              placeholder="Enter buying rate ₹"
                              className="border-indigo-200 bg-indigo-50/30 py-1 text-xs"
                            />
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-slate-900">
                            {formatMoney(rowCostPaise, INR)}
                          </td>
                        </tr>
                      );
                    }),
                  )}
                  {flatLines.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-4 text-center text-slate-400"
                      >
                        Add at least one item above to enter its buying cost.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. GST Paid (ITC), Actual Shipping, Other Expenses & Export FX */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                2. GST Paid to Supplier, Shipping &amp; Other Expenses
              </span>
              {liveProfit.cogsInr > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const estItc = flatLines.reduce((sum, l) => {
                      const rowCost = num(l.quantity) * num(l.costPrice);
                      const gst = num(l.gstRate);
                      return sum + (rowCost * gst) / 100;
                    }, 0);
                    set("inputGst", estItc.toFixed(2));
                  }}
                  className="rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
                >
                  Auto-calculate Input GST from buying costs
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field
                label="GST paid to supplier / ITC (₹)"
                hint="Input GST you paid when buying these items."
              >
                <TextInput
                  type="number"
                  step="0.01"
                  min="0"
                  value={values.inputGst}
                  onChange={(e) => set("inputGst", e.target.value)}
                />
              </Field>

              <Field
                label="Actual shipping paid (₹)"
                hint="Freight / courier cost paid by KGIS."
              >
                <TextInput
                  type="number"
                  step="0.01"
                  min="0"
                  value={values.actualShippingCost}
                  onChange={(e) => set("actualShippingCost", e.target.value)}
                />
              </Field>

              <Field
                label="Other expenses (₹)"
                hint="Packing, CHA, insurance, bank charges."
              >
                <TextInput
                  type="number"
                  step="0.01"
                  min="0"
                  value={values.otherExpenses}
                  onChange={(e) => set("otherExpenses", e.target.value)}
                />
              </Field>

              {values.currency !== "INR" ? (
                <Field
                  label={`Internal FX rate (₹ per 1 ${values.currency})`}
                  hint="Used to convert export revenue to INR in Analytics."
                >
                  <TextInput
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={values.exchangeRate}
                    onChange={(e) => set("exchangeRate", e.target.value)}
                    placeholder="e.g. 84.50"
                  />
                </Field>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 rounded-lg border border-indigo-100 bg-white p-3 text-xs">
            <div>
              <div className="text-slate-500">Selling Revenue (Excl. Tax)</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900">
                {formatMoney(liveProfit.revenueInr, INR)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Buying Cost (COGS)</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900">
                {formatMoney(liveProfit.cogsInr, INR)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Shipping P&amp;L</div>
              <div
                className={`mt-0.5 text-sm font-semibold ${
                  liveProfit.shippingPnlInr < 0
                    ? "text-red-600"
                    : liveProfit.shippingPnlInr > 0
                      ? "text-emerald-700"
                      : "text-slate-900"
                }`}
              >
                {liveProfit.shippingPnlInr > 0 ? "+" : ""}
                {formatMoney(liveProfit.shippingPnlInr, INR)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Net GST Payable</div>
              <div className="mt-0.5 text-sm font-semibold text-indigo-700">
                {formatMoney(liveProfit.netGstPayableInr, INR)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Projected Net Profit</div>
              <div
                className={`mt-0.5 text-sm font-semibold ${
                  liveProfit.netProfitInr < 0 ? "text-red-600" : "text-emerald-700"
                }`}
              >
                {formatMoney(liveProfit.netProfitInr, INR)} ({liveProfit.netMarginPct}%)
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* ---- Charges, custom taxes, totals (hidden for Delivery Challans) ---- */}
      {isChallan ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
          <Field
            label="Delivery instructions / notes"
            hint="Printed below the items table on the Delivery Challan."
          >
            <TextArea
              rows={3}
              value={values.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Handle with care. Verify items upon delivery."
            />
          </Field>
          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            <span className="text-sm text-slate-600">
              Total items:{" "}
              <strong className="text-slate-900">{flatLines.length}</strong>{" "}
              line{flatLines.length === 1 ? "" : "s"} · Total qty:{" "}
              <strong className="text-slate-900">
                {flatLines.reduce((sum, l) => sum + num(l.quantity), 0)}
              </strong>
            </span>
            <Button onClick={submit} disabled={pending}>
              {pending ? "Saving…" : "Save delivery challan"}
            </Button>
          </div>
        </div>
      ) : (
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Overall discount %" hint="Applied on the subtotal.">
                <TextInput
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={values.discountPercent}
                  onChange={(e) => set("discountPercent", e.target.value)}
                />
              </Field>
              <Field
                label={`Freight / packing (${currency.code})`}
                hint={
                  isExportDoc
                    ? "Added to the taxable value."
                    : "Taxed at each line's own rate."
                }
              >
                <TextInput
                  type="number"
                  step="0.01"
                  min="0"
                  value={values.shipping}
                  onChange={(e) => set("shipping", e.target.value)}
                />
              </Field>
            </div>

            <Field label="Notes" hint="Printed under the totals.">
              <TextArea
                rows={4}
                value={values.notes}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Delivery in 3-4 weeks. Freight extra at actuals."
              />
            </Field>
          </div>

          {/* ---- Custom tax tab ---- */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Custom taxes
              </h2>
              <span className="text-xs text-slate-400">
                % of taxable value
              </span>
              <Button
                variant="secondary"
                className="ml-auto"
                onClick={() => addCustomTax()}
              >
                Add tax
              </Button>
            </div>

            <div className="space-y-2 px-4 py-3">
              <p className="text-xs text-slate-500">
                {isExportDoc
                  ? "Exports are zero-rated under Indian GST. Add any tax the destination country levies here — VAT, customs duty, or a local levy."
                  : "For anything GST does not cover. Most domestic documents need none."}
              </p>

              {values.customTaxes.length === 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {CUSTOM_TAX_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      onClick={() => addCustomTax(p)}
                      className="rounded-full border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-slate-900 hover:text-slate-900"
                    >
                      + {p.name} {p.percent}%
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  {values.customTaxes.map((t, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <TextInput
                        value={t.name}
                        placeholder="Tax name, e.g. VAT"
                        onChange={(e) =>
                          setCustomTax(i, { name: e.target.value })
                        }
                      />
                      <div className="relative w-28 shrink-0">
                        <TextInput
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          value={t.percent}
                          onChange={(e) =>
                            setCustomTax(i, { percent: e.target.value })
                          }
                          className="pr-7"
                        />
                        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-slate-400">
                          %
                        </span>
                      </div>
                      <span className="w-28 shrink-0 text-right text-sm text-slate-600">
                        {money(computed.customTaxes[i]?.amount ?? 0)}
                      </span>
                      <button
                        onClick={() => removeCustomTax(i)}
                        aria-label="Remove tax"
                        className="rounded px-2 py-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <dl className="space-y-1.5 text-sm">
            <Row label="Subtotal" value={money(computed.subtotal)} />
            {computed.discountAmount > 0 ? (
              <Row
                label="Discount"
                value={`− ${money(computed.discountAmount)}`}
                tone="text-emerald-600"
              />
            ) : null}
            {computed.shipping > 0 ? (
              <Row label="Freight" value={money(computed.shipping)} />
            ) : null}
            <Row label="Taxable value" value={money(computed.taxableValue)} />

            {taxMode === "igst" ? (
              <Row label="IGST" value={money(computed.igst)} />
            ) : taxMode === "cgst_sgst" ? (
              <>
                <Row label="CGST" value={money(computed.cgst)} />
                <Row label="SGST" value={money(computed.sgst)} />
              </>
            ) : (
              <Row
                label="GST (export, zero-rated)"
                value={money(0)}
                tone="text-slate-400"
              />
            )}

            {computed.customTaxes.map((t, i) => (
              <Row
                key={i}
                label={`${t.name} @ ${t.percent}%`}
                value={money(t.amount)}
              />
            ))}

            {computed.roundOff !== 0 ? (
              <Row
                label="Round off"
                value={`${computed.roundOff > 0 ? "+" : "−"} ${formatMoney(Math.abs(computed.roundOff), currency)}`}
              />
            ) : null}

            <div className="mt-2 flex items-baseline justify-between border-t border-slate-200 pt-2.5">
              <dt className="font-semibold text-slate-900">
                Total ({currency.code})
              </dt>
              <dd className="text-xl font-semibold text-slate-900">
                {money(computed.total)}
              </dd>
            </div>
          </dl>

          <Button className="mt-4 w-full" onClick={submit} disabled={pending}>
            {pending
              ? "Saving…"
              : `Save ${isProforma ? "proforma" : isInvoice ? "invoice" : "quotation"}`}
          </Button>
        </div>
      </div>
      )}
    </div>
  );
}

function Row({
  label,
  value,
  tone = "text-slate-900",
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500">{label}</dt>
      <dd className={tone}>{value}</dd>
    </div>
  );
}
