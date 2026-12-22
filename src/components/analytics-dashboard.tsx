"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  buildCsv,
  computeAnalyticsSummary,
  getDateRangePreset,
  type AnalyticsDocInput,
  type AnalyticsFilter,
  type DatePreset,
  type DocumentAnalyticsRow,
  type MonthlyTrendRow,
} from "@/lib/analytics";
import { formatMoney, formatQty } from "@/lib/money";
import { getCurrency } from "@/lib/currency";
import { StatusBadge } from "@/components/status-badge";
import { Button, Drawer, Select, TextInput } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";

const INR = getCurrency("INR");
const fmtInr = (paise: number) => formatMoney(paise, INR);
const paiseToDecimal = (paise: number) => (paise / 100).toFixed(2);

type TabKey = "profit" | "tax" | "shipping" | "business";

const PRESETS: { value: Exclude<DatePreset, "custom">; label: string }[] = [
  { value: "current_fy", label: "Current FY" },
  { value: "this_month", label: "This Month" },
  { value: "last_month", label: "Last Month" },
  { value: "q1", label: "Q1 (Apr–Jun)" },
  { value: "q2", label: "Q2 (Jul–Sep)" },
  { value: "q3", label: "Q3 (Oct–Dec)" },
  { value: "q4", label: "Q4 (Jan–Mar)" },
  { value: "previous_fy", label: "Previous FY" },
  { value: "all_time", label: "All Time" },
];

