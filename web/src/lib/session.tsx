import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Session } from "./api.ts";

export function useSession() {
  const q = useQuery({ queryKey: ["session"], queryFn: () => api<Session>("/api/auth/session"), staleTime: 60_000 });
  return { session: q.data, signedIn: q.data?.authenticated === true, loading: q.isLoading };
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    await api("/api/auth/logout", { method: "POST" });
    await qc.invalidateQueries();
  };
}
