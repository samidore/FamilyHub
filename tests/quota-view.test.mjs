/** Verifies the quota dashboard's account grouping and freshness threshold. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { groupAccounts, isQuotaStale } from '../src/lib/quotaView.ts';

test('agy-main is grouped separately from other accounts', () => {
  const accounts = ['agy-main', 'other', 'codex-sami', 'codex-main'].map((account) => ({ account }));
  assert.deepEqual(groupAccounts(accounts).map((group) => group.map(({ account }) => account)), [
    ['codex-main', 'codex-sami'], ['agy-main'], ['other'],
  ]);
});

test('quota data becomes stale after one hour', () => {
  const generatedAt = Date.parse('2026-12-02T23:19:28');
  assert.equal(isQuotaStale(generatedAt, generatedAt + 59 * 60_000), false);
  assert.equal(isQuotaStale(generatedAt, generatedAt + 60 * 60_000), false);
  assert.equal(isQuotaStale(generatedAt, generatedAt + 61 * 60_000), true);
});
