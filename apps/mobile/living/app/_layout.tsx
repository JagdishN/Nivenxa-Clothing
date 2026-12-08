import React from 'react'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SessionProvider, useSession } from '../src/state/Session'
import { theme } from '../src/theme'

function Navigator() {
  const { t } = useSession()
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: theme.bg }, headerTintColor: theme.text, contentStyle: { backgroundColor: theme.bg } }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ title: t('login.title'), headerBackVisible: false }} />
      <Stack.Screen name="no-membership" options={{ title: t('app.name') }} />
      <Stack.Screen name="select-apartment" options={{ title: t('select.apartment') }} />
      <Stack.Screen name="select-flat" options={{ title: t('select.flat') }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="maintenance" options={{ title: t('maint.title') }} />
      <Stack.Screen name="water" options={{ title: t('water.title') }} />
    </Stack>
  )
}
export default function RootLayout() {
  return <SessionProvider><StatusBar style="dark" /><Navigator /></SessionProvider>
}
