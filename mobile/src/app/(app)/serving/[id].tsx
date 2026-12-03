import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { ServingService } from "@shared/schemas";
import { Card, confirm, ErrorView, Loading } from "../../../components/ui";
import { errorMessage } from "../../../lib/api";
import { addMinutes, clock, serviceDay } from "../../../lib/format";
import { useServingActions, useServingService, useSongSearch } from "../../../lib/queries";
import { fonts, useTheme } from "../../../lib/theme";

type Item = ServingService["items"][number];

function SongPicker({ serviceId, item, onDone }: { serviceId: number; item: Item; onDone: () => void }) {
  const t = useTheme();
  const [q, setQ] = useState("");
  const [key, setKey] = useState(item.songKey ?? "");
  const songs = useSongSearch(q.trim(), true);
  const actions = useServingActions();
  const pick = (songId: number | null, songKey?: string | null) =>
    actions.setSong.mutate({ serviceId, itemId: item.id, songId, songKey }, { onSuccess: onDone, onError: (e) => void confirm("Couldn't save", errorMessage(e)) });
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search songs…"
        placeholderTextColor={t.faint}
        autoFocus
        accessibilityLabel="Search songs"
        style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.bg }]}
      />
      {(songs.data ?? []).slice(0, 8).map((s) => (
        <Pressable
          key={s.id}
          onPress={() => pick(s.id)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.option, { borderColor: t.border, opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={{ color: t.text, fontSize: 15, flex: 1 }} numberOfLines={1}>{s.title}</Text>
          {s.defaultKey && <Text style={{ color: t.muted, fontSize: 13 }}>{s.defaultKey}</Text>}
        </Pressable>
      ))}
      {item.song && (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Text style={{ color: t.muted, fontSize: 14 }}>Key</Text>
          <TextInput
            value={key}
            onChangeText={setKey}
            accessibilityLabel="Key"
            style={[styles.input, { flex: 1, color: t.text, borderColor: t.border, backgroundColor: t.bg }]}
          />
          <Pressable onPress={() => pick(item.song!.id, key || null)} accessibilityRole="button" style={[styles.small, { backgroundColor: t.brandFill }]}>
            <Text style={{ color: t.brandText, fontWeight: "600" }}>Save key</Text>
          </Pressable>
        </View>
      )}
      <Pressable onPress={onDone} accessibilityRole="button">
        <Text style={{ color: t.brand, fontWeight: "600", paddingVertical: 4 }}>Done</Text>
      </Pressable>
    </View>
  );
}

