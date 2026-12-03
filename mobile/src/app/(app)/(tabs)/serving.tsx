import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { MyAssignment } from "@shared/schemas";
import { Button, Card, confirm, EmptyState, ErrorView, Loading } from "../../../components/ui";
import { errorMessage } from "../../../lib/api";
import { clock, serviceDay } from "../../../lib/format";
import { useServing, useServingActions } from "../../../lib/queries";
import { fonts, useTheme, type Theme } from "../../../lib/theme";

const statusText = { pending: "Waiting for your answer", accepted: "You're confirmed", declined: "You can't make it" } as const;

function statusColor(t: Theme, status: MyAssignment["status"]) {
  return status === "accepted" ? t.success : status === "declined" ? t.danger : t.accent;
}

function AssignmentCard({ a }: { a: MyAssignment }) {
  const t = useTheme();
  const actions = useServingActions();
  const busy = actions.respond.isPending && actions.respond.variables?.id === a.id;
  const answer = async (response: "accept" | "decline") => {
    if (response === "decline" && !(await confirm("Can't make it?", "We'll let the team leader know so they can find someone to cover.", "I can't make it", true))) return;
    actions.respond.mutate({ id: a.id, response }, { onError: (e) => void confirm("Couldn't save your answer", errorMessage(e)) });
  };
  return (
    <Card style={{ gap: 12 }}>
      <Pressable
        onPress={() => router.push({ pathname: "/serving/[id]", params: { id: String(a.service.id) } })}
        accessibilityRole="button"
        accessibilityLabel={`${a.positionName} on ${serviceDay(a.service.date)}. ${statusText[a.status]}. Open the order of service.`}
        style={({ pressed }) => [{ flexDirection: "row", gap: 12, alignItems: "center", opacity: pressed ? 0.7 : 1 }]}
      >
        <View style={[styles.date, { backgroundColor: t.brandSoft }]}>
          <Text style={{ color: t.brand, fontSize: 12, fontWeight: "700", textTransform: "uppercase" }}>{serviceDay(a.service.date).slice(0, 3)}</Text>
          <Text style={{ color: t.brand, fontSize: 18, fontWeight: "700" }}>{Number(a.service.date.slice(8, 10))}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.text, fontSize: 17, fontWeight: "700" }}>{a.positionName}</Text>
          <Text style={{ color: t.muted, fontSize: 14 }}>
            {[a.team?.name, `${serviceDay(a.service.date)}${a.service.time ? ` · ${clock(a.service.time)}` : ""}`].filter(Boolean).join(" · ")}
          </Text>
          <Text style={{ color: statusColor(t, a.status), fontSize: 13, fontWeight: "600" }}>{statusText[a.status]}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={t.faint} />
      </Pressable>
      {a.status === "pending" ? (
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button title="I can serve" icon="checkmark" onPress={() => void answer("accept")} loading={busy && actions.respond.variables?.response === "accept"} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Can't make it" variant="secondary" onPress={() => void answer("decline")} loading={busy && actions.respond.variables?.response === "decline"} />
          </View>
        </View>
      ) : (
        <Pressable onPress={() => void answer(a.status === "accepted" ? "decline" : "accept")} accessibilityRole="button">
          <Text style={{ color: t.brand, fontSize: 14, fontWeight: "600" }}>{a.status === "accepted" ? "Something came up? Let us know" : "Actually, I can serve"}</Text>
        </Pressable>
      )}
    </Card>
  );
}

function LinkRow({ icon, title, detail, onPress }: { icon: "calendar-clear-outline" | "people-outline"; title: string; detail: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.link, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.linkIcon, { backgroundColor: t.brandSoft }]}>
        <Ionicons name={icon} size={20} color={t.brand} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>{title}</Text>
        <Text style={{ color: t.muted, fontSize: 13 }}>{detail}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={t.faint} />
    </Pressable>
  );
}

export default function ServingScreen() {
  const t = useTheme();
  const { data, isLoading, error, refetch, isRefetching } = useServing();
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorView error={error} onRetry={() => void refetch()} />;
  const pending = data.assignments.filter((a) => a.status === "pending");
  const rest = data.assignments.filter((a) => a.status !== "pending");
  const away = data.blockouts.length;

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={styles.scroll}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={t.brand} />}
    >
      {data.assignments.length === 0 && (
        <EmptyState icon="hand-left-outline" title="Nothing scheduled" body="When you're scheduled to serve, it'll show up here and you can let us know if you can make it." />
      )}
      {pending.length > 0 && (
        <>
          <Text style={[styles.heading, { color: t.text }]}>Can you serve?</Text>
          {pending.map((a) => (
            <AssignmentCard key={a.id} a={a} />
          ))}
        </>
      )}
      {rest.length > 0 && (
        <>
          <Text style={[styles.heading, { color: t.text }]}>Coming up</Text>
          {rest.map((a) => (
            <AssignmentCard key={a.id} a={a} />
          ))}
        </>
      )}
      <Text style={[styles.heading, { color: t.text }]}>More</Text>
      <LinkRow
        icon="calendar-clear-outline"
        title="Dates I'm away"
        detail={away ? `${away} upcoming` : "Let leaders know before they schedule you"}
        onPress={() => router.push("/serving/blockouts")}
      />
      {data.leads.map((team) => (
        <LinkRow
          key={team.id}
          icon="people-outline"
          title={`${team.name} schedule`}
          detail="You lead this team: fill slots and pick songs"
          onPress={() => router.push({ pathname: "/serving/team/[id]", params: { id: String(team.id), name: team.name } })}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12, maxWidth: 720, width: "100%", alignSelf: "center" },
  heading: { fontSize: 18, fontFamily: fonts.heading, marginTop: 8 },
  date: { width: 52, height: 56, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  link: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  linkIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
