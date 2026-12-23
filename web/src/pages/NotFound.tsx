import { Link } from "react-router-dom";
import { PageHead } from "../components/ui.tsx";

/** An address that goes nowhere: an old link, a typo. Signed out, the sign-in page takes it. */
export default function NotFound() {
  return (
    <div className="space-y-5">
      <PageHead title="There's nothing here" sub="The link may be old, or the address has a typo." />
      <div className="flex flex-wrap gap-2">
        <Link className="btn-ghost" to="/">
          Go to Today
        </Link>
        <Link className="btn-ghost" to="/projects">
          Projects
        </Link>
      </div>
    </div>
  );
}
