import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Permission, type Session } from "./api.ts";

export function useSession() {
  const q = useQuery({ queryKey: ["session"], queryFn: () => api<Session>("/api/auth/session"), staleTime: 60_000 });
  const can = (p: Permission) => q.data?.permissions?.includes(p) ?? false;
  return { session: q.data, signedIn: q.data?.authenticated === true, loading: q.isLoading, can };
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    await api("/api/auth/logout", { method: "POST" });
    await qc.invalidateQueries();
  };
}
