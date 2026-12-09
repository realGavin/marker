import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, spacing, type, radii, tripColors } from "./theme";
import { FREE_LIST_LIMIT, isListLimitError, useCreateList, useDeleteList, useListItems, useLists, useMyLogs, useRenameList } from "../lib/data";
import { usePurchases } from "../providers/purchases";
import { CollectionCover } from "./CollectionCover";
import { CourseThumbnail } from "./TripPhoto";


/** My Golf → Lists pane (was the Lists tab): editor's lists with your progress, plus your own lists. */
export function ListsPane() {
  const headerHeight = useHeaderHeight();
  const router = useRouter();
  const { data: lists, isPending } = useLists();
  const { data: logs } = useMyLogs();
  const createList = useCreateList();
  const deleteList = useDeleteList();
  const renameList = useRenameList();
  const [creating, setCreating] = useState(false);

  /** Rename / Delete menu for a list the user owns. */
  const manageList = (id: string, title: string) =>
    Alert.alert(title, undefined, [
      {
        text: "Rename",
        onPress: () =>
          Alert.prompt("Rename list", undefined, (next) => {
            if (next?.trim()) renameList.mutate({ listId: id, title: next.trim() });
          }, "plain-text", title),
      },
      {
        text: "Delete list",
        style: "destructive",
        onPress: () =>
          Alert.alert("Delete list?", `"${title}" and its contents will be removed.`, [
            { text: "Cancel", style: "cancel" },
            { text: "Delete", style: "destructive", onPress: () => deleteList.mutate(id) },
          ]),
      },
      { text: "Cancel", style: "cancel" },
    ]);

  const visitedIds = new Set((logs ?? []).filter((l) => l.status === "visited").map((l) => l.place_id));

  const curated = (lists ?? []).filter((l) => l.owner_id === null);
  const mine = (lists ?? []).filter((l) => l.owner_id !== null);

  const { isPro } = usePurchases();

  const onCreate = () => {
    if (creating || !lists) return; // wait for lists, or the free-limit check would pass on 0

    if (!isPro && mine.length >= FREE_LIST_LIMIT) {
      router.push("/paywall");
      return;
    }
    Alert.prompt("New list", "Name your list", (title) => {
      if (title?.trim()) {
        setCreating(true);
        createList.mutate(title.trim(), {
          onSettled: () => setCreating(false),
          onError: (e) =>
            isListLimitError(e) ? router.push("/paywall") : Alert.alert("Couldn't create list", "Please try again."),
        });
      }
    });
  };

  return (
    <FlatList
      style={{ backgroundColor: tripColors.background }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ padding: spacing.md, paddingTop: headerHeight + spacing.md, paddingBottom: spacing.xl * 2 }}
      data={[...mine, ...curated]}
      keyExtractor={(l) => l.id}
      ListHeaderComponent={
        <View>
          <View style={styles.headerRow}>
            <Text style={type.heading}>Shortlists</Text>
            <Pressable accessibilityRole="button" style={styles.newButton} onPress={onCreate}>
              <Ionicons name="add" size={18} color="#FFF" />
              <Text style={styles.newButtonText}>New shortlist</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" style={styles.defaultList} onPress={() => router.push("/collection/want")}>
            <Ionicons name="bookmark-outline" size={20} color={tripColors.accent} />
            <Text style={[type.body, { flex: 1 }]}>Want to play</Text>
            <Text style={type.caption}>{logs?.filter(({ status }) => status === "want").length ?? 0} saved</Text>
            <Ionicons name="chevron-forward" size={16} color={tripColors.text} />
          </Pressable>
        </View>
      }
      renderItem={({ item }) => (
        <ListCard
          id={item.id}
          title={item.title}
          slug={item.slug}
          description={item.description}
          curated={item.owner_id === null}
          itemCount={item.itemCount}
          visitedIds={visitedIds}
          onPress={() => router.push(`/list/${item.id}`)}
          onManage={item.owner_id === null ? undefined : () => manageList(item.id, item.title)}
        />
      )}
      ListEmptyComponent={
        <Text style={[type.caption, { textAlign: "center", marginTop: spacing.xl }]}>
          {isPending ? "Loading…" : "No lists yet."}
        </Text>
      }
    />
  );
}

function ListCard(props: {
  id: string;
  title: string;
  slug: string | null;
  description: string | null;
  curated: boolean;
  itemCount: number;
  visitedIds: Set<string>;
  onPress: () => void;
  onManage?: () => void;
}) {
  const { data: items } = useListItems(props.id);
  const done = (items ?? []).filter((i) => props.visitedIds.has(i.place.id)).length;
  const total = props.itemCount || (items?.length ?? 0);
  const first = items?.[0]?.place.slug;

  return (
    <View style={styles.listRow}>
      <Pressable accessibilityRole="button" style={styles.listMain} onPress={props.onPress} onLongPress={props.onManage}>
        {props.curated && props.slug ? (
          <View style={styles.cover}><CollectionCover slug={props.slug} firstCourse={first} height={55} /></View>
        ) : first ? <CourseThumbnail slug={first} /> : (
          <View style={[styles.cover, styles.emptyCover]} accessible={false}>
            <Ionicons name="bookmark-outline" size={21} color={tripColors.secondary} />
          </View>
        )}
        <View style={styles.listCopy}>
          <Text style={styles.listName}>{props.title}</Text>
          <Text style={type.caption}>{props.curated && items ? `${done} of ${total} played` : `${total} ${total === 1 ? "course" : "courses"}`}</Text>
          {!!props.description && <Text style={type.caption} numberOfLines={2}>{props.description}</Text>}
        </View>
      </Pressable>
      {props.onManage ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Manage ${props.title}`} style={styles.manage} onPress={props.onManage}>
          <Ionicons name="ellipsis-horizontal" size={20} color={tripColors.secondary} />
        </Pressable>
      ) : <Ionicons name="chevron-forward" size={16} color={tripColors.secondary} />}
    </View>
  );
}

const styles = StyleSheet.create({
  defaultList: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, borderBottomColor: tripColors.divider, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: spacing.md },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md },
  newButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.primary,
    borderRadius: radii.control,
    paddingHorizontal: spacing.sm,
    minHeight: 44,
  },
  newButtonText: { color: "#FFF", fontWeight: "600", fontSize: 14 },
  listRow: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider },
  listMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  listCopy: { flex: 1, gap: 3 },
  listName: { fontSize: 16, fontWeight: "600", color: tripColors.text },
  cover: { width: 83, height: 55, overflow: "hidden", borderRadius: 9 },
  emptyCover: { alignItems: "center", justifyContent: "center", backgroundColor: tripColors.divider },
  manage: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
