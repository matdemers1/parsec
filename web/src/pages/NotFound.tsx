import { Link } from "react-router-dom";
import { PageHead } from "../components/ui.tsx";
import { useSession } from "../lib/session.tsx";

/** An address that goes nowhere: an old link, or a typo. */
export default function NotFound() {
  const { signedIn } = useSession();
  return (
    <div className="space-y-5">
      <PageHead title="Page not found" sub="The link may be old, or the address has a typo." />
      <div className="flex flex-wrap gap-2">
        <Link className="btn-primary" to="/">
          Go to Home
        </Link>
        {signedIn ? (
          <Link className="btn-ghost" to="/projects">
            Projects
          </Link>
        ) : (
          <Link className="btn-ghost" to="/signin">
            Sign in
          </Link>
        )}
      </div>
    </div>
  );
}
