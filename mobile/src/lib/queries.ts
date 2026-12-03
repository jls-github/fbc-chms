import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Blockout, ChatList, LeaderSchedule, MyServing, Sermon, ServingService, Song } from "@shared/schemas";
import { api } from "./api";

export const useSermons = () =>
  useQuery({
    queryKey: ["sermons"],
    queryFn: () => api.get<{ sermons: Sermon[]; stale: boolean }>("/app/sermons"),
    staleTime: 10 * 60_000,
  });

/** My group and team chats. */
export const useChats = (refetchInterval = 30_000) =>
  useQuery({ queryKey: ["chats"], queryFn: () => api.get<ChatList>("/app/chats"), refetchInterval });

export const unreadCount = (chats: ChatList | undefined) =>
  [...(chats?.groups ?? []), ...(chats?.teams ?? [])].reduce((n, c) => n + c.unread, 0);

// ------------------------------------------------------------------ serving

/** My upcoming serving, blockout dates and the teams I lead. */
export const useServing = (refetchInterval = 60_000) =>
  useQuery({ queryKey: ["serving"], queryFn: () => api.get<MyServing>("/app/serving"), refetchInterval });

export const pendingCount = (serving: MyServing | undefined) => serving?.assignments.filter((a) => a.status === "pending").length ?? 0;

export const useServingService = (id: number) =>
  useQuery({ queryKey: ["serving-service", id], queryFn: () => api.get<{ service: ServingService }>(`/app/serving/services/${id}`).then((r) => r.service) });

export const useLeaderSchedule = (teamId: number) =>
  useQuery({ queryKey: ["leader-schedule", teamId], queryFn: () => api.get<LeaderSchedule>(`/app/serving/teams/${teamId}`) });

export const useSongSearch = (q: string, enabled: boolean) =>
  useQuery({
    queryKey: ["song-search", q],
    queryFn: () => api.get<{ songs: Song[] }>(`/app/serving/songs${q ? `?q=${encodeURIComponent(q)}` : ""}`).then((r) => r.songs),
    enabled,
  });

function useServingInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all(["serving", "serving-service", "leader-schedule"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export function useServingActions() {
  const invalidate = useServingInvalidate();
  return {
    respond: useMutation({
      mutationFn: ({ id, response, note }: { id: number; response: "accept" | "decline"; note?: string }) =>
        api.post(`/app/serving/assignments/${id}/respond`, { response, note }),
      onSuccess: invalidate,
    }),
    addBlockout: useMutation({
      mutationFn: (input: { startDate: string; endDate: string; note?: string }) => api.post<{ blockout: Blockout }>("/app/serving/blockouts", input),
      onSuccess: invalidate,
    }),
    removeBlockout: useMutation({ mutationFn: (id: number) => api.delete(`/app/serving/blockouts/${id}`), onSuccess: invalidate }),
    /** Team leaders */
    assign: useMutation({
      mutationFn: ({ assignmentId, memberId }: { assignmentId: number; memberId: number | null }) =>
        api.patch(`/app/serving/team-assignments/${assignmentId}`, { memberId }),
      onSuccess: invalidate,
    }),
    addSlot: useMutation({
      mutationFn: ({ teamId, serviceId, positionName }: { teamId: number; serviceId: number; positionName: string }) =>
        api.post(`/app/serving/teams/${teamId}/services/${serviceId}/assignments`, { positionName }),
      onSuccess: invalidate,
    }),
    removeSlot: useMutation({ mutationFn: (assignmentId: number) => api.delete(`/app/serving/team-assignments/${assignmentId}`), onSuccess: invalidate }),
    setSong: useMutation({
      mutationFn: ({ serviceId, itemId, songId, songKey }: { serviceId: number; itemId: number; songId: number | null; songKey?: string | null }) =>
        api.patch(`/app/serving/services/${serviceId}/items/${itemId}`, { songId, ...(songKey !== undefined ? { songKey } : {}) }),
      onSuccess: invalidate,
    }),
  };
}
