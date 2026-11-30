"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Check, Loader2, Moon, Pause, Play, Sun, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { togglePause } from "@/server/actions";
import { Button, buttonClass, type ButtonVariant } from "./ui";

type ActionResult = { ok: boolean; error?: string } & Record<string, unknown>;

// ───────────────────────── Toasts ─────────────────────────
interface Toast { id: number; message: string; tone: "success" | "error" }
const ToastCtx = createContext<(message: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((message: string, tone: Toast["tone"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 8000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-80 flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cn("pointer-events-auto flex items-start gap-2 rounded-lg border bg-surface px-3.5 py-2.5 text-sm shadow-lg", t.tone === "error" ? "border-danger/40" : "border-border")}>
            {t.tone === "error" ? <X className="mt-0.5 size-4 shrink-0 text-danger" /> : <Check className="mt-0.5 size-4 shrink-0 text-success" />}
            <span className="text-fg">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Runs a server action with pending state, toast feedback and a router refresh. */
export function useAction() {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const run = useCallback(<R extends ActionResult>(fn: () => Promise<R>, opts: { success?: string | ((r: Extract<R, { ok: true }>) => string); onDone?: (r: Extract<R, { ok: true }>) => void; silent?: boolean } = {}) => {
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) { toast(r.error ?? "Something went wrong.", "error"); return; }
        const okResult = r as Extract<R, { ok: true }>;
        if (opts.success && !opts.silent) toast(typeof opts.success === "function" ? opts.success(okResult) : opts.success);
        opts.onDone?.(okResult);
        router.refresh();
      } catch (e) {
        toast((e as Error).message || "Something went wrong.", "error");
      }
    });
  }, [router, toast]);
  return { pending, run };
}

export function ActionButton({ action, children, success, confirm, variant = "secondary", size = "md", className, disabled, title }: {
  action: () => Promise<ActionResult>; children: ReactNode; success?: string; confirm?: string; variant?: ButtonVariant; size?: "sm" | "md" | "icon"; className?: string; disabled?: boolean; title?: string;
}) {
  const { pending, run } = useAction();
  return (
    <button type="button" title={title} disabled={pending || disabled} className={buttonClass(variant, size, className)}
      onClick={() => { if (confirm && !window.confirm(confirm)) return; run(action, { success }); }}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
      {children}
    </button>
  );
}

/** Keeps live pages (queues, activity, pipelines) fresh without a websocket. */
export function AutoRefresh({ seconds = 5, active = true }: { seconds?: number; active?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds, active]);
  return null;
}

export function Modal({ open, onClose, title, description, children, wide }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cn("m-auto w-[calc(100vw-2rem)] rounded-xl border bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/50", wide ? "max-w-3xl" : "max-w-lg")}>
      {open ? (
        <div>
          <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
            <div>
              <h2 className="text-base font-semibold">{title}</h2>
              {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
            </div>
            <button type="button" onClick={onClose} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Close"><X className="size-4" /></button>
          </div>
          <div className="scroll-thin max-h-[75vh] overflow-y-auto p-5">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <Button variant="ghost" size="icon" aria-label="Toggle dark mode" onClick={() => {
      const next = !dark;
      document.documentElement.classList.toggle("dark", next);
      try { localStorage.setItem("theme", next ? "dark" : "light"); } catch { /* storage unavailable */ }
      setDark(next);
    }}>
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  );
}

/** The always-available master switch for the whole agent team. */
export function PauseToggle({ paused, allowed }: { paused: boolean; allowed: boolean }) {
  const { pending, run } = useAction();
  return (
    <Button variant={paused ? "primary" : "secondary"} size="sm" disabled={pending || !allowed}
      title={allowed ? undefined : "Your role cannot pause the team"}
      onClick={() => run(() => togglePause(!paused), { success: paused ? "Agent team resumed." : "Agent team paused — no tasks will run and no emails will send." })}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
      {paused ? "Resume agents" : "Pause all agents"}
    </Button>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <Button size="sm" variant="ghost" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? "Copied" : label}</Button>;
}
