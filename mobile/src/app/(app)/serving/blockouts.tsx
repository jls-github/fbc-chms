import { Ionicons } from "@expo/vector-icons";
import { Stack } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Card, ErrorView, FormError, Loading, TextField } from "../../../components/ui";
import { errorMessage, fieldError } from "../../../lib/api";
import { longDate, serviceDay, upcomingSundays } from "../../../lib/format";
import { useServing, useServingActions } from "../../../lib/queries";
import { fonts, useTheme } from "../../../lib/theme";

/** Dates someone can't serve: tap upcoming Sundays, or enter a longer range. */
export default function BlockoutsScreen() {
  const t = useTheme();
  const { data, isLoading, error, refetch } = useServing();
  const actions = useServingActions();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const header = <Stack.Screen options={{ title: "Dates I'm away", headerStyle: { backgroundColor: t.card }, headerTintColor: t.brand, headerTitleStyle: { color: t.text } }} />;
  if (isLoading) return <>{header}<Loading /></>;
  if (error || !data) return <>{header}<ErrorView error={error} onRetry={() => void refetch()} /></>;

  const covering = (date: string) => data.blockouts.find((b) => b.startDate <= date && b.endDate >= date);
  const toggleSunday = (date: string) => {
    const b = covering(date);
    if (b) {
      if (b.startDate === date && b.endDate === date) actions.removeBlockout.mutate(b.id);
      return;
    }
    actions.addBlockout.mutate({ startDate: date, endDate: date });
  };

  return (
    <>
      {header}
      <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={{ color: t.muted, fontSize: 15, lineHeight: 21 }}>Leaders see these when they schedule people, so you won't be asked to serve while you're away.</Text>
        <Text style={[styles.heading, { color: t.text }]}>Sundays I can't serve</Text>
        <View style={styles.chips}>
          {upcomingSundays(10).map((d) => {
            const away = !!covering(d);
            return (
              <Pressable
                key={d}
                onPress={() => toggleSunday(d)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: away }}
                accessibilityLabel={`Away ${serviceDay(d)}`}
                style={[styles.chip, { borderColor: away ? t.danger : t.border, backgroundColor: away ? t.dangerSoft : t.card }]}
              >
                {away && <Ionicons name="close-circle" size={16} color={t.danger} />}
                <Text style={{ color: away ? t.danger : t.text, fontWeight: "600" }}>{serviceDay(d).replace("Sunday, ", "")}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.heading, { color: t.text }]}>A longer stretch</Text>
        <Card style={{ gap: 12 }}>
          <FormError message={actions.addBlockout.error && !fieldError(actions.addBlockout.error, "endDate") ? errorMessage(actions.addBlockout.error) : null} />
          <TextField label="First day" placeholder="YYYY-MM-DD" value={start} onChangeText={setStart} error={fieldError(actions.addBlockout.error, "startDate")} />
          <TextField label="Last day" placeholder="YYYY-MM-DD" value={end} onChangeText={setEnd} error={fieldError(actions.addBlockout.error, "endDate")} />
          <TextField label="Note (optional)" placeholder="Vacation" value={note} onChangeText={setNote} />
          <Button
            title="Add"
            icon="add"
            disabled={!start || !end}
            loading={actions.addBlockout.isPending}
            onPress={() =>
              actions.addBlockout.mutate(
                { startDate: start.trim(), endDate: end.trim(), note },
                {
                  onSuccess: () => {
                    setStart("");
                    setEnd("");
                    setNote("");
                  },
                },
              )
            }
          />
        </Card>

        {data.blockouts.length > 0 && (
          <>
            <Text style={[styles.heading, { color: t.text }]}>Upcoming</Text>
            <Card style={{ paddingVertical: 4 }}>
              {data.blockouts.map((b, i) => (
                <View key={b.id} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 16 }}>{b.startDate === b.endDate ? longDate(b.startDate) : `${longDate(b.startDate)} – ${longDate(b.endDate)}`}</Text>
                    {b.note && <Text style={{ color: t.muted, fontSize: 13 }}>{b.note}</Text>}
                  </View>
                  <Pressable onPress={() => actions.removeBlockout.mutate(b.id)} accessibilityRole="button" accessibilityLabel="Remove" hitSlop={10}>
                    <Ionicons name="trash-outline" size={20} color={t.muted} />
                  </Pressable>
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
  heading: { fontSize: 18, fontFamily: fonts.heading, marginTop: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 14, minHeight: 40, borderRadius: 20, borderWidth: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
});
