"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button, Field, Input } from "@/components/ui";
import { loginAction, signupAction } from "@/server/actions";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [state, action, pending] = useActionState(mode === "login" ? loginAction : signupAction, {});
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-accent-fg"><Sparkles className="size-5" /></div>
          <div>
            <div className="text-base font-semibold leading-tight">Lead Engine</div>
            <div className="text-xs text-muted">AI business development for digital agencies</div>
          </div>
        </div>
        <form action={action} className="space-y-4 rounded-xl border bg-surface p-6">
          <h1 className="text-lg font-semibold">{mode === "login" ? "Sign in" : "Create your workspace"}</h1>
          {mode === "signup" ? (
            <>
              <Field label="Your name"><Input name="name" required autoComplete="name" /></Field>
              <Field label="Agency / company name"><Input name="orgName" required /></Field>
            </>
          ) : null}
          <Field label="Email"><Input name="email" type="email" required autoComplete="email" /></Field>
          <Field label="Password" hint={mode === "signup" ? "At least 10 characters." : undefined}><Input name="password" type="password" required minLength={mode === "signup" ? 10 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} /></Field>
          {state?.error ? <p className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.error}</p> : null}
          <Button variant="primary" className="w-full" disabled={pending}>{pending ? <Loader2 className="size-4 animate-spin" /> : null}{mode === "login" ? "Sign in" : "Create workspace"}</Button>
        </form>
        <p className="mt-4 text-center text-sm text-muted">
          {mode === "login" ? <>New here? <Link className="font-medium text-accent" href="/signup">Create a workspace</Link></> : <>Already have an account? <Link className="font-medium text-accent" href="/login">Sign in</Link></>}
        </p>
      </div>
    </div>
  );
}