function ItemRow({ item, at, serviceId }: { item: Item; at: string | null; serviceId: number }) {
  const t = useTheme();
  const [picking, setPicking] = useState(false);
  if (item.kind === "header") {
    return <Text style={[styles.section, { color: t.muted }]}>{item.title}</Text>;
  }
  const who = item.responsible ? `${item.responsible.firstName} ${item.responsible.lastName}` : item.responsibleText;
  const links = item.song
    ? ([
        ["Chart", item.song.chartUrl],
        ["Lyrics", item.song.lyricsUrl],
        ["Listen", item.song.youtubeUrl],
        ["Loop track", item.song.loopUrl],
      ].filter(([, url]) => url) as [string, string][])
    : [];
  return (
    <View style={[styles.row, { borderColor: t.border }]}>
      <Text style={{ width: 70, color: t.faint, fontSize: 13, paddingTop: 2 }}>{at ? clock(at) : ""}</Text>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {item.kind === "song" && <Ionicons name="musical-notes" size={15} color={t.brand} />}
          <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>{item.title}</Text>
          {item.songKey && (
            <View style={[styles.key, { backgroundColor: t.brandSoft }]}>
              <Text style={{ color: t.brand, fontSize: 12, fontWeight: "700" }}>{item.songKey}</Text>
            </View>
          )}
        </View>
        {(who || item.durationMinutes) && (
          <Text style={{ color: t.muted, fontSize: 13 }}>{[who, item.durationMinutes && `${item.durationMinutes} min`].filter(Boolean).join(" · ")}</Text>
        )}
        {item.notes && <Text style={{ color: t.muted, fontSize: 13 }}>{item.notes}</Text>}
        {links.length > 0 && (
          <View style={{ flexDirection: "row", gap: 16, marginTop: 2 }}>
            {links.map(([label, url]) => (
              <Pressable key={label} onPress={() => void WebBrowser.openBrowserAsync(url)} accessibilityRole="link">
                <Text style={{ color: t.brand, fontSize: 14, fontWeight: "600" }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {item.canEdit && item.kind === "song" && !picking && (
          <Pressable onPress={() => setPicking(true)} accessibilityRole="button">
            <Text style={{ color: t.accent, fontSize: 14, fontWeight: "600", marginTop: 2 }}>{item.song ? "Change song or key" : "Pick a song"}</Text>
          </Pressable>
        )}
        {picking && <SongPicker serviceId={serviceId} item={item} onDone={() => setPicking(false)} />}
      </View>
    </View>
  );
}

export default function ServingServiceScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: s, isLoading, error, refetch, isRefetching } = useServingService(Number(id));
  const header = <Stack.Screen options={{ title: "Order of service", headerStyle: { backgroundColor: t.card }, headerTintColor: t.brand, headerTitleStyle: { color: t.text } }} />;
  if (isLoading) return <>{header}<Loading /></>;
  if (error || !s) return <>{header}<ErrorView error={error} onRetry={() => void refetch()} /></>;

  let time = s.time;
  const times = s.items.map((i) => {
    const at = time;
    if (time && i.durationMinutes) time = addMinutes(time, i.durationMinutes);
    return at;
  });
  const teams = new Map<string, ServingService["team"]>();
  for (const a of s.team) teams.set(a.team?.name ?? "Other", [...(teams.get(a.team?.name ?? "Other") ?? []), a]);

  return (
    <>
      {header}
      <ScrollView
        style={{ backgroundColor: t.bg }}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={t.brand} />}
      >
        <View style={{ gap: 4 }}>
          <Text style={{ color: t.brand, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 }}>
            {serviceDay(s.date)}
            {s.time ? ` · ${clock(s.time)}` : ""}
            {s.status === "draft" ? " · Draft" : ""}
          </Text>
          <Text style={{ color: t.text, fontSize: 24, fontFamily: fonts.heading }}>{s.title}</Text>
          {(s.sermonTitle || s.scripture) && <Text style={{ color: t.muted, fontSize: 15 }}>{[s.sermonTitle, s.scripture].filter(Boolean).join(" · ")}</Text>}
        </View>
        <Card style={{ paddingVertical: 4 }}>
          {s.items.length === 0 ? (
            <Text style={{ color: t.muted, paddingVertical: 12 }}>The order of service hasn't been planned yet.</Text>
          ) : (
            s.items.map((item, i) => <ItemRow key={item.id} item={item} at={times[i] ?? null} serviceId={s.id} />)
          )}
        </Card>
        {teams.size > 0 && (
          <>
            <Text style={{ color: t.text, fontSize: 18, fontFamily: fonts.heading, marginTop: 8 }}>Serving</Text>
            <Card style={{ gap: 12 }}>
              {[...teams.entries()].map(([team, people]) => (
                <View key={team} style={{ gap: 4 }}>
                  <Text style={[styles.section, { color: t.muted, paddingTop: 0 }]}>{team}</Text>
                  {people.map((p) => (
                    <View key={p.id} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ color: p.status === "declined" ? t.faint : t.text, fontSize: 15, textDecorationLine: p.status === "declined" ? "line-through" : "none" }}>
                        {p.name}
                      </Text>
                      <Text style={{ color: t.muted, fontSize: 14 }}>{p.positionName}</Text>
                    </View>
                  ))}
                </View>
              ))}
            </Card>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12, maxWidth: 720, width: "100%", alignSelf: "center" },
  section: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, paddingTop: 14, paddingBottom: 4 },
  row: { flexDirection: "row", gap: 8, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  key: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 },
  input: { minHeight: 44, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, fontSize: 16 },
  option: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  small: { paddingHorizontal: 14, minHeight: 44, borderRadius: 10, justifyContent: "center" },
});
