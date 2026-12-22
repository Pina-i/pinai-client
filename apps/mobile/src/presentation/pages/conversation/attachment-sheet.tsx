import { Camera, FileUp, Images, type LucideIcon } from "lucide-react-native"
import { Text, View } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import { Group, GroupRow } from "@/presentation/molecules/group/group"
import { attachSources, type AttachSource } from "./composer-attachments"

const ICONS: Record<AttachSource, LucideIcon> = { photos: Images, camera: Camera, file: FileUp }

interface AttachmentSheetProps {
    /** How many more the message can carry. */
    room: number
    onChoose: (source: AttachSource) => void
}

/** What the 📎 offers: Photos, Camera, File. Its parent `Sheet` holds it. */
export function AttachmentSheet({ room, onChoose }: AttachmentSheetProps) {
    const { theme } = useUnistyles()
    return (
        <View style={styles.content}>
            <Text
                accessibilityRole="header"
                style={styles.title}
            >
                Attach
            </Text>
            <Group>
                {attachSources(room).map(({ source, label, detail, enabled }) => {
                    const Icon = ICONS[source]
                    return (
                        <GroupRow
                            key={source}
                            accessibilityLabel={`${label}, ${detail}`}
                            disabled={!enabled}
                            onPress={() => onChoose(source)}
                            minHeight={60}
                        >
                            <Icon
                                size={20}
                                color={enabled ? theme.colors.foreground : theme.colors.mutedForeground}
                                strokeWidth={1.9}
                            />
                            <View style={styles.text}>
                                <Text style={[styles.label, !enabled && styles.off]}>{label}</Text>
                                <Text style={styles.detail}>{detail}</Text>
                            </View>
                        </GroupRow>
                    )
                })}
            </Group>
        </View>
    )
}

const styles = StyleSheet.create((theme) => ({
    content: { gap: 14 },
    title: {
        fontFamily: "DM Sans",
        fontSize: 16,
        fontWeight: "600",
        color: theme.colors.foreground,
    },
    text: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    label: {
        fontFamily: "DM Sans",
        fontSize: 15,
        color: theme.colors.foreground,
    },
    off: {
        color: theme.colors.mutedForeground,
    },
    detail: {
        fontFamily: "DM Sans",
        fontSize: 12.5,
        color: theme.colors.mutedForeground,
    },
}))
