import Link from "next/link";
import { listCustomers } from "@/lib/actions/customers";
import { listProducts } from "@/lib/actions/products";
import {
  listSourceDocumentsForChallan,
  previewNextDocumentNumber,
} from "@/lib/actions/documents";
import { DocumentEditor } from "@/components/document-editor";
import {
  blankSection,
  todayISO,
  type EditorValues,
} from "@/lib/document-defaults";
import { COMPANY } from "@/config/company";

export const dynamic = "force-dynamic";

export default async function NewDocumentPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; customer?: string }>;
}) {
  const params = await searchParams;
  const type =
    params.type === "invoice"
      ? "invoice"
      : params.type === "proforma"
        ? "proforma"
        : params.type === "challan"
          ? "challan"
          : "quotation";

  const [customers, products, documentNumber, sourceDocs] = await Promise.all([
    listCustomers(),
    listProducts(),
    previewNextDocumentNumber(type),
    type === "challan" ? listSourceDocumentsForChallan() : Promise.resolve([]),
  ]);

  if (customers.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h1 className="text-lg font-semibold text-slate-900">
          Add a customer first
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
          A {type} needs someone to address it to. Add a customer, then come
          back here.
        </p>
        <Link
          href="/customers"
          className="mt-5 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
        >
          Go to customers
        </Link>
      </div>
    );
  }

  const preselected = params.customer
    ? (customers.find((c) => c.id === Number(params.customer)) ?? null)
    : null;

  const initial: EditorValues = {
    type,
    number: documentNumber,
    status: "draft",
    customerId: preselected?.id ?? null,
    currency: preselected?.currency ?? "INR",
    machineRef: "",
    issueDate: todayISO(),
    dueDate: type === "invoice" ? todayISO(15) : "",
    validUntil:
      type === "quotation" || type === "proforma"
        ? todayISO(COMPANY.quotationValidityDays)
        : "",
    poNumber: "",
    notes: "",
    companyPhone: COMPANY.phone,

    exportScheme: "lut",
    exportLutNumber: COMPANY.defaultLutNumber,
    exportLutDate: COMPANY.defaultLutDate,
    portOfLoading: "",
    portOfDischarge: "",
    incoterms: "FOB (Free on Board)",
    modeOfShipment: "Sea Freight",
    countryOfOrigin: "India",
    totalPackages: "",
    netWeight: "",
    grossWeight: "",

    challanReason: "Supply of Goods (Delivery)",
    transporterName: "",
    vehicleNumber: "",
    lrNumber: "",

    discountPercent: "0",
    shipping: "0",
    actualShippingCost: "0",
    otherExpenses: "0",
    inputGst: "0",
    exchangeRate: "1",
    customTaxes: [],
    sections: [blankSection()],
  };

  return (
    <DocumentEditor
      initial={initial}
      customers={customers}
      products={products}
      sourceDocs={sourceDocs}
    />
  );
}
