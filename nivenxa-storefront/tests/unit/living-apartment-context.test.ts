import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeContexts, flatFor, roleLabelFor, screenRoleFor, selectApartment, type ContextRow } from '../../src/lib/living/apartmentContextRules'

// PG-D2: which apartment a request works in. The chosen apartment (a cookie) is never trusted: only a current, switchable membership other than home counts.
const HOME = '8e687b0b-d451-455a-94f9-7d80cec8c21c', A = 'a0000000-0000-0000-0000-00000000000a', B = 'b0000000-0000-0000-0000-00000000000b'
const rows: ContextRow[] = [
  { apartment_id: HOME, apartment_name: 'Court C', membership_id: 'm1', management_roles: ['admin'], flats: [] },
  { apartment_id: A, apartment_name: 'Heights A', membership_id: 'm2', management_roles: [], flats: [{ flat_id: 'f103', flat_no: '103', relationship: 'tenant', financially_responsible: false }] },
  { apartment_id: B, apartment_name: 'Court B', membership_id: 'm3', management_roles: ['treasurer'], flats: [] },
]
const ctx = describeContexts(rows, HOME, 'Court C', new Set([A]), 'admin')

test('home is first and always switchable; others only when on the new screens', () => {
  assert.equal(ctx[0].apartment_id, HOME); assert.ok(ctx[0].home && ctx[0].switchable)
  assert.ok(ctx.find((c) => c.apartment_id === A)!.switchable)
  assert.equal(ctx.find((c) => c.apartment_id === B)!.switchable, false)
})
test('a chosen apartment is used only when it is a switchable non-home membership', () => {
  assert.equal(selectApartment(A, ctx)!.apartment_id, A)
  assert.equal(selectApartment(B, ctx), null, 'apartment on earlier screens')
  assert.equal(selectApartment(HOME, ctx), null, 'home needs no switch')
  assert.equal(selectApartment('c0000000-0000-0000-0000-00000000000c', ctx), null, 'not a membership (revoked or never)')
  assert.equal(selectApartment('not-a-uuid', ctx), null)
  assert.equal(selectApartment(null, ctx), null)
  assert.equal(selectApartment(undefined, ctx), null)
})
test('revoking a membership takes effect on the next request (the list no longer has it)', () => {
  const after = describeContexts(rows.filter((r) => r.apartment_id !== A), HOME, 'Court C', new Set([A]), 'admin')
  assert.equal(selectApartment(A, after), null)
})
test('screen role and labels come from the membership in THAT apartment', () => {
  assert.equal(screenRoleFor(['admin', 'treasurer']), 'admin')
  assert.equal(screenRoleFor(['treasurer']), 'treasurer')
  assert.equal(screenRoleFor(['auditor']), 'owner')
  assert.equal(screenRoleFor([]), 'owner')
  assert.equal(roleLabelFor({ management_roles: ['auditor'], flats: [] }), 'auditor')
  assert.equal(roleLabelFor({ management_roles: [], flats: [{ flat_id: 'f', flat_no: '1', relationship: 'tenant', financially_responsible: false }] }), 'tenant')
  assert.equal(roleLabelFor({ management_roles: [], flats: [] }), 'member')
})
test('the resident screens open on the flat the person is responsible for, else their first flat', () => {
  assert.equal(flatFor({ flats: [{ flat_id: 'x', flat_no: '1', relationship: 'family', financially_responsible: false }, { flat_id: 'y', flat_no: '2', relationship: 'owner', financially_responsible: true }] }), 'y')
  assert.equal(flatFor({ flats: [{ flat_id: 'x', flat_no: '1', relationship: 'family', financially_responsible: false }] }), 'x')
  assert.equal(flatFor({ flats: [] }), null)
})
test('a home apartment without new membership records is still listed, with its own role', () => {
  const c = describeContexts([rows[1]], HOME, 'Court C', new Set([A]), 'treasurer')
  assert.equal(c[0].apartment_id, HOME); assert.equal(c[0].role, 'treasurer'); assert.ok(c[0].switchable)
})
