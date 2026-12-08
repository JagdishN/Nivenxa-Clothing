import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deriveScreenLabel } from '../../src/lib/feedback/screenLabel'
import { resolveChessSlug } from '../../src/lib/chess/feedbackScreenLabels'

// The shared feedback module no longer imports any application's content: Chess supplies its own slug resolver.
test('without a resolver a slug is prettified (no application content needed)', () => {
  assert.equal(deriveScreenLabel('chess', '/chess/learn/openings/italian-game').label, 'Learn → Openings → Italian Game')
  assert.equal(deriveScreenLabel('living', '/living/(dashboard)/maintenance').label, 'Maintenance')
  assert.equal(deriveScreenLabel('chess', '/chess').label, 'Chess Home')
})
test('the Chess resolver returns real content names, or null for unknown slugs and parents', () => {
  const r = deriveScreenLabel('chess', '/chess/learn/openings/italian-game', resolveChessSlug).label
  assert.ok(r.startsWith('Learn → Openings → '))
  assert.equal(resolveChessSlug('openings', 'no-such-opening'), null)
  assert.equal(resolveChessSlug('unknown-parent', 'x-y'), null)
  assert.equal(deriveScreenLabel('chess', '/chess/learn/openings/no-such-opening', resolveChessSlug).label, 'Learn → Openings → No Such Opening')
})
