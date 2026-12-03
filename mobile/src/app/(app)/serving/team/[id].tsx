import { Ionicons } from "@expo/vector-icons";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Assignment, LeaderSchedule } from "@shared/schemas";
import { Card, confirm, ErrorView, Loading } from "../../../../components/ui";
import { errorMessage } from "../../../../lib/api";
import { clock, serviceDay } from "../../../../lib/format";
import { useLeaderSchedule, useServingActions } from "../../../../lib/queries";
import { fonts, useTheme, type Theme } from "../../../../lib/theme";

const statusColor = (t: Theme, a: Assignment) => (a.status === "accepted" ? t.success : a.status === "declined" ? t.danger : t.muted);
const statusLabel = { pending: "Waiting", accepted: "Confirmed", declined: "Can't make it" } as const;

function Slot({ a, roster, busyIds }: { a: Assignment; roster: LeaderSchedule["roster"]; busyIds: Set<number> }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const actions = useServingActions();
  const fail = (e: unknown) => void confirm("Couldn't save", errorMessage(e));
  return (
    <View style={[styles.slot, { borderColor: t.border }]}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.muted, fontSize: 13 }}>{a.positionName}</Text>
          <Text style={{ color: a.member ? t.text : t.accent, fontSize: 16, fontWeight: "600" }}>
            {a.member ? `${a.member.firstName} ${a.member.lastName}` : "Needs someone"}
          </Text>
          {a.conflicts.map((c) => (
            <Text key={c} style={{ color: t.accent, fontSize: 12 }}>⚠ {c}</Text>
          ))}
        </View>
        {a.member && <Text style={{ color: statusColor(t, a), fontSize: 13, fontWeight: "600" }}>{statusLabel[a.status]}</Text>}
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={t.faint} />
      </Pressable>
      {open && (
        <View style={{ marginTop: 8, gap: 2 }}>
          {roster.map((p) => (
            <Pressable
              key={p.id}
              onPress={() => actions.assign.mutate({ assignmentId: a.id, memberId: p.id }, { onSuccess: () => setOpen(false), onError: fail })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.option, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name={a.member?.id === p.id ? "radio-button-on" : "radio-button-off"} size={18} color={t.brand} />
              <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>{p.firstName} {p.lastName}</Text>
              {busyIds.has(p.id) && a.member?.id !== p.id && <Text style={{ color: t.faint, fontSize: 12 }}>Already serving</Text>}
            </Pressable>
          ))}
          <View style={{ flexDirection: "row", gap: 20, marginTop: 6 }}>
            {a.member && (
              <Pressable onPress={() => actions.assign.mutate({ assignmentId: a.id, memberId: null }, { onSuccess: () => setOpen(false), onError: fail })} accessibilityRole="button">
                <Text style={{ color: t.brand, fontWeight: "600" }}>Clear</Text>
              </Pressable>
            )}
            <Pressable
              onPress={async () => {
                if (await confirm("Remove this slot?", `${a.positionName} won't be needed that day.`, "Remove", true)) actions.removeSlot.mutate(a.id, { onError: fail });
              }}
              accessibilityRole="button"
            >
              <Text style={{ color: t.danger, fontWeight: "600" }}>Remove slot</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

function AddSlot({ teamId, serviceId }: { teamId: number; serviceId: number }) {
  const t = useTheme();
  const [name, setName] = useState("");
  const actions = useServingActions();
  return (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Add a position…"
        placeholderTextColor={t.faint}
        accessibilityLabel="New position"
        style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.bg }]}
      />
      <Pressable
        disabled={!name.trim()}
        onPress={() => actions.addSlot.mutate({ teamId, serviceId, positionName: name.trim() }, { onSuccess: () => setName("") })}
        accessibilityRole="button"
        accessibilityLabel="Add position"
        style={[styles.add, { backgroundColor: t.brandFill, opacity: name.trim() ? 1 : 0.5 }]}
      >
        <Ionicons name="add" size={22} color={t.brandText} />
      </Pressable>
    </View>
  );
}

/** A team leader's view: their team's slots for the next 8 weeks. */
export default function TeamScheduleScreen() {
  const t = useTheme();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { data, isLoading, error, refetch, isRefetching } = useLeaderSchedule(Number(id));
  const header = <Stack.Screen options={{ title: data?.team.name ?? name ?? "Team schedule", headerStyle: { backgroundColor: t.card }, headerTintColor: t.brand, headerTitleStyle: { color: t.text } }} />;
  if (isLoading) return <>{header}<Loading /></>;
  if (error || !data) return <>{header}<ErrorView error={error} onRetry={() => void refetch()} /></>;
  return (
    <>
      {header}
      <ScrollView
        style={{ backgroundColor: t.bg }}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={t.brand} />}
      >
        {data.services.length === 0 && <Text style={{ color: t.muted, fontSize: 15 }}>No services are planned in the next 8 weeks yet.</Text>}
        {data.services.map((s) => {
          const busy = new Set(s.assignments.filter((a) => a.member).map((a) => a.member!.id));
          return (
            <Card key={s.id} style={{ gap: 4 }}>
              <Pressable onPress={() => router.push({ pathname: "/serving/[id]", params: { id: String(s.id) } })} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontSize: 17, fontFamily: fonts.heading }}>{serviceDay(s.date)}</Text>
                  <Text style={{ color: t.muted, fontSize: 13 }}>{[s.title, s.time && clock(s.time), s.status === "draft" && "Draft"].filter(Boolean).join(" · ")}</Text>
                </View>
                <Text style={{ color: t.brand, fontSize: 14, fontWeight: "600" }}>Order of service</Text>
              </Pressable>
              {s.assignments.map((a) => (
                <Slot key={a.id} a={a} roster={data.roster} busyIds={busy} />
              ))}
              <AddSlot teamId={data.team.id} serviceId={s.id} />
            </Card>
          );
        })}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12, maxWidth: 720, width: "100%", alignSelf: "center" },
  slot: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 10 },
  option: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  input: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, fontSize: 16 },
  add: { width: 44, height: 44, borderRadius: 10, alignItems: "center", justifyContent: "center" },
});
