/**
 * Pure financial analytics engine for QuoteHub.
 *
 * Computes Profit & Loss, GST / HSN summaries, Shipping P&L,
 * Customer & Product profitability, Receivables Aging, and Sales Funnel.
 *
 * Conventions:
 * - All internal cost fields (`costPrice`, `actualShippingCost`,
 *   `otherExpenses`, `inputGst`) are denominated in INR (₹), since KGIS
 *   purchases goods and pays logistics/CHA in INR.
 * - Document revenue/tax/billed-shipping are stored in the document's
 *   currency and normalized to INR via `exchangeRate` (1 for INR).
 * - All returned monetary amounts in AnalyticsSummary are integer paise
 *   (INR minor units), ready for `formatMoney(paise, INR)`.
 * - Division-by-zero is guarded everywhere; NaN/Infinity cannot occur.
 */

import { roundHalfAwayFromZero } from "./money";

export type AnalyticsDocType = "quotation" | "invoice" | "proforma";
export type AnalyticsTaxMode = "cgst_sgst" | "igst" | "export";

export interface AnalyticsLineInput {
  id?: number;
  documentId: number;
  productId: number | null;
  name: string;
  hsn: string | null;
  unit: string;
  quantity: number | string;
  rate: number | string;
  costPrice: number | string;
  gstRate: number | string;
  lineSubtotal: number | string;
  lineTaxable: number | string;
  lineTax: number | string;
  lineTotal: number | string;
}

export interface AnalyticsDocInput {
  id: number;
  type: AnalyticsDocType;
  status: string;
  number: string;
  customerId: number;
  customerName: string;
  issueDate: Date | string;
  dueDate: Date | string | null;
  taxMode: string;
  currency: string;
  exchangeRate: number | string;
  exportScheme: string | null;
  modeOfShipment: string | null;
  incoterms: string | null;
  portOfLoading: string | null;
  portOfDischarge: string | null;
  subtotal: number | string;
  discountAmount: number | string;
  shipping: number | string;
  taxableValue: number | string;
  cgst: number | string;
  sgst: number | string;
  igst: number | string;
  customTaxTotal: number | string;
  total: number | string;
  actualShippingCost: number | string;
  otherExpenses: number | string;
  inputGst: number | string;
  convertedToId: number | null;
  items: AnalyticsLineInput[];
}

export interface DocumentProfitResult {
  /** Revenue excluding GST/custom taxes, in INR paise. */
  revenueInr: number;
  /** Subtotal minus discount (items only), in INR paise. */
  itemRevenueInr: number;
  /** Billed shipping/freight, in INR paise. */
  billedShippingInr: number;
  /** Grand total including taxes, in INR paise. */
  grandTotalInr: number;
  /** Sum of qty * costPrice, in INR paise. */
  cogsInr: number;
  /** Actual shipping paid, in INR paise. */
  actualShippingInr: number;
  /** Other internal expenses (packing, CHA, bank), in INR paise. */
  otherExpensesInr: number;
  /** Total internal cost = COGS + actualShipping + otherExpenses, in INR paise. */
  totalCostInr: number;
  /** Item revenue - COGS, in INR paise. */
  grossProfitInr: number;
  /** Gross profit / item revenue * 100 (0 when itemRevenue is 0). */
  grossMarginPct: number;
  /** Billed shipping - actual shipping, in INR paise. */
  shippingPnlInr: number;
  /** Revenue (excl. tax) - totalCost, in INR paise. */
  netProfitInr: number;
  /** Net profit / revenue * 100 (0 when revenue is 0). */
  netMarginPct: number;
  /** Output GST (CGST + SGST + IGST), in INR paise. */
  outputGstInr: number;
  /** Input GST (ITC), in INR paise. */
  inputGstInr: number;
  /** Output GST - Input GST, in INR paise. */
  netGstPayableInr: number;
  /** True if any internal cost (COGS, actual shipping, or other expenses) was entered. */
  hasCostData: boolean;
  /** True if document is non-INR and exchangeRate is still <= 1. */
  needsExchangeRate: boolean;
}

