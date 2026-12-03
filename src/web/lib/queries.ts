import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AssignmentStatus, AttendanceEventType, MemberStatus, SessionKind, UserRole, UserStatus } from "@shared/constants";
import type {
  AssignmentInput,
  ScheduleResponse,
  Service,
  ServiceInput,
  ServiceItemInput,
  ServiceSummary,
  ServiceTemplate,
  ServiceTemplateInput,
  Song,
  SongImportInput,
  SongImportResult,
  SongInput,
  SongUse,
  AttendanceInput,
  AttendanceReport,
  AppAccount,
  Dashboard,
  InviteResponse,
  DirectoryResponse,
  Family,
  Group,
  MemberDetail,
  MemberInput,
  MemberSummary,
  ReportLink,
  RosterEntry,
  KioskDevice,
  SearchResult,
  Team,
} from "@shared/schemas";
import { api } from "./api";
import { uploadFamilyPhoto } from "./photo";

export type User = {
  id: number;
  email: string | null;
  phone: string | null;
  name: string | null;
  role: UserRole;
  status: UserStatus;
  memberId: number | null;
  usageOptOut: boolean;
  createdAt: string;
};

/** Anything that changes people or memberships can affect most screens; keep it simple and refetch them. */
const PEOPLE_KEYS = [["members"], ["member"], ["families"], ["family"], ["groups"], ["group"], ["teams"], ["team"], ["dashboard"]];

function useInvalidate() {
  const qc = useQueryClient();
  return (keys: unknown[][] = PEOPLE_KEYS) => Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

// ------------------------------------------------------------------- auth

export type Me = User & { sessionKind: SessionKind; sessionLabel: string | null };

export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: () =>
      api
        .get<{ user: User; session: { kind: SessionKind; label: string | null } }>("/auth/me")
        .then((r): Me => ({ ...r.user, sessionKind: r.session.kind, sessionLabel: r.session.label })),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { identifier: string; password: string }) => api.post<{ user: User }>("/auth/login", input),
    // Refetch so the session kind comes along with the user.
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/auth/logout"),
    onSettled: () => {
      qc.clear();
      qc.setQueryData(["me"], null);
    },
  });
}

// ------------------------------------------------------------------ people

export const useDashboard = () => useQuery({ queryKey: ["dashboard"], queryFn: () => api.get<Dashboard>("/dashboard") });

export const useMembers = (params: { q?: string; status?: MemberStatus } = {}) => {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.status) search.set("status", params.status);
  const qs = search.toString();
  return useQuery({
    queryKey: ["members", params],
    queryFn: () => api.get<{ members: MemberSummary[] }>(`/members${qs ? `?${qs}` : ""}`).then((r) => r.members),
    placeholderData: keepPreviousData,
  });
};

export const useMember = (id: number) =>
  useQuery({
    queryKey: ["member", id],
    queryFn: () => api.get<{ member: MemberDetail }>(`/members/${id}`).then((r) => r.member),
    enabled: id > 0,
  });

export function useSaveMember(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: Partial<MemberInput>) =>
      (id ? api.patch<{ member: MemberDetail }>(`/members/${id}`, input) : api.post<{ member: MemberDetail }>("/members", input)).then(
        (r) => r.member,
      ),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteMember() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: number) => api.delete(`/members/${id}`), onSuccess: () => invalidate() });
}

export const useFamilies = () =>
  useQuery({ queryKey: ["families"], queryFn: () => api.get<{ families: Family[] }>("/families").then((r) => r.families) });

export const useFamily = (id: number) =>
  useQuery({ queryKey: ["family", id], queryFn: () => api.get<{ family: Family }>(`/families/${id}`).then((r) => r.family) });

export function useSaveFamily(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { name?: string; memberIds?: number[] }) =>
      (id ? api.patch<{ family: Family }>(`/families/${id}`, input) : api.post<{ family: Family }>("/families", input)).then(
        (r) => r.family,
      ),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteFamily() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: number) => api.delete(`/families/${id}`), onSuccess: () => invalidate() });
}

