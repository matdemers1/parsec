import { Spinner } from "../../components/bits.tsx";
import { useProject } from "../../lib/project.tsx";
import PublicProgress from "../PublicProgress.tsx";
import Plates from "./Plates.tsx";

/** A project's first tab: its plates, or for a visitor to a public one, how it's going. */
export function ProjectHome() {
  const { info } = useProject();
  if (!info) return <Spinner />;
  return info.role ? <Plates /> : <PublicProgress />;
}