export type DatePreset =
  | "this_month"
  | "last_month"
  | "q1"
  | "q2"
  | "q3"
  | "q4"
  | "current_fy"
  | "previous_fy"
  | "all_time"
  | "custom";

export interface AnalyticsFilter {
  startDate: string | null; // yyyy-mm-dd inclusive
  endDate: string | null; // yyyy-mm-dd inclusive
  scope: "all" | "domestic" | "export";
  docType: "invoice" | "proforma" | "quotation" | "all";
  currency: string; // "ALL" or ISO code
  includeCancelled?: boolean;
}

export interface MonthlyTrendRow {
  month: string; // YYYY-MM
  label: string; // e.g. "Apr 26"
  revenueInr: number;
  totalCostInr: number;
  netProfitInr: number;
  outputGstInr: number;
  billedShippingInr: number;
  actualShippingInr: number;
  docCount: number;
}

export interface HsnGstRollupRow {
  hsn: string;
  gstRate: number;
  totalQty: number;
  taxableInr: number;
  cgstInr: number;
  sgstInr: number;
  igstInr: number;
  totalTaxInr: number;
}

export interface ShippingBreakdownRow {
  key: string;
  count: number;
  billedInr: number;
  actualInr: number;
  pnlInr: number;
}

export interface CustomerInsightRow {
  customerId: number;
  customerName: string;
  docCount: number;
  revenueInr: number;
  cogsInr: number;
  netProfitInr: number;
  netMarginPct: number;
  outstandingInr: number;
  hasCostData: boolean;
}

export interface ProductInsightRow {
  key: string;
  name: string;
  hsn: string;
  unit: string;
  totalQty: number;
  revenueInr: number;
  cogsInr: number;
  grossProfitInr: number;
  grossMarginPct: number;
  avgRateInr: number;
  avgCostInr: number;
  hasCostData: boolean;
}

export type AgingBucketKey = "not_due" | "1_30" | "31_60" | "60_plus";

export interface AgingInvoiceRow {
  id: number;
  number: string;
  customerName: string;
  issueDate: string;
  dueDate: string | null;
  daysOverdue: number;
  bucket: AgingBucketKey;
  amountInr: number;
  status: string;
}

export interface DocumentAnalyticsRow {
  id: number;
  type: AnalyticsDocType;
  number: string;
  status: string;
  customerName: string;
  issueDate: string;
  taxMode: string;
  currency: string;
  exchangeRate: number;
  profit: DocumentProfitResult;
}

export interface AnalyticsSummary {
  docCount: number;
  docsWithCostCount: number;
  exportMissingFxCount: number;

  // P&L (INR paise)
  revenueInr: number;
  itemRevenueInr: number;
  grandTotalInr: number;
  cogsInr: number;
  billedShippingInr: number;
  actualShippingInr: number;
  shippingPnlInr: number;
  freightToSalesPct: number;
  otherExpensesInr: number;
  totalCostInr: number;
  grossProfitInr: number;
  grossMarginPct: number;
  netProfitInr: number;
  netMarginPct: number;

  // Tax / GST (INR paise)
  cgstInr: number;
  sgstInr: number;
  igstInr: number;
  outputGstInr: number;
  inputGstInr: number;
  netGstPayableInr: number;
  customTaxInr: number;
  exportLutRevenueInr: number;
  exportPaidRevenueInr: number;

  // Receivables (INR paise)
  paidInr: number;
  outstandingInr: number;
  overdueInr: number;
  overdueCount: number;
  agingBuckets: Record<AgingBucketKey, { count: number; amountInr: number }>;
  agingInvoices: AgingInvoiceRow[];

  // Funnel (across all non-cancelled documents in date/scope/currency range)
  funnel: {
    quotationsCount: number;
    quotationsValueInr: number;
    convertedQuotationsCount: number;
    quoteConversionPct: number;
    proformasCount: number;
    proformasValueInr: number;
    invoicesCount: number;
    invoicesValueInr: number;
  };

