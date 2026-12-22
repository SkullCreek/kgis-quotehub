import { getAnalyticsData } from "@/lib/actions/documents";
import { AnalyticsDashboard } from "@/components/analytics-dashboard";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  let docs: Awaited<ReturnType<typeof getAnalyticsData>> = [];
  let dbError: string | null = null;

  try {
    docs = await getAnalyticsData();
  } catch (e) {
    dbError = e instanceof Error ? e.message : String(e);
  }

  if (dbError) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="font-semibold text-amber-900">
          Analytics cannot load from the database yet
        </h2>
        <p className="mt-2 text-sm text-amber-800">
          If you recently updated the schema, run{" "}
          <code className="font-mono">npm run db:push</code> to add the new
          internal cost &amp; shipping columns.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-amber-100 p-3 text-xs text-amber-900">
          {dbError}
        </pre>
      </div>
    );
  }

  return <AnalyticsDashboard docs={docs} />;
}
