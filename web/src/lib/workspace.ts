import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, type ScheduleView, type Workspace } from "./api.ts";

/** The workshop at a glance (PARSEC-T-16.3): projects, printers, what needs you. Members only. */
export function useWorkspace(enabled = true) {
  return useQuery({ queryKey: ["workspace"], queryFn: () => api<Workspace>("/api/workspace"), refetchInterval: 60_000, enabled });
}

/**
 * The shared printer queues (PARSEC-T-16.5) over `days` days. With `waiting`, the plates that need filament are planned
 * too, after the rest, as if it had arrived.
 */
export function useSchedule(days = 7, enabled = true, waiting = false) {
  return useQuery({ queryKey: ["schedule", days, waiting], queryFn: () => api<ScheduleView>(`/api/schedule?days=${days}${waiting ? "&waiting=1" : ""}`), refetchInterval: 120_000, enabled, placeholderData: keepPreviousData });
}
