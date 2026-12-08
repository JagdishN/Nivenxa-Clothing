import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ME } from '../src/api/mockData'
import { apartmentsOf, flatsOf, initialState, reduce, roleFor, routeFor } from '../src/state/sessionState'
import type { MeResponse } from '@nivenxa/contracts'

const signedIn = (me: MeResponse = ME) => reduce(initialState, { type: 'signedIn', me })

test('signed out goes to login; no memberships goes to the no-membership screen', () => {
  assert.equal(routeFor(initialState), '/login')
  assert.equal(routeFor(signedIn({ userId: 'u', memberships: [] })), '/no-membership')
})
test('two apartments: the user must choose an apartment, then a flat when that apartment has more than one', () => {
  let s = signedIn()
  assert.equal(apartmentsOf(s).length, 2); assert.equal(routeFor(s), '/select-apartment')
  s = reduce(s, { type: 'selectApartment', apartmentId: 'a1' })
  assert.equal(flatsOf(s).length, 2); assert.equal(routeFor(s), '/select-flat')
  s = reduce(s, { type: 'selectFlat', flatId: 'f102' })
  assert.equal(routeFor(s), '/(tabs)'); assert.equal(s.flatId, 'f102'); assert.equal(roleFor(s), 'owner')
})
test('one apartment with one flat skips both choices', () => {
  const s = signedIn({ userId: 'u', memberships: [ME.memberships[2]] })
  assert.equal(routeFor(s), '/(tabs)'); assert.equal(s.flatId, 'f201'); assert.equal(roleFor(s), 'treasurer')
})
test('ids that are not the user\'s own memberships are ignored (never trusted)', () => {
  const s = signedIn()
  assert.equal(reduce(s, { type: 'selectApartment', apartmentId: 'a-evil' }), s)
  const inA1 = reduce(s, { type: 'selectApartment', apartmentId: 'a1' })
  assert.equal(reduce(inA1, { type: 'selectFlat', flatId: 'f201' }), inA1, 'a flat of another apartment cannot be selected')
  assert.equal(reduce(inA1, { type: 'selectFlat', flatId: 'f999' }), inA1)
})
test('a management membership without a flat leaves nothing to view', () => {
  const s = signedIn({ userId: 'u', memberships: [{ membershipId: 'm', apartmentId: 'a9', apartmentName: 'X', role: 'admin', flat: null }] })
  assert.equal(routeFor(s), '/no-membership')
})
test('sign out clears identity and selection but keeps the language', () => {
  const s = reduce(reduce(signedIn(), { type: 'setLocale', locale: 'te' }), { type: 'signedOut' })
  assert.equal(s.locale, 'te'); assert.equal(s.signedIn, false); assert.equal(s.memberships.length, 0); assert.equal(s.flatId, null)
})
