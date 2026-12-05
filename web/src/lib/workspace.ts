import { useQuery } from "@tanstack/react-query";
import { api, type ScheduleView, type Workspace } from "./api.ts";

/** The workshop at a glance (PARSEC-T-16.3): projects, printers, what needs you. Members only. */
export function useWorkspace(enabled = true) {
  return useQuery({ queryKey: ["workspace"], queryFn: () => api<Workspace>("/api/workspace"), refetchInterval: 60_000, enabled });
}

/** The shared printer queues (PARSEC-T-16.5) over `days` days. Members only. */
export function useSchedule(days = 7, enabled = true) {
  return useQuery({ queryKey: ["schedule", days], queryFn: () => api<ScheduleView>(`/api/schedule?days=${days}`), refetchInterval: 120_000, enabled });
}
