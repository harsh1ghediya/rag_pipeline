import { useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "../api";
import { Alert, Layout } from "./common";

interface Props {
    notice: string;
    onLoggedIn: () => Promise<void>;
}

export function LoginPage({ notice, onLoggedIn }: Props) {
    const [password, setPassword] = useState("");
    const [visible, setVisible] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await api.login(password);
            await onLoggedIn();
        } catch (loginError) {
            setError(errorMessage(loginError));
        } finally {
            setBusy(false);
        }
    };

    const message = error || notice;

    return (
        <Layout>
            <form onSubmit={submit} className="card mx-auto w-full max-w-sm space-y-4">
                <h2 className="text-lg font-semibold">Log in</h2>
                {message && <Alert>{message}</Alert>}
                <div className="space-y-1">
                    <label htmlFor="password" className="block text-sm font-medium">Password</label>
                    <div className="flex gap-2">
                        <input
                            id="password"
                            type={visible ? "text" : "password"}
                            autoComplete="current-password"
                            autoFocus
                            required
                            maxLength={200}
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2"
                        />
                        <button
                            type="button"
                            className="btn-secondary"
                            aria-label={visible ? "Hide password" : "Show password"}
                            onClick={() => setVisible(!visible)}
                        >
                            {visible ? "Hide" : "Show"}
                        </button>
                    </div>
                </div>
                <button type="submit" className="btn-primary w-full" disabled={busy || !password}>
                    {busy ? "Logging in…" : "Log in"}
                </button>
            </form>
        </Layout>
    );
}
