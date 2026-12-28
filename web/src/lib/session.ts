import { useQuery } from "@tanstack/react-query";
import type { SessionInfo, SessionUser } from "@torsi/shared";
import { api } from "./api";

export const useSession = () => useQuery({ queryKey: ["session"], queryFn: () => api.get<SessionInfo>("/session"), staleTime: Infinity });

/** The signed-in person. Only used inside pages that need a session. */
export function useUser(): SessionUser {
  const user = useSession().data?.user;
  if (!user) throw new Error("This page needs a signed-in user");
  return user;
}

export const useManages = () => useUser().role !== "technician";
