"use server";

import { revalidatePath } from "next/cache";
import { eq, ne, desc, sql, and, or, ilike } from "drizzle-orm";
import { db } from "@/db";
import { documents, lineItems, customers } from "@/db/schema";
import { documentSchema } from "@/lib/validation";
import {
  computeDocument,
  resolveTaxMode,
  type TaxMode,
  type CustomTax,
} from "@/lib/gst";
import { minorToDecimalString } from "@/lib/money";
import { getCurrency } from "@/lib/currency";
import { COMPANY } from "@/config/company";
import { isAuthenticated, requireAuthAction } from "@/lib/auth";
import type { ActionResult } from "./customers";
import type { AnalyticsDocInput } from "@/lib/analytics";

export type DocType = "quotation" | "invoice" | "proforma" | "challan";

/** Frozen copy of the customer, written onto the document at save time. */
export interface CustomerSnapshot {
  name: string;
  contactPerson: string | null;
  gstin: string | null;
  phone: string | null;
  email: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
  country: string;
}

async function nextSequence(type: DocType): Promise<number> {
  const rows = await db
    .select({ maxSeq: sql<number | null>`max(${documents.seq})` })
    .from(documents)
    .where(eq(documents.type, type));
  return (rows[0]?.maxSeq ?? 0) + 1;
}

/** Builds e.g. QTN-2026-KGIS010, PI-2026-KGIS010, DC-2026-KGIS010 from the numbering config. */
function formatNumber(type: DocType, seq: number): string {
  const n = COMPANY.numbering;
  const prefix =
    type === "invoice"
      ? n.invoicePrefix
      : type === "proforma"
        ? n.proformaPrefix
        : type === "challan"
          ? n.challanPrefix
          : n.quotationPrefix;
  const padded = String(seq).padStart(n.pad, "0");
  return [prefix, n.year, `${n.series}${padded}`].filter(Boolean).join("-");
}

export async function previewNextDocumentNumber(type: DocType): Promise<string> {
  if (!(await isAuthenticated())) throw new Error("Unauthorized");
  const seq = await nextSequence(type);
  return formatNumber(type, seq);
}

/**
 * Inserts a document, allocating the next free number.
 */
async function insertWithNextNumber(
  type: DocType,
  values: Omit<typeof documents.$inferInsert, "seq" | "number">,
): Promise<{ id: number; number: string }> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 5; attempt++) {
    const seq = (await nextSequence(type)) + attempt;
    const number = formatNumber(type, seq);
    try {
      const inserted = await db
        .insert(documents)
        .values({ ...values, seq, number })
        .returning({ id: documents.id });
      return { id: inserted[0].id, number };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!/duplicate key|unique constraint|23505/i.test(message)) throw e;
      lastError = e;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Could not allocate a document number.");
}

export async function listDocuments(opts?: { type?: DocType; query?: string }) {
  if (!(await isAuthenticated())) throw new Error("Unauthorized");
  const filters = [];
  if (opts?.type) filters.push(eq(documents.type, opts.type));

  const q = opts?.query?.trim();
  if (q) {
    filters.push(
      or(ilike(documents.number, `%${q}%`), ilike(customers.name, `%${q}%`)),
    );
  }

  return db
    .select({
      id: documents.id,
      type: documents.type,
      status: documents.status,
      number: documents.number,
      issueDate: documents.issueDate,
      total: documents.total,
      currency: documents.currency,
      taxMode: documents.taxMode,
      machineRef: documents.machineRef,
      convertedToId: documents.convertedToId,
      challanId: documents.challanId,
      customerName: customers.name,
      customerId: customers.id,
    })
    .from(documents)
    .innerJoin(customers, eq(documents.customerId, customers.id))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(documents.issueDate), desc(documents.id))
    .limit(200);
}

