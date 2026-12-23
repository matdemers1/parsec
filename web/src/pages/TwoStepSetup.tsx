import { Navigate, useNavigate } from "react-router-dom";
import { twoStepOverdue } from "../components/Layout.tsx";
import { Outside } from "../components/Outside.tsx";
import { TwoStep } from "../components/TwoStep.tsx";
import { BRAND } from "../lib/brand.ts";
import { date } from "../lib/format.ts";
import { useSession, useSignOut } from "../lib/session.tsx";

/** Setting up two-step sign-in: right after an invite, or when this server's rules ask for it (PARSEC-T-34.4). */
export default function TwoStepSetup() {
  const { session, signedIn, loading } = useSession();
  const nav = useNavigate();
  const signOut = useSignOut();
  const overdue = twoStepOverdue(session);
  if (loading) return <Outside title="Set up two-step sign-in" />;
  if (!signedIn) return <Navigate to="/signin?next=%2Ftwo-step" replace />;
  const due = session?.twoFactorDue ? new Date(session.twoFactorDue) : null;
  const note = overdue
    ? `${BRAND.name} asks for it now, so nothing else opens until it's on.`
    : due && !session?.totpEnrolled
      ? `You need it from ${date(due.toISOString())}.`
      : "A code from your phone, as well as your password.";
  return (
    <Outside title="Set up two-step sign-in" note={note}>
      <TwoStep big onDone={() => nav("/")} onCancel={overdue ? undefined : () => nav("/")} />
      {overdue && (
        <button type="button" className="link text-sm font-medium" onClick={() => void signOut().then(() => nav("/signin"))}>
          Sign out
        </button>
      )}
    </Outside>
  );
}
