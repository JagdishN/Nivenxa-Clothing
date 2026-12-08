import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import type { SecureBackend } from './tokenStore'

const memory = new Map<string, string>()
/** Native: the OS secure store. Web preview: memory only (a page reload signs out, which is the safe default for tokens). */
export const secureBackend: SecureBackend = Platform.OS === 'web'
  ? { getItem: async (k) => memory.get(k) ?? null, setItem: async (k, v) => void memory.set(k, v), deleteItem: async (k) => void memory.delete(k) }
  : { getItem: (k) => SecureStore.getItemAsync(k), setItem: (k, v) => SecureStore.setItemAsync(k, v), deleteItem: (k) => SecureStore.deleteItemAsync(k) }
