import type { ReactNode } from "react";

export function Layout({ children, onLogout }: { children: ReactNode; onLogout?: () => void }) {
    return (
        <div className="flex min-h-dvh flex-col">
            <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
                <h1 className="font-semibold">Document Q&amp;A</h1>
                {onLogout && (
                    <button type="button" className="btn-secondary" onClick={onLogout}>Log out</button>
                )}
            </header>
            <main className="flex flex-1 flex-col justify-center px-4 py-8">{children}</main>
        </div>
    );
}

export function Alert({ children }: { children: ReactNode }) {
    return (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {children}
        </div>
    );
}

export function Spinner({ label }: { label: string }) {
    return (
        <div role="status" className="flex items-center justify-center gap-3 text-sm text-slate-600">
            <span
                aria-hidden
                className="size-5 animate-spin rounded-full border-2 border-slate-300 border-t-teal-700 motion-reduce:animate-none"
            />
            {label}
        </div>
    );
}

// `value` is a fraction from 0 to 1; leave it out when progress is unknown.
export function ProgressBar({ label, value }: { label: string; value?: number }) {
    const percent = value === undefined ? undefined : Math.round(value * 100);
    return (
        <div className="space-y-2">
            <div className="flex justify-between text-sm text-slate-600">
                <span>{label}</span>
                {percent !== undefined && <span className="tabular-nums">{percent}%</span>}
            </div>
            <div
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="h-2 overflow-hidden rounded-full bg-slate-200"
            >
                <div
                    className={`h-full rounded-full bg-teal-700 transition-[width] ${percent === undefined ? "w-1/3 animate-pulse" : ""}`}
                    style={percent === undefined ? undefined : { width: `${percent}%` }}
                />
            </div>
        </div>
    );
}
