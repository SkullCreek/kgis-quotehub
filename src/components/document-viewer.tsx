"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { FullDocument } from "@/lib/actions/documents";
import { DocumentActions } from "@/components/document-actions";
import { PrintSheet } from "@/components/print-sheet";
import { COMPANY } from "@/config/company";
import { computeDocumentProfit } from "@/lib/analytics";
import { formatMoney } from "@/lib/money";
import { getCurrency } from "@/lib/currency";

const INR = getCurrency("INR");

export function DocumentViewer({ doc }: { doc: FullDocument }) {
  const [overridePhone, setOverridePhone] = useState(
    doc.companyPhone || COMPANY.phone,
  );
  const [showProfitDetails, setShowProfitDetails] = useState(false);

  const profit = useMemo(
    () =>
      computeDocumentProfit({
        currency: doc.currency,
        exchangeRate: doc.exchangeRate,
        subtotal: doc.subtotal,
        discountAmount: doc.discountAmount,
        shipping: doc.shipping,
        taxableValue: doc.taxableValue,
        cgst: doc.cgst,
        sgst: doc.sgst,
        igst: doc.igst,
        total: doc.total,
        actualShippingCost: doc.actualShippingCost,
        otherExpenses: doc.otherExpenses,
        inputGst: doc.inputGst,
        items: doc.items.map((i) => ({
          quantity: i.quantity,
          costPrice: i.costPrice,
        })),
      }),
    [doc],
  );

  const marginTone = !profit.hasCostData
    ? "bg-slate-100 text-slate-600"
    : profit.netMarginPct >= 20
      ? "bg-emerald-50 text-emerald-700"
      : profit.netMarginPct >= 10
        ? "bg-amber-50 text-amber-700"
        : "bg-red-50 text-red-700";

  return (
    <div className="space-y-4">
      <DocumentActions
        id={doc.id}
        type={doc.type}
        number={doc.number}
        status={doc.status}
        convertedToId={doc.convertedToId}
        challanId={doc.challanId}
        companyPhone={overridePhone}
        onPhoneChange={setOverridePhone}
      />

      {/* Internal Profit, Tax & Shipping Strip — never printed, hidden for challans */}
      {doc.type !== "challan" ? (
      <div className="no-print rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Internal Financial Summary
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
              Not printed on PDF
            </span>
            {profit.needsExchangeRate ? (
              <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                Set INR exchange rate in Edit for accurate export profit
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={`/documents/${doc.id}/edit`}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
            >
              {profit.hasCostData
                ? "Edit buying cost & GST"
                : "+ Enter buying cost & GST paid"}
            </Link>
            <button
              type="button"
              onClick={() => setShowProfitDetails((v) => !v)}
              className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              {showProfitDetails ? "Hide details" : "Show breakdown"}
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-[11px] text-slate-500">Net Profit (INR)</div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span
                className={`text-sm font-semibold ${
                  profit.netProfitInr < 0 ? "text-red-600" : "text-slate-900"
                }`}
              >
                {profit.hasCostData
                  ? formatMoney(profit.netProfitInr, INR)
                  : "Cost not entered"}
              </span>
              {profit.hasCostData ? (
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${marginTone}`}>
                  {profit.netMarginPct}%
                </span>
              ) : null}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-[11px] text-slate-500">Shipping P&amp;L</div>
            <div
              className={`mt-0.5 text-sm font-semibold ${
                profit.shippingPnlInr < 0
                  ? "text-red-600"
                  : profit.shippingPnlInr > 0
                    ? "text-emerald-700"
                    : "text-slate-900"
              }`}
            >
              {profit.shippingPnlInr > 0 ? "+" : ""}
              {formatMoney(profit.shippingPnlInr, INR)}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-[11px] text-slate-500">Output GST</div>
            <div className="mt-0.5 text-sm font-semibold text-slate-900">
              {formatMoney(profit.outputGstInr, INR)}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <div className="text-[11px] text-slate-500">
              {profit.inputGstInr > 0 ? "Net GST Payable" : "Total Cost (INR)"}
            </div>
            <div className="mt-0.5 text-sm font-semibold text-slate-900">
              {profit.inputGstInr > 0
                ? formatMoney(profit.netGstPayableInr, INR)
                : formatMoney(profit.totalCostInr, INR)}
            </div>
          </div>
        </div>

        {showProfitDetails ? (
          <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 border-t border-slate-100 pt-3 text-xs sm:grid-cols-3">
            <div className="flex justify-between">
              <span className="text-slate-500">Revenue (Excl. Tax)</span>
              <span className="font-medium">{formatMoney(profit.revenueInr, INR)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Item COGS</span>
              <span className="font-medium">{formatMoney(profit.cogsInr, INR)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Gross Profit</span>
              <span className="font-medium">
                {formatMoney(profit.grossProfitInr, INR)} ({profit.grossMarginPct}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Billed Shipping</span>
              <span className="font-medium">{formatMoney(profit.billedShippingInr, INR)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Actual Shipping Paid</span>
              <span className="font-medium">{formatMoney(profit.actualShippingInr, INR)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Other Expenses</span>
              <span className="font-medium">{formatMoney(profit.otherExpensesInr, INR)}</span>
            </div>
            {profit.inputGstInr > 0 ? (
              <div className="flex justify-between">
                <span className="text-slate-500">Input GST (ITC)</span>
                <span className="font-medium">{formatMoney(profit.inputGstInr, INR)}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      ) : null}

      <div className="overflow-x-auto w-full py-2">
        <PrintSheet doc={doc} overridePhone={overridePhone} />
      </div>
    </div>
  );
}
