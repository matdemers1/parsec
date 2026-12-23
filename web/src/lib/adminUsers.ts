import { useQuery } from "@tanstack/react-query";
import { api, type AdminUser } from "./api.ts";

/** Everyone with an account, and how many wait for an answer: requests, and people who can't sign in. */
export const useUsers = (enabled = true) => useQuery({ queryKey: ["admin", "users"], queryFn: () => api<{ users: AdminUser[]; pending: number }>("/api/admin/users"), enabled });

export const download = (href: string) => {
  const a = document.createElement("a");
  a.href = href;
  a.download = "";
  a.click();
};
