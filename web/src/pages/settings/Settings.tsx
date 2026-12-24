import { Navigate, useLocation, useParams } from "react-router-dom";
import { Spinner } from "../../components/bits.tsx";
import { Hold } from "../../components/Hold.tsx";
import { LinkTabs, PageHead } from "../../components/ui.tsx";
import { useSession } from "../../lib/session.tsx";
import { Connections } from "./Connections.tsx";
import { SignInSettings } from "./SignIn.tsx";
import { YouSettings } from "./You.tsx";

/** Where each section of the old one-page settings went, so links to #relays and the like still land. */
const MOVED: Record<string, string> = {
  security: "security", data: "security", storage: "security", plan: "security", // where you're signed in, and what's yours
  bambu: "connections", relays: "connections", api: "connections",
  alerts: "messages", "hands-on": "hours",
  appearance: "", print: "", electricity: "", printers: "", admin: "",
};

/**
 * Settings: yours alone (PARSEC-T-46.1). Rows of what each thing is and what it's set to; the ones with more to them
 * (messages, when you're around) have a page each.
 */
export default function Settings() {
  const { signedIn, loading } = useSession();
  const { tab } = useParams();
  const { hash, pathname } = useLocation();
  const to = MOVED[hash.slice(1)];
  if (loading) return <Spinner />;
  if (!signedIn) return <p className="text-sm text-fg-muted">Sign in to see your settings.</p>;
  if (pathname === "/account" && to) return <Navigate to={`/account/${to}${hash}`} replace />;
  if (tab === "alerts") return <Navigate to="/account/messages" replace />;
  if (tab && tab !== "security" && tab !== "connections") return <Navigate to="/account" replace />;
  return (
    <div className="space-y-5">
      <PageHead title="Settings" sub="Just for you." />
      <LinkTabs
        label="Settings"
        tabs={[
          { to: "/account", label: "You", end: true },
          { to: "/account/security", label: "Sign-in" },
          { to: "/account/connections", label: "Connections" },
        ]}
      />
      <Hold name={`tab ${pathname}`}><div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">{tab === "security" ? <SignInSettings /> : tab === "connections" ? <Connections /> : <YouSettings />}</div></Hold>
    </div>
  );
}
