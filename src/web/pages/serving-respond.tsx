import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, LinkIcon } from "lucide-react";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import type { PublicAssignment } from "@shared/schemas";
import { ColorBlocks, Logo } from "../components/brand";
import { Button, Field, Textarea } from "../components/ui";
import { api, ApiError, errorMessage } from "../lib/api";
import { formatClock, formatDay } from "../lib/format";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen px-4 py-8 sm:py-14">
      <ColorBlocks className="absolute inset-x-0 top-0 h-48 sm:h-64" />
      <div className="relative mx-auto w-full max-w-md">
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-5 flex justify-center">
            <Logo className="h-11" />
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * The page behind the Yes / Can't make it links in serving emails. Opening the
 * link never answers by itself (mail scanners open links); the person taps a button.
 */
export function ServingRespondPage() {
  const token = useParams().token ?? "";
  const [params] = useSearchParams();
  const wanted = params.get("r") === "decline" ? "decline" : params.get("r") === "accept" ? "accept" : null;
  const [note, setNote] = useState("");
  const [changing, setChanging] = useState(false);
  const qc = useQueryClient();
  const path = `/public/serving/${encodeURIComponent(token)}`;
  const query = useQuery({
    queryKey: ["public-serving", token],
    queryFn: () => api.get<{ assignment: PublicAssignment }>(path).then((r) => r.assignment),
    retry: false,
    staleTime: Infinity,
  });
  const answer = useMutation({
    mutationFn: (response: "accept" | "decline") => api.post<{ assignment: PublicAssignment }>(path, { response, note }).then((r) => r.assignment),
    onSuccess: (a) => {
      qc.setQueryData(["public-serving", token], a);
      setChanging(false);
    },
  });

  if (query.isLoading) return <Shell><div className="h-48 animate-pulse" aria-busy="true" /></Shell>;
  if (query.error || !query.data) {
    const gone = query.error instanceof ApiError && query.error.status === 404;
    return (
      <Shell>
        <div className="py-6 text-center">
          <LinkIcon className="mx-auto mb-3 size-8 text-zinc-400" aria-hidden />
          <h1 className="font-semibold">{gone ? "This link has expired" : "Something went wrong"}</h1>
          <p className="mt-1 text-sm text-zinc-500">
            {gone ? "The service may have passed, or a newer email was sent. Check the FBC app under Serving, or contact the church office." : "Please try again in a moment."}
          </p>
        </div>
      </Shell>
    );
  }

  const a = query.data;
  const when = `${formatDay(a.service.date, { weekday: "long", month: "long", day: "numeric" })}${a.service.time ? ` at ${formatClock(a.service.time)}` : ""}`;
  const role = a.teamName ? `${a.positionName} (${a.teamName})` : a.positionName;
  const answered = a.status !== "pending" && !changing;
  const focus = wanted ?? "accept";

  return (
    <Shell>
      <p className="text-center text-sm text-zinc-500">Hi {a.firstName},</p>
      <h1 className="mt-1 text-center text-lg font-semibold">{answered ? (a.status === "accepted" ? "You're serving!" : "Thanks for letting us know") : "Can you serve?"}</h1>
      <div className="my-5 rounded-xl bg-zinc-50 px-4 py-3 text-center dark:bg-zinc-800/60">
        <p className="font-semibold">{role}</p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{a.service.title}</p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{when}</p>
      </div>
      {answered ? (
        <div className="text-center">
          {a.status === "accepted" ? (
            <CircleCheck className="mx-auto mb-2 size-10 text-emerald-500" aria-hidden />
          ) : (
            <CircleX className="mx-auto mb-2 size-10 text-zinc-400" aria-hidden />
          )}
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {a.status === "accepted" ? "Thank you! We'll send a reminder that week." : "We'll find someone to cover. Thank you for answering."}
          </p>
          <Button variant="ghost" size="sm" className="mt-4" onClick={() => setChanging(true)}>Change my answer</Button>
        </div>
      ) : (
        <div className="space-y-3">
          {answer.error && <p className="text-sm text-red-600">{errorMessage(answer.error)}</p>}
          <Button
            variant={focus === "accept" ? "primary" : "secondary"}
            className="h-11 w-full"
            loading={answer.isPending && answer.variables === "accept"}
            onClick={() => answer.mutate("accept")}
          >
            Yes, I can serve
          </Button>
          {focus === "decline" && (
            <Field label="Anything we should know? (optional)" htmlFor="note">
              <Textarea id="note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Out of town that weekend" />
            </Field>
          )}
          <Button
            variant={focus === "decline" ? "primary" : "secondary"}
            className="h-11 w-full"
            loading={answer.isPending && answer.variables === "decline"}
            onClick={() => answer.mutate("decline")}
          >
            I can't make it
          </Button>
        </div>
      )}
    </Shell>
  );
}
