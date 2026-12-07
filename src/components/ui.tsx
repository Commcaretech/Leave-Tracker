"use client";
import type { ComponentProps, ReactNode } from "react";
import { Dialog, Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Settings } from "@/lib/domain";

const variants = cva("button", { variants: { variant: { primary: "primary", outline: "", ghost: "ghost", danger: "danger" } },
  defaultVariants: { variant: "outline" } });
export function Button({ className, variant, asChild, ...props }: ComponentProps<"button"> & VariantProps<typeof variants> & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : "button";
  return <Component className={twMerge(clsx(variants({ variant }), className))} {...props} />;
}

export function Modal({ title, description, children, onClose }: { title: string; description: string; children: ReactNode; onClose: () => void }) {
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal><Dialog.Overlay className="modal-overlay" /><Dialog.Content className="modal">
      <div className="modal-heading"><div><Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description>{description}</Dialog.Description></div>
        <Dialog.Close asChild><Button variant="ghost" className="icon-button" aria-label="Close dialog"><X size={19} /></Button></Dialog.Close>
      </div>{children}
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}

export function Brand({ settings }: { settings: Pick<Settings, "logo" | "appName" | "organisation"> }) {
  return <div className="brand"><div className="brand-mark">
    {settings.logo ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={settings.logo} alt="" />
    ) : <CalendarDays size={22} />}
  </div><div className="brand-text"><strong>{settings.appName}</strong><span>{settings.organisation}</span></div></div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function ErrorMessage({ message }: { message: string }) {
  return message ? <p className="form-error" role="alert">{message}</p> : null;
}
export function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  return <div className="pager"><span>{total ? (page - 1) * 25 + 1 : 0}–{Math.min(total, page * 25)} of {total}</span>
    <Button className="icon-button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></Button>
    <Button className="icon-button" aria-label="Next page" disabled={page * 25 >= total} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></Button>
  </div>;
}
export function CategoryBadge({ label, colour }: { label: string; colour: string }) {
  return <span className="category-badge" style={{ "--category": colour } as React.CSSProperties}><span />{label}</span>;
}
export function StatusBadge({ status }: { status: "normal" | "warning" | "critical" }) {
  return <span className={"staffing-badge " + status}>{status === "critical" ? "Below minimum" : status === "warning" ? "Potential shortage" : "Normal"}</span>;
}
export function InputField({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={wide ? "field wide" : "field"}><span>{label}</span>{children}</label>;
}
export const inputValue = (data: FormData, key: string) => String(data.get(key) ?? "");
