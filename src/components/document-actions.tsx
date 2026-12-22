"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  convertToInvoice,
  convertToProforma,
  createDeliveryChallan,
  deleteDocument,
  updateDocumentStatus,
} from "@/lib/actions/documents";
import { COMPANY, COMPANY_PHONE_OPTIONS } from "@/config/company";
import {
  buildCompanyPhone,
  parseCompanyPhone,
} from "@/lib/document-defaults";
import { Button, Select, TextInput } from "@/components/ui";

const STATUSES: Record<string, { value: string; label: string }[]> = {
  quotation: [
    { value: "draft", label: "Draft" },
    { value: "sent", label: "Sent" },
    { value: "accepted", label: "Accepted" },
    { value: "rejected", label: "Rejected" },
    { value: "cancelled", label: "Cancelled" },
  ],
  proforma: [
    { value: "draft", label: "Draft" },
    { value: "sent", label: "Sent" },
    { value: "accepted", label: "Accepted" },
    { value: "rejected", label: "Rejected" },
    { value: "cancelled", label: "Cancelled" },
  ],
  invoice: [
    { value: "draft", label: "Draft" },
    { value: "sent", label: "Sent" },
    { value: "paid", label: "Paid" },
    { value: "cancelled", label: "Cancelled" },
  ],
  challan: [
    { value: "draft", label: "Draft" },
    { value: "dispatched", label: "Dispatched" },
    { value: "delivered", label: "Delivered" },
    { value: "cancelled", label: "Cancelled" },
  ],
};

export function DocumentActions({
  id,
  type,
  number,
  status,
  convertedToId,
  challanId,
  companyPhone,
  onPhoneChange,
}: {
  id: number;
  type: "quotation" | "invoice" | "proforma" | "challan";
  number: string;
  status: string;
  convertedToId: number | null;
  challanId?: number | null;
  companyPhone?: string;
  onPhoneChange?: (phone: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  const phoneToUse = companyPhone || COMPANY.phone;
  const parsedPhone = parseCompanyPhone(phoneToUse);

  function togglePhoneOption(opt: string) {
    if (!onPhoneChange) return;
    const exists = parsedPhone.selectedOptions.includes(opt);
    const nextSelected = exists
      ? parsedPhone.selectedOptions.filter((o) => o !== opt)
      : [...parsedPhone.selectedOptions, opt];
    onPhoneChange(buildCompanyPhone(nextSelected, parsedPhone.customPhone));
  }

  function updateCustomPhone(customText: string) {
    if (!onPhoneChange) return;
    onPhoneChange(buildCompanyPhone(parsedPhone.selectedOptions, customText));
  }

  function changeStatus(next: string) {
    startTransition(async () => {
      const result = await updateDocumentStatus(
        id,
        next as
          | "draft"
          | "sent"
          | "accepted"
          | "rejected"
          | "paid"
          | "dispatched"
          | "delivered"
          | "cancelled",
      );
      if (!result.ok) setMessage(result.error);
      router.refresh();
    });
  }

  function makeChallan() {
    startTransition(async () => {
      const result = await createDeliveryChallan(id);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      router.push(`/documents/${result.data.id}`);
      router.refresh();
    });
  }

  function convertToPI() {
    startTransition(async () => {
      const result = await convertToProforma(id);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      router.push(`/documents/${result.data.id}`);
      router.refresh();
    });
  }

  function convertToTaxInvoice() {
    startTransition(async () => {
      const result = await convertToInvoice(id);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      router.push(`/documents/${result.data.id}`);
      router.refresh();
    });
  }

  function remove() {
    if (!confirm(`Delete ${number}? This cannot be undone.`)) return;
    startTransition(async () => {
      const result = await deleteDocument(id);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      router.push(
        type === "invoice"
          ? "/invoices"
          : type === "proforma"
            ? "/proformas"
            : type === "challan"
              ? "/challans"
              : "/quotations",
      );
      router.refresh();
    });
  }

  return (
    <div className="no-print space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-slate-900">{number}</h1>

          <div className="w-36">
            <Select
              value={status}
              onChange={(e) => changeStatus(e.target.value)}
              disabled={pending}
            >
              {(STATUSES[type] ?? STATUSES.quotation).map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="sm:ml-auto flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => window.print()} className="w-full sm:w-auto">
            Print / Save PDF
          </Button>

          {type === "quotation" && !convertedToId ? (
            <>
              <Button variant="secondary" onClick={convertToPI} disabled={pending} className="w-full sm:w-auto">
                Convert to proforma
              </Button>
              <Button variant="secondary" onClick={convertToTaxInvoice} disabled={pending} className="w-full sm:w-auto">
                Convert to invoice
              </Button>
            </>
          ) : null}

          {type === "proforma" && !convertedToId ? (
            <Button variant="secondary" onClick={convertToTaxInvoice} disabled={pending} className="w-full sm:w-auto">
              Convert to invoice
            </Button>
          ) : null}

          {type === "invoice" && !challanId ? (
            <Button variant="secondary" onClick={makeChallan} disabled={pending} className="w-full sm:w-auto">
              Generate delivery challan
            </Button>
          ) : null}

          {type === "invoice" && challanId ? (
            <Link
              href={`/documents/${challanId}`}
              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-700 transition hover:bg-emerald-100 text-center w-full sm:w-auto"
            >
              Challan already generated · View
            </Link>
          ) : null}

          {convertedToId ? (
            <Link
              href={`/documents/${convertedToId}`}
              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-700 transition hover:bg-emerald-100 text-center w-full sm:w-auto"
            >
              View converted document
            </Link>
          ) : null}

          <Link
            href={`/documents/${id}/edit`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 text-center w-full sm:w-auto"
          >
            Edit
          </Link>

          <Button variant="danger" onClick={remove} disabled={pending} className="w-full sm:w-auto">
            Delete
          </Button>
        </div>
      </div>

      {onPhoneChange ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Print / PDF Header Phone Number
            </span>
            <span className="text-xs text-slate-500">
              Header preview:{" "}
              <span className="font-mono font-semibold text-slate-900">
                Mobile: {phoneToUse || "—"}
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
                placeholder="Or custom phone number..."
                value={parsedPhone.customPhone}
                onChange={(e) => updateCustomPhone(e.target.value)}
                className="text-xs py-1"
              />
            </div>
          </div>
        </div>
      ) : null}

      {message ? (
        <p className="rounded-lg bg-amber-50 px-3.5 py-2 text-sm text-amber-800">
          {message}
        </p>
      ) : null}

      <p className="text-xs text-slate-400">
        Print, then choose &ldquo;Save as PDF&rdquo; as the destination to get a
        PDF file.
      </p>
    </div>
  );
}
