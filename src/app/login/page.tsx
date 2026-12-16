"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/components/locale-provider";
import { resendVerificationEmail } from "@/lib/resend-verification";

export default function LoginPage() {
  const { t } = useLocale();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showResend, setShowResend] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleResend() {
    setResendNote(null);
    // Same resend path as the signup check-email screen (owner review round
    // 4). The endpoint answers 200 with the same generic text whether the
    // address is registered or not.
    const outcome = await resendVerificationEmail(email);
    setResendNote(
      outcome === "SENT"
        ? t.auth.verificationResent
        : outcome === "RATE_LIMITED"
          ? t.auth.resendRateLimited
          : t.auth.resendFailed
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResendNote(null);
    setPending(true);
    const result = await signIn("credentials", { email, password, redirect: false });
    setPending(false);
    if (result?.error) {
      // Owner review round 3: the code arrives only when the password was
      // correct, so hinting at the unconfirmed email leaks nothing to anyone
      // who could not already pass the password check.
      if (result.code === "VERIFY_EMAIL_PENDING") {
        setError(t.auth.verifyEmailPending);
        setShowResend(true);
      } else {
        setError(t.auth.loginFailed);
      }
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <main className="container flex min-h-screen items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t.auth.loginTitle}</CardTitle>
          <CardDescription>{t.auth.loginSubtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">{t.auth.email}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                className="h-11"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t.auth.password}</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                className="h-11"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            {showResend ? (
              <div className="space-y-2">
                <Button type="button" variant="outline" className="h-11 w-full" disabled={pending} onClick={handleResend}>
                  {t.auth.resendVerification}
                </Button>
                {resendNote ? <p className="text-sm text-muted-foreground">{resendNote}</p> : null}
              </div>
            ) : null}
            <Button type="submit" className="h-11 w-full" disabled={pending}>
              {pending ? t.common.loading : t.auth.loginSubmit}
            </Button>
          </form>
        </CardContent>
        <CardFooter className="flex justify-between text-sm">
          <Link href="/forgot-password" className="text-primary underline-offset-4 hover:underline">
            {t.auth.forgotTitle}
          </Link>
          <Link href="/signup" className="text-primary underline-offset-4 hover:underline">
            {t.auth.signupHaveAccount}
          </Link>
        </CardFooter>
      </Card>
    </main>
  );
}
