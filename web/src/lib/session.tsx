import { forgetShapes } from "./shape.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Capabilities, type Permission, type Session } from "./api.ts";
import { ALL_PERMISSIONS, isAdminPermission } from "../../../src/shared/access.ts";

/** Whether someone sees Admin at all: any admin permission, from their role or a group's (PARSEC-T-35.1). */
export const seesAdmin = (can: (p: Permission) => boolean) => ALL_PERMISSIONS.filter(isAdminPermission).some(can);

/** A server from before editions (PARSEC-T-23.1) can do everything a self-hosted one can. */
const SELF: Capabilities = { lan: true, bambuCloud: true, relay: true, camera: true };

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
    forgetShapes();
    await qc.invalidateQueries();
  };
}
