import React from 'react'
import { Redirect, Tabs } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useSession } from '../../src/state/Session'
import { routeFor } from '../../src/state/sessionState'
import { theme } from '../../src/theme'

export default function TabsLayout() {
  const { t, state } = useSession()
  if (routeFor(state) !== '/(tabs)') return <Redirect href={'/' as never} /> // signed out or no flat chosen: back to the entry decision
  return (
    <Tabs screenOptions={{ headerStyle: { backgroundColor: theme.bg }, headerTintColor: theme.text, tabBarActiveTintColor: theme.primary, tabBarInactiveTintColor: theme.muted, tabBarStyle: { backgroundColor: theme.card, minHeight: 56 }, tabBarLabelStyle: { fontSize: 12 } }}>
      <Tabs.Screen name="index" options={{ tabBarIcon: ({ color, size }) => <Ionicons name="home-outline" size={size} color={String(color)} />, title: t('nav.home'), tabBarAccessibilityLabel: t('nav.home') }} />
      <Tabs.Screen name="payments" options={{ tabBarIcon: ({ color, size }) => <Ionicons name="card-outline" size={size} color={String(color)} />, title: t('nav.payments'), tabBarAccessibilityLabel: t('nav.payments') }} />
      <Tabs.Screen name="ledger" options={{ tabBarIcon: ({ color, size }) => <Ionicons name="list-outline" size={size} color={String(color)} />, title: t('nav.ledger'), tabBarAccessibilityLabel: t('nav.ledger') }} />
      <Tabs.Screen name="profile" options={{ tabBarIcon: ({ color, size }) => <Ionicons name="person-outline" size={size} color={String(color)} />, title: t('nav.profile'), tabBarAccessibilityLabel: t('nav.profile') }} />
    </Tabs>
  )
}
