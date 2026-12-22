import { View, Text, Pressable, StyleSheet } from "react-native";
import { router } from "expo-router";
import { accountBalanceDetails, formatAccountBalance, type PresentationBlock } from "@fina/shared";
import { colors, space, type as type$ } from "../../design/tokens";
import { BlockCard, BlockHeader, BlockFooter, BlockEmpty } from "./_primitives";

type Block = Extract<PresentationBlock, { type: "accounts_list" }>;

export function AccountsListBlock({ block }: { block: Block }) {
  return (
    <Pressable
      onPress={() => router.push("/banks" as never)}
      accessibilityRole="button"
      accessibilityLabel="Manage accounts"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
    >
    <BlockCard>
      <BlockHeader title={block.title} chevron />
      {block.assets != null && (
        <View>
          <Text style={styles.total}>
            Net balance <Text style={styles.totalAmount}>{formatAccountBalance(block.total_balance, block.currency)}</Text>
          </Text>
          <Text style={styles.inst}>
            Assets {formatAccountBalance(block.assets, block.currency)} · Liabilities {formatAccountBalance(block.liabilities, block.currency)}
          </Text>
        </View>
      )}
      {block.rows.length === 0 ? (
        <BlockEmpty text="No accounts connected." />
      ) : (
        <View style={{ marginTop: space.xs }}>
          {block.rows.map((r, i) => {
            const details = accountBalanceDetails({
              plaidItemStatus: r.status ?? null,
              lastBalanceSyncAt: r.lastBalanceSyncAt ?? null,
              archivedAt: r.archivedAt ?? null,
              ...(r.accountStatus ? { status: r.accountStatus } : {}),
            });
            return (
              <View key={r.id} style={[styles.row, i < block.rows.length - 1 && styles.rowBorder]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
                  {r.institution ? <Text style={styles.inst} numberOfLines={1}>{r.institution}</Text> : null}
                  {details ? <Text style={styles.inst}>{details}</Text> : null}
                </View>
                <View style={styles.right}>
                  <Text style={styles.bal}>{formatAccountBalance(r.balance, r.currency ?? block.currency)}</Text>
                  {r.isLiability ? <Text style={styles.inst}>Credit or loan balance</Text> : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
      {block.footer ? <BlockFooter text={block.footer} /> : null}
    </BlockCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  total: { ...type$.bodySm, color: colors.muted, marginTop: 2 },
  totalAmount: { color: colors.ink, fontWeight: "600", fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 10, gap: space.sm },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.hairlineSoft },
  name: { ...type$.bodyMd, color: colors.ink, fontWeight: "500" },
  inst: { ...type$.caption, color: colors.muted, marginTop: 1 },
  right: { alignItems: "flex-end", gap: 2 },
  bal: { ...type$.bodyMd, color: colors.ink, fontVariant: ["tabular-nums"] },
});
