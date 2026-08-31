"use client";

import { useState } from "react";
import type { FullDocument } from "@/lib/actions/documents";
import { DocumentActions } from "@/components/document-actions";
import { PrintSheet } from "@/components/print-sheet";
import { COMPANY } from "@/config/company";

export function DocumentViewer({ doc }: { doc: FullDocument }) {
  const [overridePhone, setOverridePhone] = useState(
    doc.companyPhone || COMPANY.phone,
  );

  return (
    <div className="space-y-4">
      <DocumentActions
        id={doc.id}
        type={doc.type}
        number={doc.number}
        status={doc.status}
        convertedToId={doc.convertedToId}
        companyPhone={overridePhone}
        onPhoneChange={setOverridePhone}
      />
      <div className="overflow-x-auto w-full py-2">
        <PrintSheet doc={doc} overridePhone={overridePhone} />
      </div>
    </div>
  );
}