// ---------------------------------------------------------- groups & teams

export const useGroups = () =>
  useQuery({ queryKey: ["groups"], queryFn: () => api.get<{ groups: Group[] }>("/groups").then((r) => r.groups) });

export const useGroup = (id: number) =>
  useQuery({ queryKey: ["group", id], queryFn: () => api.get<{ group: Group }>(`/groups/${id}`).then((r) => r.group) });

type GroupFields = { name?: string; meetingTime?: string | null; meetingLocation?: string | null; description?: string | null };

export function useSaveGroup(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: GroupFields) =>
      (id ? api.patch<{ group: Group }>(`/groups/${id}`, input) : api.post<{ group: Group }>("/groups", input)).then((r) => r.group),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteGroup() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: number) => api.delete(`/groups/${id}`), onSuccess: () => invalidate() });
}

export function useGroupMembership(groupId: number) {
  const invalidate = useInvalidate();
  return {
    add: useMutation({
      mutationFn: (memberId: number) => api.post(`/groups/${groupId}/members`, { memberId }),
      onSuccess: () => invalidate(),
    }),
    remove: useMutation({
      mutationFn: (memberId: number) => api.delete(`/groups/${groupId}/members/${memberId}`),
      onSuccess: () => invalidate(),
    }),
  };
}

export const useTeams = () =>
  useQuery({ queryKey: ["teams"], queryFn: () => api.get<{ teams: Team[] }>("/teams").then((r) => r.teams) });

export const useTeam = (id: number) =>
  useQuery({ queryKey: ["team", id], queryFn: () => api.get<{ team: Team }>(`/teams/${id}`).then((r) => r.team) });

type TeamFields = { name?: string; description?: string | null; leaderId?: number | null };

export function useSaveTeam(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: TeamFields) =>
      (id ? api.patch<{ team: Team }>(`/teams/${id}`, input) : api.post<{ team: Team }>("/teams", input)).then((r) => r.team),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteTeam() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: number) => api.delete(`/teams/${id}`), onSuccess: () => invalidate() });
}

export function useTeamMembership(teamId: number) {
  const invalidate = useInvalidate();
  return {
    add: useMutation({
      mutationFn: (input: { memberId: number; role?: string | null }) => api.post(`/teams/${teamId}/members`, input),
      onSuccess: () => invalidate(),
    }),
    setRole: useMutation({
      mutationFn: ({ memberId, role }: { memberId: number; role: string | null }) =>
        api.patch(`/teams/${teamId}/members/${memberId}`, { role }),
      onSuccess: () => invalidate(),
    }),
    remove: useMutation({
      mutationFn: (memberId: number) => api.delete(`/teams/${teamId}/members/${memberId}`),
      onSuccess: () => invalidate(),
    }),
  };
}

// -------------------------------------------------------------- attendance

export const useAttendance = (eventType?: AttendanceEventType) =>
  useQuery({
    queryKey: ["attendance", eventType ?? "all"],
    queryFn: () =>
      api.get<{ reports: AttendanceReport[] }>(`/attendance${eventType ? `?eventType=${eventType}` : ""}`).then((r) => r.reports),
    placeholderData: keepPreviousData,
  });

export function useSaveAttendance(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: AttendanceInput) =>
      id ? api.patch<{ report: AttendanceReport }>(`/attendance/${id}`, input) : api.post<{ report: AttendanceReport }>("/attendance", input),
    onSuccess: () => invalidate([["attendance"], ["dashboard"]]),
  });
}

export function useDeleteAttendance() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/attendance/${id}`),
    onSuccess: () => invalidate([["attendance"], ["dashboard"]]),
  });
}

export const useReportLinks = () =>
  useQuery({
    queryKey: ["report-links"],
    queryFn: () => api.get<{ links: ReportLink[] }>("/report-links").then((r) => r.links),
    staleTime: Infinity,
  });

export function useRotateReportLink() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (eventType: string) => api.post(`/report-links/${eventType}/rotate`),
    onSuccess: () => invalidate([["report-links"]]),
  });
}

// ------------------------------------------------------ search & settings

export const useSearch = (q: string) =>
  useQuery({
    queryKey: ["search", q],
    queryFn: () => api.get<SearchResult>(`/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 0,
    placeholderData: keepPreviousData,
  });

