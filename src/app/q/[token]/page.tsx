import { PageStub } from "@/components/page-stub";

export default async function PublicQuotePage({ params }: { params: { token: string } }) {
  return (
    <PageStub
      title="Shared quote"
      stage={4}
      description={`Public page for token "${params.token}": view, approve, or reject the document.`}
    />
  );
}