function downloadCsv(filename: string, csvText: string) {
  const blob = new Blob(["\uFEFF" + csvText], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function MarginBadge({
  pct,
  hasCostData,
}: {
  pct: number;
  hasCostData: boolean;
}) {
  if (!hasCostData) {
    return (
      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
        No cost
      </span>
    );
  }
  const tone =
    pct >= 20
      ? "bg-emerald-50 text-emerald-700"
      : pct >= 10
        ? "bg-amber-50 text-amber-700"
        : "bg-red-50 text-red-700";
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${tone}`}>
      {pct}%
    </span>
  );
}

function KpiCard({
  label,
  value,
  sub,
  tone = "text-slate-900",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className={`mt-1.5 text-xl font-semibold ${tone}`}>{value}</div>
      {sub ? <div className="mt-1 text-xs text-slate-500">{sub}</div> : null}
    </div>
  );
}

/** Zero-dependency responsive SVG bar chart for Monthly Revenue / Cost / Profit. */
function MonthlyTrendChart({ rows }: { rows: MonthlyTrendRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        No monthly data for the selected filters.
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...rows.map((r) =>
      Math.max(r.revenueInr, r.totalCostInr, Math.abs(r.netProfitInr)),
    ),
  );

  const chartHeight = 180;
  const barGroupWidth = 72;
  const chartWidth = Math.max(520, rows.length * barGroupWidth + 40);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          Monthly Revenue, Cost &amp; Net Profit (INR)
        </h2>
        <div className="flex items-center gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-slate-800" />
            Revenue
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500" />
            Total Cost
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-emerald-600" />
            Net Profit
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight + 36}`}
          className="h-56 w-full min-w-[520px]"
          role="img"
          aria-label="Monthly Revenue, Cost and Net Profit chart"
        >
          {[0.25, 0.5, 0.75, 1].map((frac) => {
            const y = chartHeight - chartHeight * frac + 8;
            return (
              <line
                key={frac}
                x1={10}
                x2={chartWidth - 10}
                y1={y}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
            );
          })}
          <line
            x1={10}
            x2={chartWidth - 10}
            y1={chartHeight + 8}
            y2={chartHeight + 8}
            stroke="#cbd5e1"
          />

          {rows.map((r, idx) => {
            const xBase = 24 + idx * barGroupWidth;
            const revH = Math.max(2, (r.revenueInr / maxVal) * (chartHeight - 8));
            const costH = Math.max(
              r.totalCostInr > 0 ? 2 : 0,
              (r.totalCostInr / maxVal) * (chartHeight - 8),
            );
            const profH = Math.max(
              r.netProfitInr !== 0 ? 2 : 0,
              (Math.abs(r.netProfitInr) / maxVal) * (chartHeight - 8),
            );
            const profitColor = r.netProfitInr < 0 ? "#dc2626" : "#059669";

            return (
              <g key={r.month}>
                <rect
                  x={xBase}
                  y={chartHeight + 8 - revH}
                  width={15}
                  height={revH}
                  rx={2}
                  fill="#1e293b"
                >
                  <title>{`${r.label} Revenue: ${fmtInr(r.revenueInr)}`}</title>
                </rect>
                <rect
                  x={xBase + 18}
                  y={chartHeight + 8 - costH}
                  width={15}
                  height={costH}
                  rx={2}
                  fill="#f59e0b"
                >
                  <title>{`${r.label} Cost: ${fmtInr(r.totalCostInr)}`}</title>
                </rect>
                <rect
                  x={xBase + 36}
                  y={chartHeight + 8 - profH}
                  width={15}
                  height={profH}
                  rx={2}
                  fill={profitColor}
                >
                  <title>{`${r.label} Net Profit: ${fmtInr(r.netProfitInr)}`}</title>
                </rect>
                <text
                  x={xBase + 25}
                  y={chartHeight + 24}
                  textAnchor="middle"
                  fontSize={10}
                  fill="#64748b"
                >
                  {r.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function AnalyticsDashboard({ docs }: { docs: AnalyticsDocInput[] }) {
  const defaultRange = useMemo(() => getDateRangePreset("current_fy"), []);

  const [preset, setPreset] = useState<DatePreset>("current_fy");
  const [startDate, setStartDate] = useState<string>(defaultRange.startDate ?? "");
  const [endDate, setEndDate] = useState<string>(defaultRange.endDate ?? "");
  const [docType, setDocType] = useState<AnalyticsFilter["docType"]>("invoice");
  const [scope, setScope] = useState<AnalyticsFilter["scope"]>("all");
  const [currency, setCurrency] = useState<string>("ALL");
  const [tab, setTab] = useState<TabKey>("profit");
  const [selectedDoc, setSelectedDoc] = useState<DocumentAnalyticsRow | null>(
    null,
  );

  const availableCurrencies = useMemo(() => {
    const set = new Set<string>(["INR"]);
    for (const d of docs) set.add(d.currency.toUpperCase());
    return [...set].sort();
  }, [docs]);

  function applyPreset(next: Exclude<DatePreset, "custom">) {
    setPreset(next);
    const range = getDateRangePreset(next);
    setStartDate(range.startDate ?? "");
    setEndDate(range.endDate ?? "");
  }

  const summary = useMemo(
    () =>
      computeAnalyticsSummary(docs, {
        startDate: startDate || null,
        endDate: endDate || null,
        scope,
        docType,
        currency,
      }),
    [docs, startDate, endDate, scope, docType, currency],
  );

  function exportHsnCsv() {
    const csv = buildCsv(
      [
        "HSN/SAC",
        "GST Rate %",
        "Total Qty",
        "Taxable Value (INR)",
        "CGST (INR)",
        "SGST (INR)",
        "IGST (INR)",
        "Total Tax (INR)",
      ],
      summary.hsnSummary.map((r) => [
        r.hsn,
        r.gstRate,
        r.totalQty,
        paiseToDecimal(r.taxableInr),
        paiseToDecimal(r.cgstInr),
        paiseToDecimal(r.sgstInr),
        paiseToDecimal(r.igstInr),
        paiseToDecimal(r.totalTaxInr),
      ]),
    );
    downloadCsv(`quotehub-gstr1-hsn-${startDate || "all"}.csv`, csv);
  }

  function exportProfitCsv() {
    const csv = buildCsv(
      [
        "Number",
        "Type",
        "Date",
        "Customer",
        "Status",
        "Tax Mode",
        "Currency",
        "FX Rate",
        "Revenue Excl Tax (INR)",
        "COGS (INR)",
        "Billed Shipping (INR)",
        "Actual Shipping (INR)",
        "Shipping P&L (INR)",
        "Other Expenses (INR)",
        "Net Profit (INR)",
        "Net Margin %",
        "Output GST (INR)",
        "Input GST (INR)",
      ],
      summary.documents.map((d) => [
        d.number,
        d.type,
        d.issueDate,
        d.customerName,
        d.status,
        d.taxMode,
        d.currency,
        d.exchangeRate,
        paiseToDecimal(d.profit.revenueInr),
        paiseToDecimal(d.profit.cogsInr),
        paiseToDecimal(d.profit.billedShippingInr),
        paiseToDecimal(d.profit.actualShippingInr),
        paiseToDecimal(d.profit.shippingPnlInr),
        paiseToDecimal(d.profit.otherExpensesInr),
        paiseToDecimal(d.profit.netProfitInr),
        d.profit.netMarginPct,
        paiseToDecimal(d.profit.outputGstInr),
        paiseToDecimal(d.profit.inputGstInr),
      ]),
    );
    downloadCsv(`quotehub-profit-ledger-${startDate || "all"}.csv`, csv);
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Analytics &amp; Financial Insights
          </h1>
          <p className="text-xs text-slate-500">
            Profit margins, GST liability (GSTR-1 HSN), shipping P&amp;L, and
            receivables — normalized to INR.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={exportProfitCsv}>
            Export P&amp;L CSV
          </Button>
          <Button variant="secondary" onClick={exportHsnCsv}>
            Export GSTR-1 HSN CSV
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => applyPreset(p.value)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                preset === p.value
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-[11px] font-medium text-slate-500">
              From date
            </label>
            <TextInput
              type="date"
              value={startDate}
              onChange={(e) => {
                setPreset("custom");
                setStartDate(e.target.value);
              }}
              className="mt-1 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">
              To date
            </label>
            <TextInput
              type="date"
              value={endDate}
              onChange={(e) => {
                setPreset("custom");
                setEndDate(e.target.value);
              }}
              className="mt-1 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">
              Document type
            </label>
            <Select
              value={docType}
              onChange={(e) =>
                setDocType(e.target.value as AnalyticsFilter["docType"])
              }
              className="mt-1 text-xs"
            >
              <option value="invoice">Tax &amp; Export Invoices</option>
              <option value="proforma">Proforma Invoices</option>
              <option value="quotation">Quotations</option>
              <option value="all">All Documents</option>
            </Select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">
              Market scope
            </label>
            <Select
              value={scope}
              onChange={(e) =>
                setScope(e.target.value as AnalyticsFilter["scope"])
              }
              className="mt-1 text-xs"
            >
              <option value="all">Domestic + Export</option>
              <option value="domestic">Domestic (GST)</option>
              <option value="export">Export (Zero-rated)</option>
            </Select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">
              Currency
            </label>
            <Select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="mt-1 text-xs"
            >
              <option value="ALL">All Currencies</option>
              {availableCurrencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      {/* Contextual guidance banners */}
      {summary.exportMissingFxCount > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <strong>{summary.exportMissingFxCount}</strong> export document
          {summary.exportMissingFxCount === 1 ? "" : "s"} in this view still have
          an internal INR exchange rate of <code>1</code>. Open those documents
          in Edit → <em>Internal Cost &amp; Profit</em> to set the INR rate for
          accurate export revenue &amp; margin rollups.
        </div>
      ) : null}

      {summary.docCount > 0 && summary.docsWithCostCount === 0 ? (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
          None of the {summary.docCount} documents in this period have purchase
          costs or actual shipping spend entered yet. Add{" "}
          <strong>Purchase Cost</strong> in{" "}
          <Link href="/products" className="font-semibold underline">
            Products
          </Link>{" "}
          or toggle <em>Track internal cost &amp; profit</em> when editing any
          document to unlock true Net Profit &amp; Margin %.
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {(
          [
            { id: "profit", label: "Profit & P&L" },
            { id: "tax", label: "Tax & GST" },
            { id: "shipping", label: "Shipping & Logistics" },
            { id: "business", label: "Customers, Products & Aging" },
          ] as { id: TabKey; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition ${
              tab === t.id
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ---------------- TAB 1: PROFIT & P&L ---------------- */}
      {tab === "profit" ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <KpiCard
              label="Revenue (Excl. Tax)"
              value={fmtInr(summary.revenueInr)}
              sub={`${summary.docCount} document${summary.docCount === 1 ? "" : "s"}`}
            />
            <KpiCard
              label="Total Cost"
              value={fmtInr(summary.totalCostInr)}
              sub={`COGS ${fmtInr(summary.cogsInr)}`}
              tone="text-amber-700"
            />
            <KpiCard
              label="Gross Profit"
              value={fmtInr(summary.grossProfitInr)}
              sub={`Margin: ${summary.grossMarginPct}%`}
              tone={
                summary.grossProfitInr < 0
                  ? "text-red-600"
                  : "text-emerald-700"
              }
            />
            <KpiCard
              label="Net Profit"
              value={fmtInr(summary.netProfitInr)}
              sub={`Margin: ${summary.netMarginPct}% (${summary.docsWithCostCount}/${summary.docCount} costed)`}
              tone={
                summary.netProfitInr < 0 ? "text-red-600" : "text-emerald-700"
              }
            />
            <KpiCard
              label="Outstanding"
              value={fmtInr(summary.outstandingInr)}
              sub={
                summary.overdueCount > 0
                  ? `${summary.overdueCount} overdue (${fmtInr(summary.overdueInr)})`
                  : "No overdue invoices"
              }
              tone={summary.overdueCount > 0 ? "text-red-600" : "text-slate-900"}
            />
          </div>

          <MonthlyTrendChart rows={summary.monthly} />

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Order-Level Profit &amp; Margin
              </h2>
              <span className="text-xs text-slate-400">
                Click any row for full cost &amp; tax breakdown
              </span>
            </div>

            {summary.documents.length === 0 ? (
              <EmptyState
                title="No documents match these filters"
                body="Try switching to All Time or another document type."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2 font-medium">Number</th>
                      <th className="px-4 py-2 font-medium">Customer</th>
                      <th className="px-4 py-2 font-medium">Date</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Revenue
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Total Cost
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Ship P&amp;L
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Net Profit
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Margin
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.documents.map((d) => (
                      <tr
                        key={d.id}
                        onClick={() => setSelectedDoc(d)}
                        className="cursor-pointer border-b border-slate-100 last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {d.number}
                          {d.taxMode === "export" ? (
                            <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                              {d.currency}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {d.customerName}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {d.issueDate}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium text-slate-900">
                          {fmtInr(d.profit.revenueInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {d.profit.hasCostData
                            ? fmtInr(d.profit.totalCostInr)
                            : "—"}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right ${
                            d.profit.shippingPnlInr < 0
                              ? "text-red-600"
                              : d.profit.shippingPnlInr > 0
                                ? "text-emerald-700"
                                : "text-slate-500"
                          }`}
                        >
                          {d.profit.shippingPnlInr > 0 ? "+" : ""}
                          {fmtInr(d.profit.shippingPnlInr)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold ${
                            d.profit.netProfitInr < 0
                              ? "text-red-600"
                              : "text-slate-900"
                          }`}
                        >
                          {d.profit.hasCostData
                            ? fmtInr(d.profit.netProfitInr)
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <MarginBadge
                            pct={d.profit.netMarginPct}
                            hasCostData={d.profit.hasCostData}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* ---------------- TAB 2: TAX & GST ---------------- */}
      {tab === "tax" ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <KpiCard
              label="Output CGST"
              value={fmtInr(summary.cgstInr)}
              sub="Intra-state (Gujarat)"
            />
            <KpiCard
              label="Output SGST"
              value={fmtInr(summary.sgstInr)}
              sub="Intra-state (Gujarat)"
            />
            <KpiCard
              label="Output IGST"
              value={fmtInr(summary.igstInr)}
              sub="Inter-state supplies"
            />
            <KpiCard
              label="Net GST Payable"
              value={fmtInr(summary.netGstPayableInr)}
              sub={`Output ${fmtInr(summary.outputGstInr)} − ITC ${fmtInr(summary.inputGstInr)}`}
              tone="text-indigo-700"
            />
            <KpiCard
              label="Zero-Rated Exports"
              value={fmtInr(
                summary.exportLutRevenueInr + summary.exportPaidRevenueInr,
              )}
              sub={`LUT: ${fmtInr(summary.exportLutRevenueInr)}`}
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  HSN / SAC Tax Summary (GSTR-1 Ready)
                </h2>
                <p className="text-xs text-slate-500">
                  Aggregated by HSN/SAC code and GST slab for the selected period.
                </p>
              </div>
              <Button variant="secondary" onClick={exportHsnCsv}>
                Download CSV
              </Button>
            </div>
            {summary.hsnSummary.length === 0 ? (
              <EmptyState
                title="No HSN line items in this period"
                body="Create or filter invoices to see your HSN-wise GST summary."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2 font-medium">HSN / SAC</th>
                      <th className="px-4 py-2 text-right font-medium">
                        GST Rate
                      </th>
                      <th className="px-4 py-2 text-right font-medium">Qty</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Taxable Value
                      </th>
                      <th className="px-4 py-2 text-right font-medium">CGST</th>
                      <th className="px-4 py-2 text-right font-medium">SGST</th>
                      <th className="px-4 py-2 text-right font-medium">IGST</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Total Tax
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.hsnSummary.map((r) => (
                      <tr
                        key={`${r.hsn}-${r.gstRate}`}
                        className="border-b border-slate-100 last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900">
                          {r.hsn}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {r.gstRate}%
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {formatQty(r.totalQty)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium text-slate-900">
                          {fmtInr(r.taxableInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {fmtInr(r.cgstInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {fmtInr(r.sgstInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {fmtInr(r.igstInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                          {fmtInr(r.totalTaxInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {summary.monthly.length > 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Monthly GST &amp; Revenue Register
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[540px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2 font-medium">Month</th>
                      <th className="px-4 py-2 text-right font-medium">Docs</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Taxable Value
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Output GST
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.monthly.map((m) => (
                      <tr
                        key={m.month}
                        className="border-b border-slate-100 last:border-0"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {m.label}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {m.docCount}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-900">
                          {fmtInr(m.revenueInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                          {fmtInr(m.outputGstInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ---------------- TAB 3: SHIPPING & LOGISTICS ---------------- */}
      {tab === "shipping" ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Shipping Billed"
              value={fmtInr(summary.billedShippingInr)}
              sub="Charged to customers"
            />
            <KpiCard
              label="Actual Shipping Paid"
              value={fmtInr(summary.actualShippingInr)}
              sub="Internal freight spend"
              tone="text-amber-700"
            />
            <KpiCard
              label="Net Shipping P&L"
              value={`${summary.shippingPnlInr > 0 ? "+" : ""}${fmtInr(summary.shippingPnlInr)}`}
              sub={
                summary.shippingPnlInr < 0
                  ? "Under-recovered freight"
                  : "Recovered freight"
              }
              tone={
                summary.shippingPnlInr < 0
                  ? "text-red-600"
                  : "text-emerald-700"
              }
            />
            <KpiCard
              label="Freight-to-Sales Ratio"
              value={`${summary.freightToSalesPct}%`}
              sub={`Other expenses: ${fmtInr(summary.otherExpensesInr)}`}
            />
          </div>

          {summary.shippingLeakages.length > 0 ? (
            <div className="rounded-xl border border-red-200 bg-white">
              <div className="border-b border-red-100 bg-red-50/70 px-4 py-3">
                <h2 className="text-sm font-semibold text-red-900">
                  Shipping Leakage Alerts ({summary.shippingLeakages.length})
                </h2>
                <p className="text-xs text-red-700">
                  Orders where actual shipping paid exceeded the freight billed
                  to the customer.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2 font-medium">Number</th>
                      <th className="px-4 py-2 font-medium">Customer</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Billed
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Actual Paid
                      </th>
                      <th className="px-4 py-2 text-right font-medium">Loss</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.shippingLeakages.map((d) => (
                      <tr
                        key={d.id}
                        onClick={() => setSelectedDoc(d)}
                        className="cursor-pointer border-b border-slate-100 last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {d.number}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {d.customerName}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {fmtInr(d.profit.billedShippingInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-900">
                          {fmtInr(d.profit.actualShippingInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-red-600">
                          {fmtInr(d.profit.shippingPnlInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            <ShippingBreakdownCard
              title="By Market Scope"
              rows={summary.shippingByScope}
            />
            <ShippingBreakdownCard
              title="By Shipment Mode"
              rows={summary.shippingByMode}
            />
          </div>

          {summary.shippingByIncoterms.length > 0 ? (
            <ShippingBreakdownCard
              title="Export Shipping by Incoterms"
              rows={summary.shippingByIncoterms}
            />
          ) : null}
        </div>
      ) : null}

      {/* ---------------- TAB 4: CUSTOMERS, PRODUCTS & AGING ---------------- */}
      {tab === "business" ? (
        <div className="space-y-4">
          {/* Funnel */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Quotations Raised"
              value={String(summary.funnel.quotationsCount)}
              sub={fmtInr(summary.funnel.quotationsValueInr)}
            />
            <KpiCard
              label="Quote Conversion Rate"
              value={`${summary.funnel.quoteConversionPct}%`}
              sub={`${summary.funnel.convertedQuotationsCount} converted`}
              tone="text-indigo-700"
            />
            <KpiCard
              label="Proforma Invoices"
              value={String(summary.funnel.proformasCount)}
              sub={fmtInr(summary.funnel.proformasValueInr)}
            />
            <KpiCard
              label="Final Invoices"
              value={String(summary.funnel.invoicesCount)}
              sub={fmtInr(summary.funnel.invoicesValueInr)}
              tone="text-emerald-700"
            />
          </div>

          {/* Receivables Aging */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Receivables Aging (Unpaid Invoices)
            </h2>
            <div className="grid gap-2.5 sm:grid-cols-4">
              {(
                [
                  { key: "not_due", label: "Not Due Yet", tone: "text-slate-900" },
                  { key: "1_30", label: "1–30 Days Overdue", tone: "text-amber-600" },
                  { key: "31_60", label: "31–60 Days Overdue", tone: "text-orange-600" },
                  { key: "60_plus", label: "60+ Days Overdue", tone: "text-red-600" },
                ] as const
              ).map((b) => {
                const bucket = summary.agingBuckets[b.key];
                return (
                  <div
                    key={b.key}
                    className="rounded-lg border border-slate-100 bg-slate-50 p-3"
                  >
                    <div className="text-[11px] font-medium text-slate-500">
                      {b.label}
                    </div>
                    <div className={`mt-1 text-lg font-semibold ${b.tone}`}>
                      {fmtInr(bucket.amountInr)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {bucket.count} invoice{bucket.count === 1 ? "" : "s"}
                    </div>
                  </div>
                );
              })}
            </div>

            {summary.agingInvoices.length > 0 ? (
              <div className="overflow-x-auto pt-2">
                <table className="w-full min-w-[600px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2 font-medium">Invoice</th>
                      <th className="px-3 py-2 font-medium">Customer</th>
                      <th className="px-3 py-2 font-medium">Due Date</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">
                        Overdue
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.agingInvoices.map((inv) => (
                      <tr
                        key={inv.id}
                        className="border-b border-slate-100 last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-3 py-2 font-medium">
                          <Link
                            href={`/documents/${inv.id}`}
                            className="text-slate-900 hover:underline"
                          >
                            {inv.number}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {inv.customerName}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {inv.dueDate ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge status={inv.status} />
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-medium ${
                            inv.daysOverdue > 0
                              ? "text-red-600"
                              : "text-slate-400"
                          }`}
                        >
                          {inv.daysOverdue > 0 ? `${inv.daysOverdue}d` : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">
                          {fmtInr(inv.amountInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          {/* Customer Profitability */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Customer Profitability
              </h2>
            </div>
            {summary.customers.length === 0 ? (
              <EmptyState
                title="No customer data"
                body="Adjust your filters to see customer revenue and margins."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[650px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2 font-medium">Customer</th>
                      <th className="px-4 py-2 text-right font-medium">Docs</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Revenue
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Net Profit
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Margin
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Outstanding
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.customers.map((c) => (
                      <tr
                        key={c.customerId}
                        className="border-b border-slate-100 last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {c.customerName}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {c.docCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium text-slate-900">
                          {fmtInr(c.revenueInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-900">
                          {c.hasCostData ? fmtInr(c.netProfitInr) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <MarginBadge
                            pct={c.netMarginPct}
                            hasCostData={c.hasCostData}
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right text-amber-700">
                          {c.outstandingInr > 0
                            ? fmtInr(c.outstandingInr)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Product Profitability */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Top Products &amp; Spares Profitability
              </h2>
            </div>
            {summary.products.length === 0 ? (
              <EmptyState
                title="No product lines"
                body="Line items from matching documents will appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2 font-medium">Product</th>
                      <th className="px-4 py-2 font-medium">HSN</th>
                      <th className="px-4 py-2 text-right font-medium">Qty</th>
                      <th className="px-4 py-2 text-right font-medium">
                        Avg Rate
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Avg Cost
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Revenue
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Gross Profit
                      </th>
                      <th className="px-4 py-2 text-right font-medium">
                        Margin
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.products.slice(0, 50).map((p) => (
                      <tr
                        key={p.key}
                        className="border-b border-slate-100 last:border-0 hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {p.name}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-500">
                          {p.hsn}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {formatQty(p.totalQty)} {p.unit}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {fmtInr(p.avgRateInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {p.hasCostData ? fmtInr(p.avgCostInr) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium text-slate-900">
                          {fmtInr(p.revenueInr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                          {p.hasCostData ? fmtInr(p.grossProfitInr) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <MarginBadge
                            pct={p.grossMarginPct}
                            hasCostData={p.hasCostData}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Order Detail Drawer */}
      <Drawer
        open={selectedDoc !== null}
        title={selectedDoc ? `${selectedDoc.number} — Cost & Profit Breakdown` : ""}
        onClose={() => setSelectedDoc(null)}
        footer={
          selectedDoc ? (
            <>
              <Link
                href={`/documents/${selectedDoc.id}/edit`}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Edit Costs
              </Link>
              <Link
                href={`/documents/${selectedDoc.id}`}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-center text-sm font-medium text-white hover:bg-slate-800"
              >
                Open Document
              </Link>
            </>
          ) : null
        }
      >
        {selectedDoc ? (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-slate-900">
                  {selectedDoc.customerName}
                </div>
                <div className="text-xs text-slate-500">
                  {selectedDoc.issueDate} · {selectedDoc.currency}
                  {selectedDoc.currency !== "INR"
                    ? ` (FX ₹${selectedDoc.exchangeRate})`
                    : ""}
                </div>
              </div>
              <StatusBadge status={selectedDoc.status} />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <DetailRow
                label="Revenue (Excl. Tax)"
                value={fmtInr(selectedDoc.profit.revenueInr)}
              />
              <DetailRow
                label="Item Revenue"
                value={fmtInr(selectedDoc.profit.itemRevenueInr)}
              />
              <DetailRow
                label="Item COGS"
                value={fmtInr(selectedDoc.profit.cogsInr)}
              />
              <DetailRow
                label="Gross Profit"
                value={`${fmtInr(selectedDoc.profit.grossProfitInr)} (${selectedDoc.profit.grossMarginPct}%)`}
                bold
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <DetailRow
                label="Shipping Billed"
                value={fmtInr(selectedDoc.profit.billedShippingInr)}
              />
              <DetailRow
                label="Actual Shipping Paid"
                value={fmtInr(selectedDoc.profit.actualShippingInr)}
              />
              <DetailRow
                label="Shipping P&L"
                value={`${selectedDoc.profit.shippingPnlInr > 0 ? "+" : ""}${fmtInr(selectedDoc.profit.shippingPnlInr)}`}
                bold
              />
              <DetailRow
                label="Other Expenses"
                value={fmtInr(selectedDoc.profit.otherExpensesInr)}
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <DetailRow
                label="Output GST"
                value={fmtInr(selectedDoc.profit.outputGstInr)}
              />
              <DetailRow
                label="Input GST (ITC)"
                value={fmtInr(selectedDoc.profit.inputGstInr)}
              />
              <DetailRow
                label="Net GST Payable"
                value={fmtInr(selectedDoc.profit.netGstPayableInr)}
                bold
              />
            </div>

            <div className="flex items-center justify-between rounded-lg bg-slate-900 px-4 py-3 text-white">
              <span className="font-medium">Net Profit (INR)</span>
              <span className="text-lg font-bold">
                {fmtInr(selectedDoc.profit.netProfitInr)} (
                {selectedDoc.profit.netMarginPct}%)
              </span>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}

function DetailRow({
  label,
  value,
  bold = false,
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <div className={`flex justify-between ${bold ? "font-semibold text-slate-900 pt-1 border-t border-slate-200" : "text-slate-600"}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function ShippingBreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: {
    key: string;
    count: number;
    billedInr: number;
    actualInr: number;
    pnlInr: number;
  }[];
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      </div>
      {rows.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-400">
          No shipping records in this period.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2 font-medium">Category</th>
                <th className="px-4 py-2 text-right font-medium">Docs</th>
                <th className="px-4 py-2 text-right font-medium">Billed</th>
                <th className="px-4 py-2 text-right font-medium">Actual</th>
                <th className="px-4 py-2 text-right font-medium">P&amp;L</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.key}
                  className="border-b border-slate-100 last:border-0"
                >
                  <td className="px-4 py-2 font-medium text-slate-900">
                    {r.key}
                  </td>
                  <td className="px-4 py-2 text-right text-slate-600">
                    {r.count}
                  </td>
                  <td className="px-4 py-2 text-right text-slate-600">
                    {fmtInr(r.billedInr)}
                  </td>
                  <td className="px-4 py-2 text-right text-slate-900">
                    {fmtInr(r.actualInr)}
                  </td>
                  <td
                    className={`px-4 py-2 text-right font-semibold ${
                      r.pnlInr < 0
                        ? "text-red-600"
                        : r.pnlInr > 0
                          ? "text-emerald-700"
                          : "text-slate-600"
                    }`}
                  >
                    {r.pnlInr > 0 ? "+" : ""}
                    {fmtInr(r.pnlInr)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
