import assert from 'node:assert/strict'
import test from 'node:test'
import { adaptationMessage, contributionPercent, matchPercent, policyScoreSummary } from '../src/utils/recommendationDisplay.js'
import { getFallbackDashboard, getFallbackContentFeed } from '../src/utils/fallbackData.js'

test('unavailable services do not fabricate Fit scores, user activity or unchecked dietary recommendations', () => {
  const fallback = getFallbackDashboard()
  assert.deepEqual(fallback.summary, {})
  assert.deepEqual(fallback.today, {})
  assert.deepEqual(fallback.recommendedForRemainingDay.restaurantOptions, [])
  assert.deepEqual(fallback.recommendedForRemainingDay.mealBuilder, [])
  assert.deepEqual(fallback.recommendedForRemainingDay.recipes, [])
  assert.deepEqual(getFallbackContentFeed(), { movies: [], songs: [] })
  assert.equal(matchPercent(fallback.aiInsights), null)
})

test('policy explanation displays actual signed components without matrices or invented scores', () => {
  assert.equal(policyScoreSummary({ baseScore: 0.6, adaptivePolicyContribution: -0.12, explorationBonus: 0.04 }), 'Base 60.0; learned preference -12.0; exploration +4.0. Fit excludes exploration and is not a probability.')
  assert.equal(policyScoreSummary({ baseScore: NaN }), '')
  assert.equal(policyScoreSummary(null), '')
})

test('Fit formatting uses field units, preserves zero, and ignores missing/nonfinite fields', () => {
  for (const value of [undefined, null, '', ' ', NaN, Infinity, -Infinity]) {
    assert.equal(matchPercent({ confidencePct: value, confidence: 0.75 }), 75)
  }
  for (const [value, percentage, normalized] of [[0,0,0],[-1,0,0],[0.75,1,75],[1,1,100],[1.01,1,100],[75,75,100],[100,100,100],[101,100,100]]) {
    assert.equal(matchPercent({ confidencePct: value }), percentage)
    assert.equal(matchPercent({ confidence: value }), normalized)
  }
  assert.equal(matchPercent({ confidencePct: 0, confidence: 0.8 }), 0)
  assert.equal(matchPercent({ score: 1 }), 1)
  assert.equal(matchPercent({ recommendation: { fitScore: 0.6 }, confidencePct: 99 }), 60)
  assert.equal(matchPercent({ recommendation: { scoreTrace: { fitScore: 0.4 }, fitScore: 0.9 } }), 40)
  assert.equal(matchPercent({ recommendation: null }), null)
  assert.equal(matchPercent(null), null)
  assert.equal(contributionPercent({ contributionPct: null, contribution: 0.6 }), 60)
  assert.equal(contributionPercent({ contributionPct: 0, contribution: 0.6 }), 0)
})

test('adaptation message reports only rank changes found in the returned lists', () => {
  const item = { id: 'meal-1', foodName: 'Chicken Grain Bowl' }

  assert.equal(
    adaptationMessage(item, 'selected', [{ id: 'meal-2' }, item], [item, { id: 'meal-2' }]),
    'Chicken Grain Bowl moved #2 → #1 after your selection.'
  )
  assert.equal(adaptationMessage(item, 'save', [item], [item]), 'Preference saved for future recommendations.')
  assert.equal(adaptationMessage(item, 'not_interested', [item], [{ id: 'meal-2' }]), 'Chicken Grain Bowl was removed after Not Interested.')
  assert.equal(adaptationMessage(item, 'not_interested', [], []), 'Preference saved for future recommendations.')
  assert.equal(adaptationMessage(item, 'selected', [{ ...item, id: 'other' }], [item]), 'Chicken Grain Bowl entered the list at #1.')
})