export const useUsers = (enabled: boolean) =>
  useQuery({ queryKey: ["users"], queryFn: () => api.get<{ users: User[] }>("/users").then((r) => r.users), enabled });

export function useCreateUser() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { email: string; name: string; role: UserRole; password: string }) => api.post("/users", input),
    onSuccess: () => invalidate([["users"]]),
  });
}

export function useUpdateUser() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: number; role?: UserRole; name?: string | null }) => api.patch(`/users/${id}`, input),
    onSuccess: () => invalidate([["users"], ["me"]]),
  });
}

export function useDeleteUser() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: number) => api.delete(`/users/${id}`), onSuccess: () => invalidate([["users"]]) });
}

// ------------------------------------------------------------ kids check-in

export const useRoster = (date?: string) =>
  useQuery({
    queryKey: ["roster", date ?? "today"],
    queryFn: () =>
      api.get<{ serviceDate: string; today: string; entries: RosterEntry[] }>(`/checkin/roster${date ? `?date=${date}` : ""}`),
    // Kids arrive and leave all morning; keep the volunteer's screen current.
    refetchInterval: (q) => (q.state.data && q.state.data.serviceDate !== q.state.data.today ? false : 15_000),
    placeholderData: keepPreviousData,
  });

export function useCheckout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (checkinIds: number[]) => api.post<{ checkedOut: number }>("/checkin/checkout", { checkinIds }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["roster"] }),
  });
}

export function useUndoCheckout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.post(`/checkin/checkins/${id}/undo-checkout`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["roster"] }),
  });
}

export const useKiosks = (enabled: boolean) =>
  useQuery({ queryKey: ["kiosks"], queryFn: () => api.get<{ kiosks: KioskDevice[] }>("/checkin/kiosks").then((r) => r.kiosks), enabled });

export function useDeleteKiosk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/checkin/kiosks/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["kiosks"] }),
  });
}

// ---------------------------------------------------------------- directory

export const useDirectory = (statuses: MemberStatus[]) =>
  useQuery({
    queryKey: ["directory", [...statuses].sort().join(",")],
    queryFn: () => api.get<DirectoryResponse>(`/directory?statuses=${statuses.join(",")}`),
    placeholderData: keepPreviousData,
  });

const PHOTO_KEYS = [["directory"], ["families"], ["family"]];

export function useFamilyPhoto(familyId: number) {
  const invalidate = useInvalidate();
  return {
    upload: useMutation({ mutationFn: (file: File) => uploadFamilyPhoto(familyId, file), onSuccess: () => invalidate(PHOTO_KEYS) }),
    remove: useMutation({ mutationFn: () => api.delete(`/families/${familyId}/photo`), onSuccess: () => invalidate(PHOTO_KEYS) }),
  };
}

// ------------------------------------------------------------- app accounts

export const useAppAccounts = (status: UserStatus | "all", enabled = true) =>
  useQuery({
    queryKey: ["app-accounts", status],
    queryFn: () => api.get<{ accounts: AppAccount[]; pendingCount: number }>(`/app-accounts?status=${status}`),
    enabled,
    placeholderData: keepPreviousData,
  });

const ACCOUNT_KEYS = [["app-accounts"], ["member"], ["members"], ["families"], ["family"], ["directory"], ["dashboard"]];

