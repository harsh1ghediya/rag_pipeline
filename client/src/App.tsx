import { useCallback, useEffect, useState } from "react";
import { ApiError, api, errorMessage, setSessionExpiredHandler } from "./api";
import { ChatPage } from "./components/ChatPage";
import { Alert, Layout, Spinner } from "./components/common";
import { LoginPage } from "./components/LoginPage";
import { ProcessingPage } from "./components/ProcessingPage";
import { UploadPage } from "./components/UploadPage";
import type { DocumentState } from "./types";

const POLL_INTERVAL_MS = 1500;

type Session = "checking" | "signed-out" | "signed-in" | "unreachable";

// Decides which screen to show. The backend is the source of truth: `state` is
// only ever a copy of its latest answer.
export function App() {
    const [session, setSession] = useState<Session>("checking");
    const [state, setState] = useState<DocumentState | null>(null);
    const [notice, setNotice] = useState("");

    const refresh = useCallback(async () => {
        try {
            setState(await api.getDocument());
            setSession("signed-in");
            setNotice("");
        } catch (error) {
            // A 401 is handled by the session handler below.
            if (!(error instanceof ApiError && error.status === 401)) {
                setNotice(errorMessage(error));
                setSession((current) => (current === "checking" ? "unreachable" : current));
            }
        }
    }, []);

    useEffect(() => {
        setSessionExpiredHandler(() => {
            setState(null);
            setSession((current) => {
                setNotice(current === "signed-in" ? "Your session has expired. Please log in again." : "");
                return "signed-out";
            });
        });
        // Requires a valid session, so this both verifies it and loads the
        // document in one request.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void refresh();
    }, [refresh]);

    // Poll while the backend is working on the document.
    const status = state?.document?.status;
    const isWorking = status === "uploading" || status === "processing";
    useEffect(() => {
        if (session !== "signed-in" || !isWorking) {
            return;
        }
        let timer: number;
        let stopped = false;
        const poll = async () => {
            await refresh();
            if (!stopped) {
                timer = window.setTimeout(poll, POLL_INTERVAL_MS);
            }
        };
        timer = window.setTimeout(poll, POLL_INTERVAL_MS);
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [session, isWorking, refresh]);

    const logout = async () => {
        try {
            await api.logout();
        } catch (error) {
            if (!(error instanceof ApiError && error.status === 401)) {
                setNotice(errorMessage(error));
                return;
            }
        }
        setState(null);
        setNotice("");
        setSession("signed-out");
    };

    if (session === "signed-out") {
        return <LoginPage notice={notice} onLoggedIn={refresh} />;
    }
    if (session === "unreachable") {
        return (
            <Layout>
                <div className="card mx-auto w-full max-w-md space-y-4">
                    <Alert>{notice}</Alert>
                    <button type="button" className="btn-primary" onClick={() => void refresh()}>Try again</button>
                </div>
            </Layout>
        );
    }
    if (session === "checking" || !state) {
        return <Layout><Spinner label="Loading…" /></Layout>;
    }

    const { document, limits } = state;
    if (document?.status === "completed") {
        return (
            <ChatPage
                key={document.id}
                document={document}
                notice={notice}
                onCleared={refresh}
                onStale={refresh}
                onLogout={logout}
            />
        );
    }
    return (
        <Layout onLogout={logout}>
            <div className="mx-auto w-full max-w-xl space-y-4">
                {notice && <Alert>{notice}</Alert>}
                {document
                    ? <ProcessingPage document={document} onChanged={refresh} />
                    : <UploadPage limits={limits} onUploaded={setState} onConflict={refresh} />}
            </div>
        </Layout>
    );
}
