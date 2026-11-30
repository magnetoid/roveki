"use client";

import { useState } from "react";
import { LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, ModalFooter, ModalHeader } from "@/components/ui/modal";

/**
 * Styled replacement for `window.confirm()`. Render it alongside the trigger
 * and flip `open` from the click handler:
 *
 *   const [confirming, setConfirming] = useState(false);
 *   <Button onClick={() => setConfirming(true)}>Delete</Button>
 *   <ConfirmDialog open={confirming} title="Delete note?" destructive
 *     onConfirm={doDelete} onClose={() => setConfirming(false)} />
 *
 * `onConfirm` may be async; the dialog shows a spinner and blocks dismissal
 * until it settles, then closes itself.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const close = () => !pending && onClose();
  const confirm = async () => {
    setPending(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open={open} onClose={close} size="md" closeOnBackdrop={!pending}>
      <ModalHeader title={title} onClose={close} />
      {description ? (
        <div className="px-6.5 py-2 text-sm leading-[1.5] text-muted-foreground">{description}</div>
      ) : null}
      <ModalFooter>
        {/* Focus lands on the SAFE action: Enter/Space never destroys by default,
            and Tab reaches Confirm in one step. */}
        <Button variant="outline" onClick={close} disabled={pending} autoFocus>
          Cancel
        </Button>
        <Button variant={destructive ? "destructive" : "default"} onClick={confirm} disabled={pending}>
          {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
          {confirmLabel}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/**
 * Styled replacement for `window.prompt()`. Submits on Enter; `onSubmit`
 * receives the trimmed value (may be empty when `allowEmpty`).
 */
export function InputDialog({
  open,
  title,
  description,
  label,
  placeholder,
  initialValue = "",
  submitLabel = "Save",
  allowEmpty = false,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  submitLabel?: string;
  allowEmpty?: boolean;
  onSubmit: (value: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const close = () => !pending && onClose();
  const submit = async (form: FormData) => {
    const value = String(form.get("value") ?? "").trim();
    if (!value && !allowEmpty) return;
    setPending(true);
    try {
      await onSubmit(value);
      onClose();
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open={open} onClose={close} size="md" closeOnBackdrop={!pending}>
      <ModalHeader title={title} description={description} onClose={close} />
      {/* key remount resets the uncontrolled input each time the dialog opens */}
      <form
        key={String(open)}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <div className="space-y-2 px-6.5 py-4">
          {label ? <label className="text-sm font-medium">{label}</label> : null}
          <Input name="value" defaultValue={initialValue} placeholder={placeholder} autoFocus />
        </div>
        <ModalFooter>
          <Button type="button" variant="outline" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
            {submitLabel}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
