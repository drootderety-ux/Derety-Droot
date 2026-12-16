"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/components/locale-provider";
import { resendVerificationEmail } from "@/lib/resend-verification";

/**
 * Registration (owner review round 4): after a successful POST the user
 * lands on a DEDICATED "check your email" screen — no auto sign-in (sign-in
 * before email confirmation is rejected by the credentials provider, and it
 * used to strand the newcomer on the login page with no explanation). Sign-in
 * becomes possible only after the address is confirmed; the screen offers
 * the same rate-limited resend as the login VERIFY_EMAIL_PENDING hint.
 */
export default function SignupPage() {
  const { t } = useLocale();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [resendPending, setResendPending] = useState(false);

  async function handleResend() {
    if (!registeredEmail) return;
    setResendPending(true);
    const outcome = await resendVerificationEmail(registeredEmail);
    setResendPending(false);
    // The endpoint answers identically whether the address is registered —
    // the notes mirror that: generic success, rate-limit, or generic error.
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
    setPending(true);

    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = response.ok ? null : await response.json().catch(() => null);

    if (!response.ok) {
      setPending(false);
      setError((data?.error as string | undefined) ?? t.auth.signupFailed);
      return;
    }

    // No auto sign-in: the account exists but the email is unconfirmed, so
    // sign-in would only fail with VERIFY_EMAIL_PENDING. Show the check-email
    // screen instead.
    setPending(false);
    setRegisteredEmail(email);
  }

  if (registeredEmail !== null) {
    return (
      <main className="container flex min-h-screen items-center justify-center">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>{t.auth.checkEmailTitle}</CardTitle>
            <CardDescription>{t.auth.checkEmailSentTo(registeredEmail)}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t.auth.checkEmailSpamHint}</p>
            <Button type="button" variant="outline" className="h-11 w-full" disabled={resendPending} onClick={handleResend}>
              {t.auth.resendVerification}
            </Button>
            {resendNote ? <p className="text-sm text-muted-foreground">{resendNote}</p> : null}
          </CardContent>
          <CardFooter className="text-sm">
            <Link href="/login" className="text-primary underline-offset-4 hover:underline">
              {t.auth.loginTitle}
            </Link>
          </CardFooter>
        </Card>
      </main>
    );
  }

  return (
    <main className="container flex min-h-screen items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t.auth.signupTitle}</CardTitle>
          <CardDescription>{t.auth.signupSubtitle}</CardDescription>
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
                autoComplete="new-password"
                required
                minLength={8}
                className="h-11"
                aria-describedby="password-hint"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <p id="password-hint" className="text-xs text-muted-foreground">
                {t.auth.passwordHint}
              </p>
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="h-11 w-full" disabled={pending}>
              {pending ? t.auth.signupPending : t.auth.signupSubmit}
            </Button>
          </form>
        </CardContent>
        <CardFooter className="text-sm">
          <Link href="/login" className="text-primary underline-offset-4 hover:underline">
            {t.auth.signupHaveAccount}
          </Link>
        </CardFooter>
      </Card>
    </main>
  );
}