export function useAppAccountActions() {
  const invalidate = useInvalidate();
  const done = { onSuccess: () => invalidate(ACCOUNT_KEYS) };
  return {
    approve: useMutation({
      mutationFn: ({ id, ...input }: { id: number; memberId: number } | { id: number; createMember: true }) =>
        api.post(`/app-accounts/${id}/approve`, input),
      ...done,
    }),
    reject: useMutation({ mutationFn: (id: number) => api.post(`/app-accounts/${id}/reject`), ...done }),
    setStatus: useMutation({
      mutationFn: ({ id, status }: { id: number; status: "active" | "disabled" }) => api.post(`/app-accounts/${id}/status`, { status }),
      ...done,
    }),
    invite: useMutation({ mutationFn: (memberId: number) => api.post<InviteResponse>(`/members/${memberId}/app-invite`), ...done }),
    /** Link any login (e.g. a staff login) to a person, or unlink it with memberId: null. */
    link: useMutation({
      mutationFn: ({ id, memberId }: { id: number; memberId: number | null }) => api.post(`/app-accounts/${id}/link`, { memberId }),
      onSuccess: () => invalidate([...ACCOUNT_KEYS, ["users"], ["me"]]),
    }),
  };
}

// --------------------------------------------- songs, services & scheduling


const PLANNING_KEYS = [["services"], ["service"], ["schedule"], ["songs"], ["song"]];

export const useSongs = (params: { q?: string; archived?: "true" | "false" | "all" } = {}) =>
  useQuery({
    queryKey: ["songs", params],
    queryFn: () => {
      const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
      return api.get<{ songs: Song[] }>(`/songs${qs.size ? `?${qs}` : ""}`).then((r) => r.songs);
    },
    placeholderData: keepPreviousData,
  });

export const useSong = (id: number) =>
  useQuery({ queryKey: ["song", id], queryFn: () => api.get<{ song: Song; uses: SongUse[] }>(`/songs/${id}`) });

export function useSaveSong(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: Partial<SongInput>) =>
      (id ? api.patch<{ song: Song }>(`/songs/${id}`, input) : api.post<{ song: Song }>("/songs", input)).then((r) => r.song),
    onSuccess: () => invalidate(PLANNING_KEYS),
  });
}

export function useDeleteSong() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: number) => api.delete(`/songs/${id}`), onSuccess: () => invalidate(PLANNING_KEYS) });
}

export function useImportSongs() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: SongImportInput) => api.post<SongImportResult>("/songs/import", input),
    onSuccess: (_r, input) => (input.dryRun === false ? invalidate(PLANNING_KEYS) : undefined),
  });
}

export const useTemplates = () =>
  useQuery({
    queryKey: ["service-templates"],
    queryFn: () => api.get<{ templates: ServiceTemplate[] }>("/service-templates").then((r) => r.templates),
  });

export const useTemplate = (id: number) =>
  useQuery({
    queryKey: ["service-template", id],
    queryFn: () => api.get<{ template: ServiceTemplate }>(`/service-templates/${id}`).then((r) => r.template),
    enabled: id > 0,
  });

export function useSaveTemplate(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: Partial<ServiceTemplateInput>) =>
      (id
        ? api.patch<{ template: ServiceTemplate }>(`/service-templates/${id}`, input)
        : api.post<{ template: ServiceTemplate }>("/service-templates", input)
      ).then((r) => r.template),
    onSuccess: () => invalidate([["service-templates"], ["service-template"]]),
  });
}

