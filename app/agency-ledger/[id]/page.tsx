import { redirect } from 'next/navigation';

export default async function AgencyDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/supplier-ledger/${encodeURIComponent(id)}`);
}
