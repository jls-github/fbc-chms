import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { pendingCount, unreadCount, useChats, useServing } from "../../../lib/queries";
import { fonts, useTheme } from "../../../lib/theme";

export default function TabsLayout() {
  const t = useTheme();
  const chats = useChats();
  const unread = unreadCount(chats.data);
  const serving = useServing();
  const toAnswer = pendingCount(serving.data);
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: t.brand,
        tabBarInactiveTintColor: t.muted,
        tabBarStyle: { backgroundColor: t.card, borderTopColor: t.border },
        headerStyle: { backgroundColor: t.card },
        headerTitleStyle: { color: t.text, fontFamily: fonts.heading },
        tabBarBadgeStyle: { backgroundColor: t.accent, color: "#fff" },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: t.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home", headerShown: false, tabBarIcon: ({ color, size }) => <Ionicons name="home" color={color} size={size} /> }} />
      <Tabs.Screen name="directory" options={{ title: "Directory", tabBarIcon: ({ color, size }) => <Ionicons name="people" color={color} size={size} /> }} />
      <Tabs.Screen name="sermons" options={{ title: "Sermons", tabBarIcon: ({ color, size }) => <Ionicons name="play-circle" color={color} size={size} /> }} />
      <Tabs.Screen
        name="serving"
        options={{
          title: "Serving",
          tabBarBadge: toAnswer > 0 ? toAnswer : undefined,
          tabBarIcon: ({ color, size }) => <Ionicons name="hand-left" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="chats"
        options={{
          title: "Chats",
          tabBarBadge: unread > 0 ? unread : undefined,
          tabBarIcon: ({ color, size }) => <Ionicons name="chatbubbles" color={color} size={size} />,
        }}
      />
      <Tabs.Screen name="profile" options={{ title: "Profile", tabBarIcon: ({ color, size }) => <Ionicons name="person-circle" color={color} size={size} /> }} />
    </Tabs>
  );
}