export function useDeleteTemplate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/service-templates/${id}`),
    onSuccess: () => invalidate([["service-templates"], ["service-template"]]),
  });
}

export const useServices = (params: { from?: string; to?: string } = {}) =>
  useQuery({
    queryKey: ["services", params],
    queryFn: () => {
      const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
      return api.get<{ services: ServiceSummary[] }>(`/services${qs.size ? `?${qs}` : ""}`).then((r) => r.services);
    },
  });

export const useService = (id: number) =>
  useQuery({ queryKey: ["service", id], queryFn: () => api.get<{ service: Service }>(`/services/${id}`).then((r) => r.service) });

export const useSchedule = (params: { from: string; to: string; teamId?: number }) =>
  useQuery({
    queryKey: ["schedule", params],
    queryFn: () => {
      const qs = new URLSearchParams({ from: params.from, to: params.to, ...(params.teamId ? { teamId: String(params.teamId) } : {}) });
      return api.get<ScheduleResponse>(`/schedule?${qs}`).then((r) => r.services);
    },
    placeholderData: keepPreviousData,
  });

export function useCreateService() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: ServiceInput) => api.post<{ service: Service }>("/services", input).then((r) => r.service),
    onSuccess: () => invalidate(PLANNING_KEYS),
  });
}

export function useBatchServices() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { templateId: number; from: string; through: string; weekday?: number }) =>
      api.post<{ services: ServiceSummary[] }>("/services/batch", input).then((r) => r.services),
    onSuccess: () => invalidate(PLANNING_KEYS),
  });
}

/** Every change to a service plan returns the whole plan; put it straight in the cache. */
export function useServiceActions(id: number) {
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const done = (service: Service) => {
    qc.setQueryData(["service", id], service);
    void invalidate([["services"], ["schedule"], ["songs"], ["song"]]);
  };
  const useAction = <A>(fn: (arg: A) => Promise<{ service: Service }>) =>
    useMutation({ mutationFn: (arg: A) => fn(arg).then((r) => r.service), onSuccess: done });
  const m = useAction;
  return {
    update: m((input: Partial<ServiceInput>) => api.patch(`/services/${id}`, input)),
    publish: useMutation({
      mutationFn: () => api.post<{ service: Service; notified: number }>(`/services/${id}/publish`),
      onSuccess: (r) => done(r.service),
    }),
    unpublish: m(() => api.post(`/services/${id}/unpublish`)),
    addItem: m((input: Partial<ServiceItemInput>) => api.post(`/services/${id}/items`, input)),
    updateItem: m(({ itemId, ...input }: Partial<ServiceItemInput> & { itemId: number }) => api.patch(`/services/${id}/items/${itemId}`, input)),
    removeItem: m((itemId: number) => api.delete(`/services/${id}/items/${itemId}`).then(() => api.get(`/services/${id}`))),
    reorder: m((ids: number[]) => api.put(`/services/${id}/items/order`, { ids })),
    addAssignment: m((input: Partial<AssignmentInput>) => api.post(`/services/${id}/assignments`, input)),
    updateAssignment: m(
      ({ assignmentId, ...input }: { assignmentId: number; memberId?: number | null; positionName?: string; teamId?: number | null; status?: AssignmentStatus }) =>
        api.patch(`/assignments/${assignmentId}`, input),
    ),
    removeAssignment: m((assignmentId: number) => api.delete(`/assignments/${assignmentId}`).then(() => api.get(`/services/${id}`))),
    resend: useMutation({ mutationFn: (assignmentId: number) => api.post<{ sent: boolean }>(`/assignments/${assignmentId}/resend`) }),
    saveAsTemplate: useMutation({
      mutationFn: (name: string) => api.post<{ template: ServiceTemplate }>(`/services/${id}/save-as-template`, { name }).then((r) => r.template),
      onSuccess: () => invalidate([["service-templates"]]),
    }),
    remove: useMutation({ mutationFn: () => api.delete(`/services/${id}`), onSuccess: () => invalidate(PLANNING_KEYS) }),
  };
}

/** For the schedule matrix, where cells belong to many services. */
export function useAssignmentActions() {
  const invalidate = useInvalidate();
  const after = () => invalidate([["services"], ["service"], ["schedule"]]);
  return {
    add: useMutation({
      mutationFn: ({ serviceId, ...input }: Partial<AssignmentInput> & { serviceId: number }) => api.post(`/services/${serviceId}/assignments`, input),
      onSuccess: after,
    }),
    update: useMutation({
      mutationFn: ({ assignmentId, ...input }: { assignmentId: number; memberId?: number | null; status?: AssignmentStatus }) =>
        api.patch(`/assignments/${assignmentId}`, input),
      onSuccess: after,
    }),
    remove: useMutation({ mutationFn: (assignmentId: number) => api.delete(`/assignments/${assignmentId}`), onSuccess: after }),
  };
}
