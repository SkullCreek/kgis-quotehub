import { notFound } from "next/navigation";
import { getDocument } from "@/lib/actions/documents";
import { DocumentViewer } from "@/components/document-viewer";

export const dynamic = "force-dynamic";

export default async function DocumentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const documentId = Number(id);
  if (!Number.isFinite(documentId)) notFound();

  const doc = await getDocument(documentId);
  if (!doc) notFound();

  return <DocumentViewer doc={doc} />;
}
