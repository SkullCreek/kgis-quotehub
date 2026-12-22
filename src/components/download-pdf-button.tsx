"use client";

import { useState } from "react";

export function DownloadPdfButton({
  id,
  number,
}: {
  id: number;
  number: string;
}) {
  const [busy, setBusy] = useState(false);

  function handleDownload() {
    if (busy) return;
    setBusy(true);

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    iframe.src = `/documents/${id}`;

    const prevTitle = document.title;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.title = prevTitle;
      setBusy(false);
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 500);
    };

    iframe.onload = async () => {
      try {
        const win = iframe.contentWindow;
        const doc = iframe.contentDocument;
        if (!win || !doc) {
          cleanup();
          return;
        }

        // Wait for logo and stamp images inside the print sheet to finish loading
        const imgs = Array.from(doc.images);
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  img.onload = () => resolve();
                  img.onerror = () => resolve();
                }),
          ),
        );

        // Set both parent and iframe titles so Save-as-PDF uses `<number>.pdf`
        document.title = number;
        doc.title = number;

        const onAfterPrint = () => {
          win.removeEventListener("afterprint", onAfterPrint);
          window.removeEventListener("afterprint", onAfterPrint);
          cleanup();
        };
        win.addEventListener("afterprint", onAfterPrint);
        window.addEventListener("afterprint", onAfterPrint);

        win.focus();
        win.print();

        // Fallback cleanup if browser doesn't fire afterprint
        setTimeout(cleanup, 2000);
      } catch {
        cleanup();
      }
    };

    iframe.onerror = cleanup;
    document.body.appendChild(iframe);
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={busy}
      className="rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
      title={`Download ${number}.pdf`}
    >
      {busy ? "Loading…" : "Download"}
    </button>
  );
}
