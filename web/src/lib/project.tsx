import { useQuery } from "@tanstack/react-query";
import { useMatch } from "react-router-dom";
import { api, ApiError, type ProjectInfo } from "./api.ts";
import { useSession } from "./session.tsx";

/**
 * The project a page is about (PARSEC-REQ-019): /p/<slug>/… names one; the site's root is the default project.
 * Every project API call goes through `base`, every source file through `files`, and every in-project link through
 * `to()`, so the same pages serve both.
 */
export function useProject() {
  // useMatch, not useParams: the layout sits above the /p/:slug route and still needs the slug.
  const slug = useMatch("/p/:slug/*")?.params.slug;
  const base = slug ? `/api/p/${slug}` : "/api";
  const files = slug ? `/files/p/${slug}` : "/files";
  const to = (path: string) => (slug ? `/p/${slug}${path === "/" ? "" : path}` : path);
  // retryOnMount off: a refetch clears the error while it runs, so "missing" would flicker, the page under the gate
  // would remount, its mount would refetch, and so on, hundreds of times a second.
  // Hosted Parsec has no default project (PARSEC-T-23.3), and a self-hosted one may have none (a new install, or its
  // first project deleted): outside /p/<slug> there's then nothing to ask for.
  const { hosted, session } = useSession();
  const q = useQuery({
    queryKey: [base, "project"],
    queryFn: () => api<ProjectInfo>(`${base}/project`),
    enabled: Boolean(slug) || (!hosted && session?.defaultProject !== false),
    staleTime: 60_000,
    retryOnMount: false,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
  });
  const info = q.data;
  const role = info?.role ?? null;
  return {
    slug: slug ?? null,
    base,
    files,
    to,
    info,
    missing: q.error instanceof ApiError && q.error.status === 404,
    role,
    canEdit: role === "owner" || role === "edit",
    isOwner: role === "owner",
    falcon: info?.kind === "falcon",
  };
}
