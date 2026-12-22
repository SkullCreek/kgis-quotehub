import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCsv,
  computeAnalyticsSummary,
  computeDocumentProfit,
  getDateRangePreset,
  getIndianFyStartYear,
  safePercent,
  type AnalyticsDocInput,
} from "./analytics";

// ---------------------------------------------------------------------
// Indian Financial Year & Date Presets
// ---------------------------------------------------------------------

test("Indian FY start year maps Jan–Mar to previous calendar year", () => {
  assert.equal(getIndianFyStartYear(new Date("2026-02-15T10:00:00Z")), 2025);
  assert.equal(getIndianFyStartYear(new Date("2026-03-31T10:00:00Z")), 2025);
  assert.equal(getIndianFyStartYear(new Date("2026-04-01T10:00:00Z")), 2026);
  assert.equal(getIndianFyStartYear(new Date("2026-12-22T10:00:00Z")), 2026);
});

test("current_fy and quarter presets produce exact April–March windows", () => {
  const ref = new Date("2026-12-22T10:00:00Z");
  const fy = getDateRangePreset("current_fy", ref);
  assert.equal(fy.startDate, "2026-04-01");
  assert.equal(fy.endDate, "2027-03-31");
  assert.equal(fy.label, "FY 2026-27");

  const q4 = getDateRangePreset("q4", ref);
  assert.equal(q4.startDate, "2027-01-01");
  assert.equal(q4.endDate, "2027-03-31");
});

// ---------------------------------------------------------------------
// Single-Document Profit & Shipping P&L
// ---------------------------------------------------------------------

test("computes domestic INR document profit, shipping P&L, and net GST accurately", () => {
  const res = computeDocumentProfit({
    currency: "INR",
    exchangeRate: 1,
    subtotal: 10000,
    discountAmount: 500,
    shipping: 1000,
    taxableValue: 10500, // 10000 - 500 + 1000
    cgst: 945,
    sgst: 945,
    igst: 0,
    total: 12390,
    actualShippingCost: 1200, // lost ₹200 on shipping
    otherExpenses: 300,
    inputGst: 1000,
    items: [{ quantity: 2, costPrice: 3000 }], // COGS = 6000
  });

  assert.equal(res.revenueInr, 1050000);
  assert.equal(res.itemRevenueInr, 950000);
  assert.equal(res.cogsInr, 600000);
  assert.equal(res.grossProfitInr, 350000); // 9500 - 6000 = 3500
  assert.equal(res.shippingPnlInr, -20000); // 1000 - 1200 = -200
  assert.equal(res.totalCostInr, 750000); // 6000 + 1200 + 300 = 7500
  assert.equal(res.netProfitInr, 300000); // 10500 - 7500 = 3000
  assert.equal(res.outputGstInr, 189000);
  assert.equal(res.netGstPayableInr, 89000); // 1890 - 1000 = 890
  assert.equal(res.hasCostData, true);
  assert.equal(res.needsExchangeRate, false);
});

test("normalizes export USD revenue to INR using exchangeRate while keeping costs in INR", () => {
  const res = computeDocumentProfit({
    currency: "USD",
    exchangeRate: 85,
    subtotal: 1000,
    discountAmount: 0,
    shipping: 100,
    taxableValue: 1100, // $1,100 * 85 = ₹93,500
    cgst: 0,
    sgst: 0,
    igst: 0,
    total: 1100,
    actualShippingCost: 6000, // ₹6,000
    otherExpenses: 2500, // ₹2,500 CHA
    inputGst: 0,
    items: [{ quantity: 10, costPrice: 5000 }], // ₹50,000 COGS
  });

  assert.equal(res.revenueInr, 9350000);
  assert.equal(res.billedShippingInr, 850000); // $100 * 85 = ₹8,500
  assert.equal(res.shippingPnlInr, 250000); // ₹8,500 - ₹6,000 = +₹2,500
  assert.equal(res.totalCostInr, 5850000); // 50000 + 6000 + 2500
  assert.equal(res.netProfitInr, 3500000); // ₹35,000
  assert.equal(res.needsExchangeRate, false);
});

