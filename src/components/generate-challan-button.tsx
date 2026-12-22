"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { createDeliveryChallan } from "@/lib/actions/documents";

export function GenerateChallanButton({ invoiceId }: { invoiceId: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleClick() {
    startTransition(async () => {
      const result = await createDeliveryChallan(invoiceId);
      if (!result.ok) {
        alert(result.error);
        return;
      }
      router.push(`/documents/${result.data.id}`);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending}
      className="rounded px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
    >
      {pending ? "Creating…" : "Challan"}
    </button>
  );
}
