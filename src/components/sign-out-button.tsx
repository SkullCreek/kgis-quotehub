"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SignOutButton({ fullWidth = false }: { fullWidth?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    await fetch("/api/login", { method: "DELETE" });
    router.push("/login");
    router.refresh();
  }

  return (
    <button
      onClick={signOut}
      disabled={busy}
      className={
        "rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 " +
        (fullWidth ? "w-full text-center" : "ml-2")
      }
    >
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}