  // Breakdowns
  monthly: MonthlyTrendRow[];
  hsnSummary: HsnGstRollupRow[];
  shippingByMode: ShippingBreakdownRow[];
  shippingByIncoterms: ShippingBreakdownRow[];
  shippingByScope: ShippingBreakdownRow[];
  shippingLeakages: DocumentAnalyticsRow[];
  customers: CustomerInsightRow[];
  products: ProductInsightRow[];
  documents: DocumentAnalyticsRow[];
}

function safeNum(v: number | string | null | undefined, fallback = 0): number {
  if (v === null || v === undefined || v === "") return fallback;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function toPaise(inrMajor: number): number {
  if (!Number.isFinite(inrMajor)) return 0;
  return roundHalfAwayFromZero(inrMajor * 100);
}

export function safePercent(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) {
    return 0;
  }
  return Math.round(((part / whole) * 100) * 10) / 10;
}

function toISODate(d: Date | string): string {
  if (typeof d === "string") {
    return d.slice(0, 10);
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Returns Indian Financial Year (Apr 1 - Mar 31) start year for a given date.
 * E.g. 2026-02-15 -> FY 2025 (FY 2025-26), 2026-04-01 -> FY 2026 (FY 2026-27).
 */
export function getIndianFyStartYear(referenceDate: Date = new Date()): number {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth(); // 0-indexed: 0=Jan, 3=Apr
  return month >= 3 ? year : year - 1;
}

export function getDateRangePreset(
  preset: Exclude<DatePreset, "custom">,
  now: Date = new Date(),
): { startDate: string | null; endDate: string | null; label: string } {
  const fyStart = getIndianFyStartYear(now);
  const fyLabel = `FY ${fyStart}-${String(fyStart + 1).slice(-2)}`;
  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDay = (year: number, month1Based: number) =>
    new Date(year, month1Based, 0).getDate();

  switch (preset) {
    case "this_month": {
      const y = now.getFullYear();
      const m = now.getMonth() + 1;
      return {
        startDate: `${y}-${pad(m)}-01`,
        endDate: `${y}-${pad(m)}-${pad(lastDay(y, m))}`,
        label: "This Month",
      };
    }
    case "last_month": {
      const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      return {
        startDate: `${y}-${pad(m)}-01`,
        endDate: `${y}-${pad(m)}-${pad(lastDay(y, m))}`,
        label: "Last Month",
      };
    }
    case "q1":
      return {
        startDate: `${fyStart}-04-01`,
        endDate: `${fyStart}-06-30`,
        label: `Q1 ${fyLabel} (Apr–Jun)`,
      };
    case "q2":
      return {
        startDate: `${fyStart}-07-01`,
        endDate: `${fyStart}-09-30`,
        label: `Q2 ${fyLabel} (Jul–Sep)`,
      };
    case "q3":
      return {
        startDate: `${fyStart}-10-01`,
        endDate: `${fyStart}-12-31`,
        label: `Q3 ${fyLabel} (Oct–Dec)`,
      };
    case "q4":
      return {
        startDate: `${fyStart + 1}-01-01`,
        endDate: `${fyStart + 1}-03-31`,
        label: `Q4 ${fyLabel} (Jan–Mar)`,
      };
    case "current_fy":
      return {
        startDate: `${fyStart}-04-01`,
        endDate: `${fyStart + 1}-03-31`,
        label: fyLabel,
      };
    case "previous_fy": {
      const prev = fyStart - 1;
      return {
        startDate: `${prev}-04-01`,
        endDate: `${prev + 1}-03-31`,
        label: `FY ${prev}-${String(prev + 1).slice(-2)}`,
      };
    }
    case "all_time":
      return {
        startDate: null,
        endDate: null,
        label: "All Time",
      };
  }
}

/**
 * Computes P&L, shipping margin, and net GST for a single document.
 * Safe to call live inside the Document Editor or Viewer.
 */
export function computeDocumentProfit(input: {
  currency: string;
  exchangeRate: number | string;
  subtotal: number | string;
  discountAmount: number | string;
  shipping: number | string;
  taxableValue: number | string;
  cgst: number | string;
  sgst: number | string;
  igst: number | string;
  total: number | string;
  actualShippingCost: number | string;
  otherExpenses: number | string;
  inputGst: number | string;
  items: { quantity: number | string; costPrice: number | string }[];
}): DocumentProfitResult {
  const isInr = (input.currency || "INR").toUpperCase() === "INR";
  const rawFx = safeNum(input.exchangeRate, 1);
  const fx = isInr ? 1 : rawFx > 0 ? rawFx : 1;
  const needsExchangeRate = !isInr && rawFx <= 1;

  const subtotalDoc = safeNum(input.subtotal);
  const discountDoc = safeNum(input.discountAmount);
  const shippingDoc = safeNum(input.shipping);
  const taxableDoc = safeNum(input.taxableValue);
  const cgstDoc = safeNum(input.cgst);
  const sgstDoc = safeNum(input.sgst);
  const igstDoc = safeNum(input.igst);
  const totalDoc = safeNum(input.total);

  const revenueInr = toPaise(taxableDoc * fx);
  const itemRevenueInr = toPaise(Math.max(0, subtotalDoc - discountDoc) * fx);
  const billedShippingInr = toPaise(shippingDoc * fx);
  const grandTotalInr = toPaise(totalDoc * fx);

  let cogsMajor = 0;
  for (const item of input.items) {
    const qty = safeNum(item.quantity);
    const cost = safeNum(item.costPrice);
    if (qty > 0 && cost > 0) {
      cogsMajor += qty * cost;
    }
  }
  const cogsInr = toPaise(cogsMajor);
  const actualShippingInr = toPaise(Math.max(0, safeNum(input.actualShippingCost)));
  const otherExpensesInr = toPaise(Math.max(0, safeNum(input.otherExpenses)));
  const totalCostInr = cogsInr + actualShippingInr + otherExpensesInr;

  const grossProfitInr = itemRevenueInr - cogsInr;
  const grossMarginPct = safePercent(grossProfitInr, itemRevenueInr);

  const shippingPnlInr = billedShippingInr - actualShippingInr;
  const netProfitInr = revenueInr - totalCostInr;
  const netMarginPct = safePercent(netProfitInr, revenueInr);

  const outputGstInr = toPaise((cgstDoc + sgstDoc + igstDoc) * fx);
  const inputGstInr = toPaise(Math.max(0, safeNum(input.inputGst)));
  const netGstPayableInr = outputGstInr - inputGstInr;

  const hasCostData =
    cogsInr > 0 || actualShippingInr > 0 || otherExpensesInr > 0;

  return {
    revenueInr,
    itemRevenueInr,
    billedShippingInr,
    grandTotalInr,
    cogsInr,
    actualShippingInr,
    otherExpensesInr,
    totalCostInr,
    grossProfitInr,
    grossMarginPct,
    shippingPnlInr,
    netProfitInr,
    netMarginPct,
    outputGstInr,
    inputGstInr,
    netGstPayableInr,
    hasCostData,
    needsExchangeRate,
  };
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split("-");
  const idx = Number(m) - 1;
  if (!y || idx < 0 || idx > 11) return ym;
  return `${MONTH_NAMES[idx]} ${y.slice(-2)}`;
}

function daysBetweenISO(fromISO: string, toISO: string): number {
  const a = new Date(`${fromISO}T00:00:00Z`).getTime();
  const b = new Date(`${toISO}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / (24 * 60 * 60 * 1000));
}

export function computeAnalyticsSummary(
  allDocs: AnalyticsDocInput[],
  filter: AnalyticsFilter,
  now: Date = new Date(),
): AnalyticsSummary {
  const todayStr = toISODate(now);

  // Filter for scope, currency, date, and cancelled status (used for Funnel too)
  const baseMatched = allDocs.filter((d) => {
    if (!filter.includeCancelled && d.status === "cancelled") return false;
    if (filter.scope === "domestic" && d.taxMode === "export") return false;
    if (filter.scope === "export" && d.taxMode !== "export") return false;
    if (
      filter.currency !== "ALL" &&
      d.currency.toUpperCase() !== filter.currency.toUpperCase()
    ) {
      return false;
    }
    const iso = toISODate(d.issueDate);
    if (filter.startDate && iso < filter.startDate) return false;
    if (filter.endDate && iso > filter.endDate) return false;
    return true;
  });

  // Funnel across all document types in the filtered date/scope/currency window
  let quotationsCount = 0;
  let quotationsValueInr = 0;
  let convertedQuotationsCount = 0;
  let proformasCount = 0;
  let proformasValueInr = 0;
  let invoicesCount = 0;
  let invoicesValueInr = 0;

  for (const d of baseMatched) {
    const fx =
      d.currency.toUpperCase() === "INR"
        ? 1
        : Math.max(safeNum(d.exchangeRate, 1), 0) || 1;
    const valInr = toPaise(safeNum(d.total) * fx);
    if (d.type === "quotation") {
      quotationsCount++;
      quotationsValueInr += valInr;
      if (d.convertedToId) convertedQuotationsCount++;
    } else if (d.type === "proforma") {
      proformasCount++;
      proformasValueInr += valInr;
    } else if (d.type === "invoice") {
      invoicesCount++;
      invoicesValueInr += valInr;
    }
  }

  // Primary filtered set by docType
  const docs =
    filter.docType === "all"
      ? baseMatched
      : baseMatched.filter((d) => d.type === filter.docType);

  let docsWithCostCount = 0;
  let exportMissingFxCount = 0;
  let revenueInr = 0;
  let itemRevenueInr = 0;
  let grandTotalInr = 0;
  let cogsInr = 0;
  let billedShippingInr = 0;
  let actualShippingInr = 0;
  let otherExpensesInr = 0;
  let cgstInr = 0;
  let sgstInr = 0;
  let igstInr = 0;
  let inputGstInr = 0;
  let customTaxInr = 0;
  let exportLutRevenueInr = 0;
  let exportPaidRevenueInr = 0;

  let paidInr = 0;
  let outstandingInr = 0;
  let overdueInr = 0;
  let overdueCount = 0;

  const agingBuckets: Record<
    AgingBucketKey,
    { count: number; amountInr: number }
  > = {
    not_due: { count: 0, amountInr: 0 },
    "1_30": { count: 0, amountInr: 0 },
    "31_60": { count: 0, amountInr: 0 },
    "60_plus": { count: 0, amountInr: 0 },
  };
  const agingInvoices: AgingInvoiceRow[] = [];

  const monthlyMap = new Map<string, MonthlyTrendRow>();
  const hsnMap = new Map<string, HsnGstRollupRow>();
  const shipModeMap = new Map<string, ShippingBreakdownRow>();
  const shipIncoMap = new Map<string, ShippingBreakdownRow>();
  const shipScopeMap = new Map<string, ShippingBreakdownRow>();
  const customerMap = new Map<number, CustomerInsightRow>();
  const productMap = new Map<string, ProductInsightRow>();

  const docRows: DocumentAnalyticsRow[] = [];
  const shippingLeakages: DocumentAnalyticsRow[] = [];

  function addShippingBucket(
    map: Map<string, ShippingBreakdownRow>,
    key: string,
    billed: number,
    actual: number,
  ) {
    const row = map.get(key) ?? {
      key,
      count: 0,
      billedInr: 0,
      actualInr: 0,
      pnlInr: 0,
    };
    row.count += 1;
    row.billedInr += billed;
    row.actualInr += actual;
    row.pnlInr = row.billedInr - row.actualInr;
    map.set(key, row);
  }

  for (const d of docs) {
    const isInr = d.currency.toUpperCase() === "INR";
    const fx = isInr ? 1 : safeNum(d.exchangeRate, 1) > 0 ? safeNum(d.exchangeRate, 1) : 1;
    const profit = computeDocumentProfit(d);

    if (profit.hasCostData) docsWithCostCount++;
    if (profit.needsExchangeRate) exportMissingFxCount++;

    revenueInr += profit.revenueInr;
    itemRevenueInr += profit.itemRevenueInr;
    grandTotalInr += profit.grandTotalInr;
    cogsInr += profit.cogsInr;
    billedShippingInr += profit.billedShippingInr;
    actualShippingInr += profit.actualShippingInr;
    otherExpensesInr += profit.otherExpensesInr;

    const docCgst = toPaise(safeNum(d.cgst) * fx);
    const docSgst = toPaise(safeNum(d.sgst) * fx);
    const docIgst = toPaise(safeNum(d.igst) * fx);
    const docCustomTax = toPaise(safeNum(d.customTaxTotal) * fx);

    cgstInr += docCgst;
    sgstInr += docSgst;
    igstInr += docIgst;
    inputGstInr += profit.inputGstInr;
    customTaxInr += docCustomTax;

    if (d.taxMode === "export") {
      if (d.exportScheme === "paid") {
        exportPaidRevenueInr += profit.revenueInr;
      } else {
        exportLutRevenueInr += profit.revenueInr;
      }
    }

    const issueISO = toISODate(d.issueDate);
    const docRow: DocumentAnalyticsRow = {
      id: d.id,
      type: d.type,
      number: d.number,
      status: d.status,
      customerName: d.customerName,
      issueDate: issueISO,
      taxMode: d.taxMode,
      currency: d.currency,
      exchangeRate: fx,
      profit,
    };
    docRows.push(docRow);

    if (profit.actualShippingInr > profit.billedShippingInr) {
      shippingLeakages.push(docRow);
    }

    // Receivables (meaningful for invoices, or all non-cancelled if selected)
    if (d.type === "invoice" && d.status !== "cancelled") {
      if (d.status === "paid") {
        paidInr += profit.grandTotalInr;
      } else {
        outstandingInr += profit.grandTotalInr;
        const dueISO = d.dueDate ? toISODate(d.dueDate) : null;
        const daysOverdue = dueISO ? daysBetweenISO(dueISO, todayStr) : 0;
        let bucket: AgingBucketKey = "not_due";
        if (daysOverdue > 60) bucket = "60_plus";
        else if (daysOverdue > 30) bucket = "31_60";
        else if (daysOverdue > 0) bucket = "1_30";

        if (daysOverdue > 0) {
          overdueInr += profit.grandTotalInr;
          overdueCount++;
        }
        agingBuckets[bucket].count += 1;
        agingBuckets[bucket].amountInr += profit.grandTotalInr;
        agingInvoices.push({
          id: d.id,
          number: d.number,
          customerName: d.customerName,
          issueDate: issueISO,
          dueDate: dueISO,
          daysOverdue: Math.max(0, daysOverdue),
          bucket,
          amountInr: profit.grandTotalInr,
          status: d.status,
        });
      }
    }

    // Monthly bucket
    const ym = issueISO.slice(0, 7);
    const mRow = monthlyMap.get(ym) ?? {
      month: ym,
      label: formatMonthLabel(ym),
      revenueInr: 0,
      totalCostInr: 0,
      netProfitInr: 0,
      outputGstInr: 0,
      billedShippingInr: 0,
      actualShippingInr: 0,
      docCount: 0,
    };
    mRow.revenueInr += profit.revenueInr;
    mRow.totalCostInr += profit.totalCostInr;
    mRow.netProfitInr += profit.netProfitInr;
    mRow.outputGstInr += profit.outputGstInr;
    mRow.billedShippingInr += profit.billedShippingInr;
    mRow.actualShippingInr += profit.actualShippingInr;
    mRow.docCount += 1;
    monthlyMap.set(ym, mRow);

    // Shipping breakdowns
    const scopeLabel = d.taxMode === "export" ? "Export" : "Domestic";
    addShippingBucket(
      shipScopeMap,
      scopeLabel,
      profit.billedShippingInr,
      profit.actualShippingInr,
    );
    if (d.modeOfShipment?.trim()) {
      addShippingBucket(
        shipModeMap,
        d.modeOfShipment.trim(),
        profit.billedShippingInr,
        profit.actualShippingInr,
      );
    } else if (profit.billedShippingInr > 0 || profit.actualShippingInr > 0) {
      addShippingBucket(
        shipModeMap,
        "Unspecified / Standard",
        profit.billedShippingInr,
        profit.actualShippingInr,
      );
    }
    if (d.taxMode === "export") {
      addShippingBucket(
        shipIncoMap,
        d.incoterms?.trim() || "Unspecified",
        profit.billedShippingInr,
        profit.actualShippingInr,
      );
    }

    // Customer rollup
    const cRow = customerMap.get(d.customerId) ?? {
      customerId: d.customerId,
      customerName: d.customerName,
      docCount: 0,
      revenueInr: 0,
      cogsInr: 0,
      netProfitInr: 0,
      netMarginPct: 0,
      outstandingInr: 0,
      hasCostData: false,
    };
    cRow.docCount += 1;
    cRow.revenueInr += profit.revenueInr;
    cRow.cogsInr += profit.cogsInr;
    cRow.netProfitInr += profit.netProfitInr;
    cRow.netMarginPct = safePercent(cRow.netProfitInr, cRow.revenueInr);
    if (d.type === "invoice" && d.status !== "paid" && d.status !== "cancelled") {
      cRow.outstandingInr += profit.grandTotalInr;
    }
    if (profit.hasCostData) cRow.hasCostData = true;
    customerMap.set(d.customerId, cRow);

    // Line-item HSN & Product rollups
    for (const item of d.items) {
      const hsn = (item.hsn ?? "").trim() || "—";
      const gstRate = d.taxMode === "export" ? 0 : safeNum(item.gstRate);
      const qty = safeNum(item.quantity);
      const lineTaxableInr = toPaise(safeNum(item.lineTaxable) * fx);
      const lineTaxInr = toPaise(safeNum(item.lineTax) * fx);

      let lineCgst = 0;
      let lineSgst = 0;
      let lineIgst = 0;
      if (d.taxMode === "igst") {
        lineIgst = lineTaxInr;
      } else if (d.taxMode === "cgst_sgst") {
        lineSgst = Math.trunc(lineTaxInr / 2);
        lineCgst = lineTaxInr - lineSgst;
      }

      const hsnKey = `${hsn}::${gstRate}`;
      const hRow = hsnMap.get(hsnKey) ?? {
        hsn,
        gstRate,
        totalQty: 0,
        taxableInr: 0,
        cgstInr: 0,
        sgstInr: 0,
        igstInr: 0,
        totalTaxInr: 0,
      };
      hRow.totalQty = Math.round((hRow.totalQty + qty) * 1000) / 1000;
      hRow.taxableInr += lineTaxableInr;
      hRow.cgstInr += lineCgst;
      hRow.sgstInr += lineSgst;
      hRow.igstInr += lineIgst;
      hRow.totalTaxInr += lineTaxInr;
      hsnMap.set(hsnKey, hRow);

      // Product rollup (grouped by productId if linked, else normalized name)
      const pKey = item.productId
        ? `pid:${item.productId}`
        : `name:${item.name.trim().toLowerCase()}`;
      const lineCostInr = toPaise(qty * safeNum(item.costPrice));
      const pRow = productMap.get(pKey) ?? {
        key: pKey,
        name: item.name.trim(),
        hsn,
        unit: item.unit || "Nos",
        totalQty: 0,
        revenueInr: 0,
        cogsInr: 0,
        grossProfitInr: 0,
        grossMarginPct: 0,
        avgRateInr: 0,
        avgCostInr: 0,
        hasCostData: false,
      };
      pRow.totalQty = Math.round((pRow.totalQty + qty) * 1000) / 1000;
      pRow.revenueInr += lineTaxableInr;
      pRow.cogsInr += lineCostInr;
      pRow.grossProfitInr = pRow.revenueInr - pRow.cogsInr;
      pRow.grossMarginPct = safePercent(pRow.grossProfitInr, pRow.revenueInr);
      pRow.avgRateInr =
        pRow.totalQty > 0
          ? roundHalfAwayFromZero(pRow.revenueInr / pRow.totalQty)
          : 0;
      pRow.avgCostInr =
        pRow.totalQty > 0
          ? roundHalfAwayFromZero(pRow.cogsInr / pRow.totalQty)
          : 0;
      if (lineCostInr > 0) pRow.hasCostData = true;
      productMap.set(pKey, pRow);
    }
  }

  const totalCostInr = cogsInr + actualShippingInr + otherExpensesInr;
  const grossProfitInr = itemRevenueInr - cogsInr;
  const grossMarginPct = safePercent(grossProfitInr, itemRevenueInr);
  const netProfitInr = revenueInr - totalCostInr;
  const netMarginPct = safePercent(netProfitInr, revenueInr);
  const shippingPnlInr = billedShippingInr - actualShippingInr;
  const freightToSalesPct = safePercent(actualShippingInr, revenueInr);
  const outputGstInr = cgstInr + sgstInr + igstInr;
  const netGstPayableInr = outputGstInr - inputGstInr;

  return {
    docCount: docs.length,
    docsWithCostCount,
    exportMissingFxCount,

    revenueInr,
    itemRevenueInr,
    grandTotalInr,
    cogsInr,
    billedShippingInr,
    actualShippingInr,
    shippingPnlInr,
    freightToSalesPct,
    otherExpensesInr,
    totalCostInr,
    grossProfitInr,
    grossMarginPct,
    netProfitInr,
    netMarginPct,

    cgstInr,
    sgstInr,
    igstInr,
    outputGstInr,
    inputGstInr,
    netGstPayableInr,
    customTaxInr,
    exportLutRevenueInr,
    exportPaidRevenueInr,

    paidInr,
    outstandingInr,
    overdueInr,
    overdueCount,
    agingBuckets,
    agingInvoices: agingInvoices.sort((a, b) => b.daysOverdue - a.daysOverdue),

    funnel: {
      quotationsCount,
      quotationsValueInr,
      convertedQuotationsCount,
      quoteConversionPct: safePercent(convertedQuotationsCount, quotationsCount),
      proformasCount,
      proformasValueInr,
      invoicesCount,
      invoicesValueInr,
    },

    monthly: [...monthlyMap.values()].sort((a, b) =>
      a.month.localeCompare(b.month),
    ),
    hsnSummary: [...hsnMap.values()].sort(
      (a, b) => b.taxableInr - a.taxableInr || a.hsn.localeCompare(b.hsn),
    ),
    shippingByMode: [...shipModeMap.values()].sort(
      (a, b) => b.actualInr - a.actualInr,
    ),
    shippingByIncoterms: [...shipIncoMap.values()].sort(
      (a, b) => b.actualInr - a.actualInr,
    ),
    shippingByScope: [...shipScopeMap.values()].sort(
      (a, b) => b.actualInr - a.actualInr,
    ),
    shippingLeakages: shippingLeakages.sort(
      (a, b) => a.profit.shippingPnlInr - b.profit.shippingPnlInr,
    ),
    customers: [...customerMap.values()].sort(
      (a, b) => b.revenueInr - a.revenueInr,
    ),
    products: [...productMap.values()].sort(
      (a, b) => b.revenueInr - a.revenueInr,
    ),
    documents: docRows.sort((a, b) => b.issueDate.localeCompare(a.issueDate)),
  };
}

/**
 * RFC-4180 CSV serializer with formula-injection neutralization
 * (prefixes leading =, +, -, @ with a single quote for Excel safety).
 */
export function buildCsv(
  headers: string[],
  rows: (string | number | null | undefined)[][],
): string {
  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return "";
    let s = String(val);
    if (/^[=+\-@]/.test(s)) {
      s = `'${s}`;
    }
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  return [
    headers.map(escapeCell).join(","),
    ...rows.map((r) => r.map(escapeCell).join(",")),
  ].join("\r\n");
}
