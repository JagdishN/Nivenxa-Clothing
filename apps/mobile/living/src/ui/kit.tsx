import React from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { theme } from '../theme'

/** Shown on every screen while the data is the built-in demonstration data: nothing here is a real account, bill or payment. */
export function DemoBanner({ text }: { text: string }) {
  return <View accessible accessibilityRole="text" accessibilityLabel={text} style={s.banner}><Text style={s.bannerText}>{text}</Text></View>
}
export function Screen({ children, scroll = true, demo }: { children: React.ReactNode; scroll?: boolean; demo?: string }) {
  const body = <>{demo ? <DemoBanner text={demo} /> : null}{children}</>
  return scroll
    ? <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">{body}</ScrollView>
    : <View style={[s.screen, s.content]}>{body}</View>
}
export const Title = ({ children }: { children: React.ReactNode }) => <Text accessibilityRole="header" style={s.title}>{children}</Text>
export const Body = ({ children, muted }: { children: React.ReactNode; muted?: boolean }) => <Text style={[s.body, muted && { color: theme.muted }]}>{children}</Text>
export const Card = ({ children }: { children: React.ReactNode }) => <View style={s.card}>{children}</View>

export function Button({ label, onPress, kind = 'primary', disabled }: { label: string; onPress: () => void; kind?: 'primary' | 'secondary'; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.button, kind === 'secondary' ? s.buttonSecondary : s.buttonPrimary, pressed && { opacity: 0.85 }, disabled && { opacity: 0.5 }]}>
      <Text style={[s.buttonText, kind === 'secondary' && { color: theme.primary }]}>{label}</Text>
    </Pressable>
  )
}
export function Field({ label, error, ...input }: { label: string; error?: string | null } & TextInputProps) {
  return (
    <View style={{ gap: theme.space.xs }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={theme.muted} style={[s.input, error ? { borderColor: theme.flag } : null]} {...input} />
      {error ? <Text accessibilityLiveRegion="polite" style={{ color: theme.flag, fontSize: theme.font.small }}>{error}</Text> : null}
    </View>
  )
}
export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={s.row} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={[s.body, { flexShrink: 1, color: theme.muted }]}>{label}</Text>
      <Text style={[s.body, strong && { fontWeight: '700' }]}>{value}</Text>
    </View>
  )
}
export function Choice({ label, detail, onPress }: { label: string; detail?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label} onPress={onPress} style={({ pressed }) => [s.card, s.choice, pressed && { opacity: 0.85 }]}>
      <Text style={[s.body, { fontWeight: '600' }]}>{label}</Text>
      {detail ? <Text style={[s.body, { color: theme.muted }]}>{detail}</Text> : null}
    </Pressable>
  )
}
export function Badge({ label, tone }: { label: string; tone: 'ok' | 'warn' | 'flag' | 'neutral' }) {
  const map = { ok: [theme.okSoft, theme.ok], warn: [theme.warnSoft, '#7a5320'], flag: [theme.flagSoft, theme.flag], neutral: ['#ece8dd', theme.text] } as const
  return <View style={[s.badge, { backgroundColor: map[tone][0] }]}><Text style={{ color: map[tone][1], fontWeight: '700', fontSize: theme.font.small }}>{label}</Text></View>
}
export function Loading({ label }: { label: string }) {
  return <View accessible accessibilityLabel={label} style={{ padding: theme.space.lg, alignItems: 'center' }}><ActivityIndicator color={theme.primary} /></View>
}
export function ErrorBox({ message, retry, retryLabel }: { message: string; retry: () => void; retryLabel: string }) {
  return <Card><Text accessibilityLiveRegion="polite" style={{ color: theme.flag, fontSize: theme.font.base }}>{message}</Text><Button label={retryLabel} onPress={retry} kind="secondary" /></Card>
}
export function DemoNote({ text }: { text: string }) {
  return <Text style={{ color: theme.muted, fontSize: theme.font.small, textAlign: 'center' }}>{text}</Text>
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  content: { padding: theme.space.md, gap: theme.space.md },
  title: { fontSize: theme.font.title, fontWeight: '700', color: theme.text },
  body: { fontSize: theme.font.base, color: theme.text },
  label: { fontSize: theme.font.small, fontWeight: '600', color: theme.text },
  card: { backgroundColor: theme.card, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.rule, padding: theme.space.md, gap: theme.space.sm },
  choice: { minHeight: theme.minTarget },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: theme.space.md, minHeight: 32 },
  button: { minHeight: theme.minTarget, borderRadius: theme.radius.md, paddingHorizontal: theme.space.md, alignItems: 'center', justifyContent: 'center' },
  buttonPrimary: { backgroundColor: theme.primary },
  buttonSecondary: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.primary },
  buttonText: { color: theme.primaryText, fontSize: theme.font.base, fontWeight: '600' },
  input: { minHeight: theme.minTarget, borderWidth: 1, borderColor: theme.rule, borderRadius: theme.radius.md, backgroundColor: theme.card, paddingHorizontal: theme.space.md, fontSize: theme.font.base, color: theme.text },
  banner: { backgroundColor: theme.warnSoft, borderRadius: theme.radius.sm, paddingVertical: theme.space.sm, paddingHorizontal: theme.space.md },
  bannerText: { color: '#7a5320', fontSize: theme.font.small, fontWeight: '600', textAlign: 'center' },
  badge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: theme.space.sm + 2, paddingVertical: theme.space.xs },
})