export async function getDocument(id: number) {
  if (!(await isAuthenticated())) throw new Error("Unauthorized");
  const rows = await db
    .select()
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1);
  const doc = rows[0];
  if (!doc) return null;

  const items = await db
    .select()
    .from(lineItems)
    .where(eq(lineItems.documentId, id))
    .orderBy(lineItems.position);

  return {
    ...doc,
    items,
    customer: JSON.parse(doc.customerSnapshot) as CustomerSnapshot,
    parsedCustomTaxes: safeParseCustomTaxes(doc.customTaxes),
  };
}

export type FullDocument = NonNullable<Awaited<ReturnType<typeof getDocument>>>;

export interface StoredCustomTax extends CustomTax {
  amount: string;
}

function safeParseCustomTaxes(raw: string | null): StoredCustomTax[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t) => t && typeof t.name === "string" && typeof t.percent === "number",
      )
      .map((t) => ({
        name: t.name as string,
        percent: t.percent as number,
        amount: typeof t.amount === "string" ? t.amount : "0",
      }));
  } catch {
    return [];
  }
}

export async function saveDocument(
  raw: unknown,
): Promise<ActionResult<{ id: number; number: string }>> {
  const authErr = await requireAuthAction();
  if (authErr) return authErr;

  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: firstError(parsed.error.flatten()),
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    };
  }
  const v = parsed.data;

  const customerRows = await db
    .select()
    .from(customers)
    .where(eq(customers.id, v.customerId))
    .limit(1);
  const customer = customerRows[0];
  if (!customer) {
    return { ok: false, error: "That customer no longer exists." };
  }

  const currency = getCurrency(v.currency);

  const taxMode: TaxMode = resolveTaxMode(
    COMPANY.address.stateCode,
    customer.stateCode,
    customer.country,
  );

  const isChallan = v.type === "challan";

  const computed = computeDocument({
    taxMode,
    currency,
    discountPercent: isChallan ? 0 : v.discountPercent,
    shipping: isChallan ? 0 : v.shipping,
    customTaxes: isChallan ? [] : v.customTaxes,
    lines: v.items.map((i) => ({
      name: i.name,
      description: i.description ?? null,
      remark: i.remark ?? null,
      section: i.section ?? null,
      hsn: i.hsn ?? null,
      unit: i.unit,
      quantity: i.quantity,
      rate: isChallan ? 0 : i.rate,
      discountPercent: isChallan ? 0 : i.discountPercent,
      gstRate: isChallan ? 0 : i.gstRate,
    })),
  });

  const snapshot: CustomerSnapshot = {
    name: customer.name,
    contactPerson: customer.contactPerson,
    gstin: customer.gstin,
    phone: customer.phone,
    email: customer.email,
    addressLine1: customer.addressLine1,
    addressLine2: customer.addressLine2,
    city: customer.city,
    state: customer.state,
    stateCode: customer.stateCode,
    pincode: customer.pincode,
    country: customer.country,
  };

  const money = (minor: number) => minorToDecimalString(minor, currency);

  const base = {
    type: v.type,
    number: v.number,
    status: v.status,
    customerId: v.customerId,
    customerSnapshot: JSON.stringify(snapshot),
    currency: currency.code,
    machineRef: v.machineRef ?? null,
    issueDate: new Date(v.issueDate),
    dueDate: v.dueDate ? new Date(v.dueDate) : null,
    validUntil: v.validUntil ? new Date(v.validUntil) : null,
    poNumber: v.poNumber ?? null,
    notes: v.notes ?? null,
    companyPhone: v.companyPhone ?? null,

    // Export & logistics details
    exportScheme: v.exportScheme ?? "lut",
    exportLutNumber: v.exportLutNumber ?? null,
    exportLutDate: v.exportLutDate ?? null,
    portOfLoading: v.portOfLoading ?? null,
    portOfDischarge: v.portOfDischarge ?? null,
    incoterms: v.incoterms ?? null,
    modeOfShipment: v.modeOfShipment ?? null,
    countryOfOrigin: v.countryOfOrigin ?? "India",
    totalPackages: v.totalPackages ?? null,
    netWeight: v.netWeight ?? null,
    grossWeight: v.grossWeight ?? null,

    // Delivery Challan dispatch & transport fields
    challanReason: v.challanReason ?? null,
    transporterName: v.transporterName ?? null,
    vehicleNumber: v.vehicleNumber ?? null,
    lrNumber: v.lrNumber ?? null,

    taxMode,
    discountPercent: (isChallan ? 0 : v.discountPercent).toFixed(2),
    shipping: (isChallan ? 0 : v.shipping).toFixed(2),
    actualShippingCost: (isChallan ? 0 : v.actualShippingCost).toFixed(2),
    otherExpenses: (isChallan ? 0 : v.otherExpenses).toFixed(2),
    inputGst: (isChallan ? 0 : v.inputGst).toFixed(2),
    exchangeRate: (isChallan || currency.code === "INR" ? 1 : v.exchangeRate).toFixed(4),
    customTaxes: JSON.stringify(
      computed.customTaxes.map((t) => ({
        name: t.name,
        percent: t.percent,
        amount: money(t.amount),
      })),
    ),
    subtotal: money(computed.subtotal),
    discountAmount: money(computed.discountAmount),
    taxableValue: money(computed.taxableValue),
    cgst: money(computed.cgst),
    sgst: money(computed.sgst),
    igst: money(computed.igst),
    customTaxTotal: money(computed.customTaxTotal),
    roundOff: money(computed.roundOff),
    total: money(computed.total),
    updatedAt: new Date(),
  };

  try {
    let documentId: number;
    let documentNumber: string;

    if (v.id) {
      const existing = await db
        .select({ number: documents.number })
        .from(documents)
        .where(eq(documents.id, v.id))
        .limit(1);
      if (!existing[0]) return { ok: false, error: "Document not found." };

      if (existing[0].number !== v.number) {
        const duplicate = await db
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.number, v.number), ne(documents.id, v.id)))
          .limit(1);
        if (duplicate.length > 0) {
          return {
            ok: false,
            error: `Document number "${v.number}" is already in use. Please choose a unique number.`,
          };
        }
      }

      await db.update(documents).set(base).where(eq(documents.id, v.id));
      await db.delete(lineItems).where(eq(lineItems.documentId, v.id));
      documentId = v.id;
      documentNumber = v.number;
    } else {
      const duplicate = await db
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.number, v.number))
        .limit(1);
      if (duplicate.length > 0) {
        return {
          ok: false,
          error: `Document number "${v.number}" is already in use. Please choose a unique number.`,
        };
      }

      const seq = await nextSequence(v.type);
      const inserted = await db
        .insert(documents)
        .values({ ...base, seq })
        .returning({ id: documents.id });
      documentId = inserted[0].id;
      documentNumber = v.number;
    }

    await db.insert(lineItems).values(
      computed.lines.map((l, index) => ({
        documentId,
        productId: v.items[index].productId ?? null,
        position: index,
        section: l.section,
        name: l.name,
        description: l.description,
        remark: l.remark,
        hsn: l.hsn,
        unit: l.unit,
        quantity: String(l.quantity),
        rate: money(l.rate),
        costPrice: v.items[index].costPrice.toFixed(2),
        discountPercent: l.discountPercent.toFixed(2),
        gstRate: l.gstRate.toFixed(2),
        lineSubtotal: money(l.lineSubtotal),
        lineTaxable: money(l.lineTaxable),
        lineTax: money(l.lineTax),
        lineTotal: money(l.lineTotal),
      })),
    );

    revalidatePath("/");
    revalidatePath("/analytics");
    revalidatePath("/quotations");
    revalidatePath("/proformas");
    revalidatePath("/invoices");
    revalidatePath("/challans");
    revalidatePath(`/documents/${documentId}`);
    return { ok: true, data: { id: documentId, number: documentNumber } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/duplicate key|unique constraint|23505/i.test(message)) {
      return {
        ok: false,
        error: `Document number "${v.number}" is already in use. Please choose a unique number.`,
      };
    }
    if (message.includes("does not exist")) {
      return {
        ok: false,
        error:
          "The database tables are missing or out of date. Run `npm run db:push`.",
      };
    }
    return { ok: false, error: message };
  }
}