test("guards against zero revenue and missing exchange rate without NaN", () => {
  const res = computeDocumentProfit({
    currency: "USD",
    exchangeRate: 1,
    subtotal: 0,
    discountAmount: 0,
    shipping: 0,
    taxableValue: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    total: 0,
    actualShippingCost: 0,
    otherExpenses: 0,
    inputGst: 0,
    items: [],
  });

  assert.equal(res.grossMarginPct, 0);
  assert.equal(res.netMarginPct, 0);
  assert.equal(res.hasCostData, false);
  assert.equal(res.needsExchangeRate, true);
  assert.equal(safePercent(100, 0), 0);
});

// ---------------------------------------------------------------------
// Company-Wide Aggregation
// ---------------------------------------------------------------------

test("aggregates HSN GST, shipping leakage, aging buckets, and quote funnel", () => {
  const sampleDocs: AnalyticsDocInput[] = [
    {
      id: 1,
      type: "invoice",
      status: "sent",
      number: "INV-2026-KGIS001",
      customerId: 10,
      customerName: "Gujarat Motors",
      issueDate: "2026-10-10",
      dueDate: "2026-10-25", // 58 days overdue as of 2026-12-22
      taxMode: "cgst_sgst",
      currency: "INR",
      exchangeRate: 1,
      exportScheme: null,
      modeOfShipment: "Road Transport",
      incoterms: null,
      portOfLoading: null,
      portOfDischarge: null,
      subtotal: 20000,
      discountAmount: 0,
      shipping: 500,
      taxableValue: 20500,
      cgst: 1845,
      sgst: 1845,
      igst: 0,
      customTaxTotal: 0,
      total: 24190,
      actualShippingCost: 800, // leakage of -300
      otherExpenses: 0,
      inputGst: 1500,
      convertedToId: null,
      items: [
        {
          documentId: 1,
          productId: 101,
          name: "Bearing Kit",
          hsn: "8482",
          unit: "Nos",
          quantity: 4,
          rate: 5000,
          costPrice: 3500,
          gstRate: 18,
          lineSubtotal: 20000,
          lineTaxable: 20500,
          lineTax: 3690,
          lineTotal: 24190,
        },
      ],
    },
    {
      id: 2,
      type: "quotation",
      status: "accepted",
      number: "QTN-2026-KGIS001",
      customerId: 10,
      customerName: "Gujarat Motors",
      issueDate: "2026-10-05",
      dueDate: null,
      taxMode: "cgst_sgst",
      currency: "INR",
      exchangeRate: 1,
      exportScheme: null,
      modeOfShipment: null,
      incoterms: null,
      portOfLoading: null,
      portOfDischarge: null,
      subtotal: 20000,
      discountAmount: 0,
      shipping: 500,
      taxableValue: 20500,
      cgst: 1845,
      sgst: 1845,
      igst: 0,
      customTaxTotal: 0,
      total: 24190,
      actualShippingCost: 0,
      otherExpenses: 0,
      inputGst: 0,
      convertedToId: 1,
      items: [],
    },
  ];

  const summary = computeAnalyticsSummary(
    sampleDocs,
    {
      startDate: "2026-04-01",
      endDate: "2027-03-31",
      scope: "all",
      docType: "invoice",
      currency: "ALL",
    },
    new Date("2026-12-22T10:00:00Z"),
  );

  assert.equal(summary.docCount, 1);
  assert.equal(summary.revenueInr, 2050000);
  assert.equal(summary.cogsInr, 1400000);
  assert.equal(summary.shippingPnlInr, -30000);
  assert.equal(summary.shippingLeakages.length, 1);
  assert.equal(summary.outputGstInr, 369000);
  assert.equal(summary.netGstPayableInr, 219000);
  assert.equal(summary.hsnSummary.length, 1);
  assert.equal(summary.hsnSummary[0].hsn, "8482");
  assert.equal(summary.agingBuckets["31_60"].count, 1);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.funnel.quotationsCount, 1);
  assert.equal(summary.funnel.convertedQuotationsCount, 1);
  assert.equal(summary.funnel.quoteConversionPct, 100);
});

test("buildCsv escapes quotes, commas, and neutralizes formula injection", () => {
  const csv = buildCsv(
    ["Name", "Amount"],
    [
      ['Acme, "Corp"', 100],
      ["=SUM(A1:A2)", 200],
    ],
  );
  assert.equal(
    csv,
    'Name,Amount\r\n"Acme, ""Corp""",100\r\n\'=SUM(A1:A2),200',
  );
});
