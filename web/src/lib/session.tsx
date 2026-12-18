import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Capabilities, type Permission, type Session } from "./api.ts";

/** A server from before editions (PARSEC-T-23.1) can do everything a self-hosted one can. */
const SELF: Capabilities = { lan: true, bambuCloud: true, relay: false, camera: true };

export function useSession() {
  const q = useQuery({ queryKey: ["session"], queryFn: () => api<Session>("/api/auth/session"), staleTime: 60_000 });
  const can = (p: Permission) => q.data?.permissions?.includes(p) ?? false;
  const caps = q.data?.capabilities ?? SELF;
  return { session: q.data, signedIn: q.data?.authenticated === true, loading: q.isLoading, can, caps, hosted: q.data?.edition === "hosted" };
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    await api("/api/auth/logout", { method: "POST" });
    await qc.invalidateQueries();
  };
}