/**
 * Copies a quotation into a new proforma invoice.
 */
export async function convertToProforma(
  quotationId: number,
): Promise<ActionResult<{ id: number; number: string }>> {
  const authErr = await requireAuthAction();
  if (authErr) return authErr;

  const source = await getDocument(quotationId);
  if (!source) return { ok: false, error: "Quotation not found." };
  if (source.type !== "quotation") {
    return { ok: false, error: "Only quotations can be converted to proforma invoices." };
  }
  if (source.convertedToId) {
    return {
      ok: false,
      error: "This quotation has already been converted.",
    };
  }

  const now = new Date();

  try {
    const { id: proformaId, number } = await insertWithNextNumber("proforma", {
      type: "proforma",
      status: "draft",
      customerId: source.customerId,
      customerSnapshot: source.customerSnapshot,
      currency: source.currency,
      machineRef: source.machineRef,
      issueDate: now,
      dueDate: null,
      validUntil: null,
      taxMode: source.taxMode,
      exportScheme: source.exportScheme,
      exportLutNumber: source.exportLutNumber,
      exportLutDate: source.exportLutDate,
      portOfLoading: source.portOfLoading,
      portOfDischarge: source.portOfDischarge,
      incoterms: source.incoterms,
      modeOfShipment: source.modeOfShipment,
      countryOfOrigin: source.countryOfOrigin,
      totalPackages: source.totalPackages,
      netWeight: source.netWeight,
      grossWeight: source.grossWeight,
      discountPercent: source.discountPercent,
      shipping: source.shipping,
      actualShippingCost: source.actualShippingCost,
      otherExpenses: source.otherExpenses,
      inputGst: source.inputGst,
      exchangeRate: source.exchangeRate,
      customTaxes: source.customTaxes,
      notes: source.notes,
      poNumber: source.poNumber,
      companyPhone: source.companyPhone,
      subtotal: source.subtotal,
      discountAmount: source.discountAmount,
      taxableValue: source.taxableValue,
      cgst: source.cgst,
      sgst: source.sgst,
      igst: source.igst,
      customTaxTotal: source.customTaxTotal,
      roundOff: source.roundOff,
      total: source.total,
      updatedAt: now,
    });

    if (source.items.length) {
      await db.insert(lineItems).values(
        source.items.map((i) => ({
          documentId: proformaId,
          productId: i.productId,
          position: i.position,
          section: i.section,
          name: i.name,
          description: i.description,
          remark: i.remark,
          hsn: i.hsn,
          unit: i.unit,
          quantity: i.quantity,
          rate: i.rate,
          costPrice: i.costPrice,
          discountPercent: i.discountPercent,
          gstRate: i.gstRate,
          lineSubtotal: i.lineSubtotal,
          lineTaxable: i.lineTaxable,
          lineTax: i.lineTax,
          lineTotal: i.lineTotal,
        })),
      );
    }

    await db
      .update(documents)
      .set({ convertedToId: proformaId, status: "accepted" })
      .where(eq(documents.id, quotationId));

    revalidatePath("/");
    revalidatePath("/analytics");
    revalidatePath("/quotations");
    revalidatePath("/proformas");
    revalidatePath("/invoices");
    return { ok: true, data: { id: proformaId, number } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Copies a quotation or proforma invoice into a new tax invoice.
 */
export async function convertToInvoice(
  sourceId: number,
): Promise<ActionResult<{ id: number; number: string }>> {
  const authErr = await requireAuthAction();
  if (authErr) return authErr;

  const source = await getDocument(sourceId);
  if (!source) return { ok: false, error: "Document not found." };
  if (source.type === "invoice" || source.type === "challan") {
    return { ok: false, error: "This document cannot be converted to an invoice." };
  }
  if (source.convertedToId) {
    return {
      ok: false,
      error: "This document has already been converted to an invoice.",
    };
  }

  const now = new Date();

  try {
    const { id: invoiceId, number } = await insertWithNextNumber("invoice", {
      type: "invoice",
      status: "draft",
      customerId: source.customerId,
      customerSnapshot: source.customerSnapshot,
      currency: source.currency,
      machineRef: source.machineRef,
      issueDate: now,
      dueDate: null,
      validUntil: null,
      taxMode: source.taxMode,
      exportScheme: source.exportScheme,
      exportLutNumber: source.exportLutNumber,
      exportLutDate: source.exportLutDate,
      portOfLoading: source.portOfLoading,
      portOfDischarge: source.portOfDischarge,
      incoterms: source.incoterms,
      modeOfShipment: source.modeOfShipment,
      countryOfOrigin: source.countryOfOrigin,
      totalPackages: source.totalPackages,
      netWeight: source.netWeight,
      grossWeight: source.grossWeight,
      discountPercent: source.discountPercent,
      shipping: source.shipping,
      actualShippingCost: source.actualShippingCost,
      otherExpenses: source.otherExpenses,
      inputGst: source.inputGst,
      exchangeRate: source.exchangeRate,
      customTaxes: source.customTaxes,
      notes: source.notes,
      poNumber: source.poNumber,
      companyPhone: source.companyPhone,
      subtotal: source.subtotal,
      discountAmount: source.discountAmount,
      taxableValue: source.taxableValue,
      cgst: source.cgst,
      sgst: source.sgst,
      igst: source.igst,
      customTaxTotal: source.customTaxTotal,
      roundOff: source.roundOff,
      total: source.total,
      updatedAt: now,
    });

    if (source.items.length) {
      await db.insert(lineItems).values(
        source.items.map((i) => ({
          documentId: invoiceId,
          productId: i.productId,
          position: i.position,
          section: i.section,
          name: i.name,
          description: i.description,
          remark: i.remark,
          hsn: i.hsn,
          unit: i.unit,
          quantity: i.quantity,
          rate: i.rate,
          costPrice: i.costPrice,
          discountPercent: i.discountPercent,
          gstRate: i.gstRate,
          lineSubtotal: i.lineSubtotal,
          lineTaxable: i.lineTaxable,
          lineTax: i.lineTax,
          lineTotal: i.lineTotal,
        })),
      );
    }

    await db
      .update(documents)
      .set({ convertedToId: invoiceId, status: "accepted" })
      .where(eq(documents.id, sourceId));

    revalidatePath("/");
    revalidatePath("/analytics");
    revalidatePath("/quotations");
    revalidatePath("/proformas");
    revalidatePath("/invoices");
    return { ok: true, data: { id: invoiceId, number } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Copies any quotation, proforma, or invoice into a price-free Delivery Challan.
 * Does NOT lock or modify the source document's `convertedToId`.
 */
export async function createDeliveryChallan(
  sourceId: number,
): Promise<ActionResult<{ id: number; number: string }>> {
  const authErr = await requireAuthAction();
  if (authErr) return authErr;

  const source = await getDocument(sourceId);
  if (!source) return { ok: false, error: "Source invoice not found." };
  if (source.type !== "invoice") {
    return {
      ok: false,
      error: "Delivery challans can only be generated from invoices.",
    };
  }
  if (source.challanId) {
    return {
      ok: false,
      error: "Challan already generated for this invoice.",
    };
  }

  const now = new Date();

  try {
    const { id: challanId, number } = await insertWithNextNumber("challan", {
      type: "challan",
      status: "draft",
      customerId: source.customerId,
      customerSnapshot: source.customerSnapshot,
      currency: "INR",
      machineRef: source.machineRef,
      issueDate: now,
      dueDate: null,
      validUntil: null,
      taxMode: source.taxMode,
      exportScheme: null,
      exportLutNumber: null,
      exportLutDate: null,
      portOfLoading: source.portOfLoading,
      portOfDischarge: source.portOfDischarge,
      incoterms: source.incoterms,
      modeOfShipment: source.modeOfShipment,
      countryOfOrigin: source.countryOfOrigin,
      totalPackages: source.totalPackages,
      netWeight: source.netWeight,
      grossWeight: source.grossWeight,
      challanReason: "Supply of Goods (Delivery)",
      transporterName: null,
      vehicleNumber: null,
      lrNumber: null,
      discountPercent: "0.00",
      shipping: "0.00",
      actualShippingCost: "0.00",
      otherExpenses: "0.00",
      inputGst: "0.00",
      exchangeRate: "1.0000",
      customTaxes: "[]",
      notes: source.notes,
      poNumber: source.poNumber || source.number,
      companyPhone: source.companyPhone,
      subtotal: "0.00",
      discountAmount: "0.00",
      taxableValue: "0.00",
      cgst: "0.00",
      sgst: "0.00",
      igst: "0.00",
      customTaxTotal: "0.00",
      roundOff: "0.00",
      total: "0.00",
      updatedAt: now,
    });

    if (source.items.length) {
      await db.insert(lineItems).values(
        source.items.map((i) => ({
          documentId: challanId,
          productId: i.productId,
          position: i.position,
          section: i.section,
          name: i.name,
          description: i.description,
          remark: i.remark,
          hsn: i.hsn,
          unit: i.unit,
          quantity: i.quantity,
          rate: "0.00",
          costPrice: "0.00",
          discountPercent: "0.00",
          gstRate: "0.00",
          lineSubtotal: "0.00",
          lineTaxable: "0.00",
          lineTax: "0.00",
          lineTotal: "0.00",
        })),
      );
    }

    await db
      .update(documents)
      .set({ challanId })
      .where(eq(documents.id, sourceId));

    revalidatePath("/");
    revalidatePath("/invoices");
    revalidatePath("/challans");
    revalidatePath(`/documents/${sourceId}`);
    return { ok: true, data: { id: challanId, number } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function updateDocumentStatus(
  id: number,
  status:
    | "draft"
    | "sent"
    | "accepted"
    | "rejected"
    | "paid"
    | "dispatched"
    | "delivered"
    | "cancelled",
): Promise<ActionResult> {
  const authErr = await requireAuthAction();
  if (authErr) return authErr;

  try {
    await db
      .update(documents)
      .set({ status, updatedAt: new Date() })
      .where(eq(documents.id, id));
    revalidatePath("/");
    revalidatePath("/analytics");
    revalidatePath("/quotations");
    revalidatePath("/proformas");
    revalidatePath("/invoices");
    revalidatePath("/challans");
    revalidatePath(`/documents/${id}`);
    return { ok: true, data: undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteDocument(id: number): Promise<ActionResult> {
  const authErr = await requireAuthAction();
  if (authErr) return authErr;

  try {
    // If deleting a delivery challan, unlink it from its parent invoice
    // so a fresh challan can be generated if needed.
    await db
      .update(documents)
      .set({ challanId: null })
      .where(eq(documents.challanId, id));
    await db.delete(documents).where(eq(documents.id, id));
    revalidatePath("/");
    revalidatePath("/analytics");
    revalidatePath("/quotations");
    revalidatePath("/proformas");
    revalidatePath("/invoices");
    revalidatePath("/challans");
    return { ok: true, data: undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export interface CurrencyTotals {
  currency: string;
  invoiced: number;
  paid: number;
  outstanding: number;
  quoted: number;
  proforma: number;
}

export async function dashboardStats(): Promise<{
  byCurrency: CurrencyTotals[];
  quotationCount: number;
  proformaCount: number;
  invoiceCount: number;
  challanCount: number;
  exportCount: number;
}> {
  if (!(await isAuthenticated())) throw new Error("Unauthorized");
  const rows = await db
    .select({
      type: documents.type,
      status: documents.status,
      total: documents.total,
      currency: documents.currency,
      taxMode: documents.taxMode,
    })
    .from(documents);

  const map = new Map<string, CurrencyTotals>();

  for (const r of rows) {
    if (r.type === "challan") continue;

    const bucket =
      map.get(r.currency) ??
      {
        currency: r.currency,
        invoiced: 0,
        paid: 0,
        outstanding: 0,
        quoted: 0,
        proforma: 0,
      };

    const amount = Math.round(
      Number(r.total) * 10 ** getCurrency(r.currency).decimals,
    );

    if (r.type === "quotation") {
      bucket.quoted += amount;
    } else if (r.type === "proforma") {
      bucket.proforma += amount;
    } else if (r.status !== "cancelled") {
      bucket.invoiced += amount;
      if (r.status === "paid") bucket.paid += amount;
      else bucket.outstanding += amount;
    }

    map.set(r.currency, bucket);
  }

  return {
    byCurrency: [...map.values()].sort((a, b) => b.invoiced - a.invoiced),
    quotationCount: rows.filter((r) => r.type === "quotation").length,
    proformaCount: rows.filter((r) => r.type === "proforma").length,
    invoiceCount: rows.filter((r) => r.type === "invoice").length,
    challanCount: rows.filter((r) => r.type === "challan").length,
    exportCount: rows.filter((r) => r.type !== "challan" && r.taxMode === "export").length,
  };
}

export interface ChallanSourceDoc {
  id: number;
  type: "quotation" | "invoice" | "proforma";
  number: string;
  issueDate: string;
  customerId: number;
  customerName: string;
  machineRef: string | null;
  poNumber: string | null;
  totalPackages: string | null;
  netWeight: string | null;
  grossWeight: string | null;
  notes: string | null;
  companyPhone: string | null;
  items: {
    productId: number | null;
    section: string | null;
    name: string;
    description: string | null;
    remark: string | null;
    hsn: string | null;
    unit: string;
    quantity: string;
  }[];
}

/**
 * Lists existing invoices, proformas, and quotations with their line items
 * so a Delivery Challan can be pre-filled in one click without re-typing.
 */
export async function listSourceDocumentsForChallan(): Promise<
  ChallanSourceDoc[]
> {
  if (!(await isAuthenticated())) throw new Error("Unauthorized");

  const [docRows, itemRows] = await Promise.all([
    db
      .select({
        id: documents.id,
        type: documents.type,
        number: documents.number,
        issueDate: documents.issueDate,
        customerId: documents.customerId,
        customerName: customers.name,
        machineRef: documents.machineRef,
        poNumber: documents.poNumber,
        totalPackages: documents.totalPackages,
        netWeight: documents.netWeight,
        grossWeight: documents.grossWeight,
        notes: documents.notes,
        companyPhone: documents.companyPhone,
      })
      .from(documents)
      .innerJoin(customers, eq(documents.customerId, customers.id))
      .where(ne(documents.type, "challan"))
      .orderBy(desc(documents.issueDate), desc(documents.id))
      .limit(150),
    db
      .select({
        documentId: lineItems.documentId,
        productId: lineItems.productId,
        position: lineItems.position,
        section: lineItems.section,
        name: lineItems.name,
        description: lineItems.description,
        remark: lineItems.remark,
        hsn: lineItems.hsn,
        unit: lineItems.unit,
        quantity: lineItems.quantity,
      })
      .from(lineItems)
      .orderBy(lineItems.position),
  ]);

  const itemsByDoc = new Map<number, ChallanSourceDoc["items"]>();
  for (const i of itemRows) {
    const entry = {
      productId: i.productId,
      section: i.section,
      name: i.name,
      description: i.description,
      remark: i.remark,
      hsn: i.hsn,
      unit: i.unit,
      quantity: i.quantity,
    };
    const list = itemsByDoc.get(i.documentId);
    if (list) list.push(entry);
    else itemsByDoc.set(i.documentId, [entry]);
  }

  return docRows.map((d) => ({
    ...d,
    type: d.type as "quotation" | "invoice" | "proforma",
    issueDate: d.issueDate.toISOString().slice(0, 10),
    items: itemsByDoc.get(d.id) ?? [],
  }));
}

/**
 * Fetches documents with their customer names and line items for the
 * `/analytics` control center. Strictly authenticated.
 */
export async function getAnalyticsData(): Promise<AnalyticsDocInput[]> {
  if (!(await isAuthenticated())) throw new Error("Unauthorized");

  const [docRows, itemRows] = await Promise.all([
    db
      .select({
        id: documents.id,
        type: documents.type,
        status: documents.status,
        number: documents.number,
        customerId: documents.customerId,
        customerName: customers.name,
        issueDate: documents.issueDate,
        dueDate: documents.dueDate,
        taxMode: documents.taxMode,
        currency: documents.currency,
        exchangeRate: documents.exchangeRate,
        exportScheme: documents.exportScheme,
        modeOfShipment: documents.modeOfShipment,
        incoterms: documents.incoterms,
        portOfLoading: documents.portOfLoading,
        portOfDischarge: documents.portOfDischarge,
        subtotal: documents.subtotal,
        discountAmount: documents.discountAmount,
        shipping: documents.shipping,
        taxableValue: documents.taxableValue,
        cgst: documents.cgst,
        sgst: documents.sgst,
        igst: documents.igst,
        customTaxTotal: documents.customTaxTotal,
        total: documents.total,
        actualShippingCost: documents.actualShippingCost,
        otherExpenses: documents.otherExpenses,
        inputGst: documents.inputGst,
        convertedToId: documents.convertedToId,
      })
      .from(documents)
      .innerJoin(customers, eq(documents.customerId, customers.id))
      .where(ne(documents.type, "challan"))
      .orderBy(desc(documents.issueDate), desc(documents.id)),
    db
      .select({
        id: lineItems.id,
        documentId: lineItems.documentId,
        productId: lineItems.productId,
        name: lineItems.name,
        hsn: lineItems.hsn,
        unit: lineItems.unit,
        quantity: lineItems.quantity,
        rate: lineItems.rate,
        costPrice: lineItems.costPrice,
        gstRate: lineItems.gstRate,
        lineSubtotal: lineItems.lineSubtotal,
        lineTaxable: lineItems.lineTaxable,
        lineTax: lineItems.lineTax,
        lineTotal: lineItems.lineTotal,
      })
      .from(lineItems),
  ]);

  const itemsByDoc = new Map<number, AnalyticsDocInput["items"]>();
  for (const item of itemRows) {
    const list = itemsByDoc.get(item.documentId);
    if (list) list.push(item);
    else itemsByDoc.set(item.documentId, [item]);
  }

  return docRows.map((d) => ({
    ...d,
    type: d.type as "quotation" | "invoice" | "proforma",
    issueDate: d.issueDate.toISOString(),
    dueDate: d.dueDate ? d.dueDate.toISOString() : null,
    items: itemsByDoc.get(d.id) ?? [],
  }));
}

function firstError(flat: {
  formErrors: string[];
  fieldErrors: Record<string, string[] | undefined>;
}): string {
  if (flat.formErrors.length) return flat.formErrors[0];
  for (const messages of Object.values(flat.fieldErrors)) {
    if (messages?.length) return messages[0];
  }
  return "Please check the form and try again.";
}
