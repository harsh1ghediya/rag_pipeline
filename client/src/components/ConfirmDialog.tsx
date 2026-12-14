import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Alert } from "./common";

interface Props {
    title: string;
    confirmLabel: string;
    busyLabel: string;
    busy: boolean;
    error: string;
    children: ReactNode;
    onConfirm: () => void;
    onCancel: () => void;
}

// Mount it to open it. The native <dialog> provides the focus trap, Escape key
// and inert background.
export function ConfirmDialog({ title, confirmLabel, busyLabel, busy, error, children, onConfirm, onCancel }: Props) {
    const ref = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const dialog = ref.current;
        dialog?.showModal();
        return () => dialog?.close();
    }, []);

    return (
        <dialog
            ref={ref}
            aria-labelledby="confirm-title"
            className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl p-6 shadow-xl backdrop:bg-slate-900/50"
            onCancel={(event) => {
                event.preventDefault();
                if (!busy) {
                    onCancel();
                }
            }}
        >
            <h2 id="confirm-title" className="text-lg font-semibold">{title}</h2>
            <div className="mt-2 text-sm wrap-anywhere text-slate-600">{children}</div>
            {error && <div className="mt-4"><Alert>{error}</Alert></div>}
            <div className="mt-6 flex justify-end gap-3">
                <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
                <button type="button" className="btn-danger" disabled={busy} onClick={onConfirm}>
                    {busy ? busyLabel : confirmLabel}
                </button>
            </div>
        </dialog>
    );
}
