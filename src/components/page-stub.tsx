import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface PageStubProps {
  title: string;
  stage: number;
  description?: string;
}

/** Placeholder for routes whose functionality lands in a later stage. */
export function PageStub({ title, stage, description }: PageStubProps) {
  return (
    <main className="container flex min-h-screen items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>
            This page is a placeholder — it becomes functional in Stage {stage}.
          </CardDescription>
        </CardHeader>
        {description ? <CardContent className="text-sm text-muted-foreground">{description}</CardContent> : null}
        <CardContent>
          <Link href="/" className="text-sm text-primary underline-offset-4 hover:underline">
            Back to home
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
