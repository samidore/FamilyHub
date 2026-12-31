// Members read titleFont/cards/bodies but never write them; per-item state is private to the member who owns it.
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';

const rules = await readFile('database.rules.json', 'utf8');
const env = await initializeTestEnvironment({ projectId: 'family-hub-rules', database: { host: '127.0.0.1', port: 9000, rules } });
const google = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).database();
const household = 'households/feed-test';
const feedRoot = `${household}/feed`;
const statePath = (uid, id = '2026-01-02-sample-one') => `${feedRoot}/states/${uid}/${id}`;

test.beforeEach(() => env.withSecurityRulesDisabled((ctx) => ctx.database().ref(household).set({
  members: { alice: { email: 'alice@example.com' }, bob: { email: 'bob@example.com' } },
  feed: {
    titleFont: 'AAAA',
    cards: { '2026-01-02-sample-one': { id: '2026-01-02-sample-one', title: ['样例'] } },
    bodies: { '2026-01-02-sample-one': { html: '<p>正文</p>' } },
    states: { bob: { '2026-01-02-sample-one': { status: 'dismissed', statusAt: 10 } } },
  },
})));
test.after(() => env.cleanup());

test('only members read content nodes, and no client writes them', async () => {
  const alice = google('alice');
  const outsider = google('outsider');
  const anon = env.unauthenticatedContext().database();

  for (const node of ['titleFont', 'cards', 'bodies', 'bodies/2026-01-02-sample-one']) {
    await assertSucceeds(alice.ref(`${feedRoot}/${node}`).get());
    await assertFails(outsider.ref(`${feedRoot}/${node}`).get());
    await assertFails(anon.ref(`${feedRoot}/${node}`).get());
  }

  await assertFails(alice.ref(`${feedRoot}/titleFont`).set('BBBB'));
  await assertFails(alice.ref(`${feedRoot}/cards/2026-01-02-sample-one/topic`).set('改'));
  await assertFails(alice.ref(`${feedRoot}/bodies/2026-01-02-sample-one/html`).set('<p>改</p>'));
  await assertFails(alice.ref(`${feedRoot}/cards`).remove());
});

test('a member creates, updates, reads and clears only their own state', async () => {
  const alice = google('alice');
  const refAlice = alice.ref(statePath('alice'));

  await assertSucceeds(refAlice.update({ status: 'read', statusAt: 10 }));
  await assertSucceeds(refAlice.update({ rating: 'great', ratingAt: 20 }));
  await assertSucceeds(refAlice.update({ note: '再写细一点', noteAt: 30 }));
  // Clearing a field keeps its timestamp so older offline writes cannot resurrect it.
  await assertSucceeds(refAlice.update({ status: null, statusAt: 40 }));
  await assertSucceeds(refAlice.update({ rating: null, ratingAt: 50 }));
  await assertSucceeds(refAlice.update({ note: null, noteAt: 60 }));
  await assertSucceeds(alice.ref(`${feedRoot}/states/alice`).get());

  // Older timestamp cannot overwrite a newer server timestamp.
  await assertFails(refAlice.update({ status: 'dismissed', statusAt: 35 }));
  await assertFails(refAlice.update({ rating: 'bad', ratingAt: 45 }));
  await assertFails(refAlice.update({ note: '旧话', noteAt: 55 }));

  // Cross-member and outsider access is denied.
  await assertFails(alice.ref(statePath('bob')).get());
  await assertFails(alice.ref(statePath('bob')).update({ status: 'read', statusAt: 99 }));
  await assertFails(alice.ref(`${feedRoot}/states`).get());
  await assertFails(google('outsider').ref(statePath('outsider')).update({ status: 'read', statusAt: 10 }));
  await assertFails(google('outsider').ref(statePath('outsider')).get());
});

test('state with unknown fields, wrong types, missing timestamps or oversized text is rejected', async () => {
  const alice = google('alice');
  for (const value of [
    {},
    { status: 'read' },
    { status: 'unknown', statusAt: 1 },
    { status: true, statusAt: 1 },
    { status: 'read', statusAt: 0 },
    { status: 'read', statusAt: '1' },
    { rating: 'good' },
    { rating: '想看深的', ratingAt: 1 },
    { rating: 3, ratingAt: 1 },
    { note: '少了时间' },
    { note: '', noteAt: 1 },
    { note: 5, noteAt: 1 },
    { note: '字'.repeat(2001), noteAt: 1 },
    { status: 'read', statusAt: 1, extra: true },
    'read',
  ]) {
    await assertFails(alice.ref(statePath('alice')).set(value));
  }
  await assertSucceeds(alice.ref(statePath('alice')).set({ note: '字'.repeat(2000), noteAt: 1 }));
  await assertFails(alice.ref(statePath('alice', 'Bad_Id')).set({ status: 'read', statusAt: 1 }));
  await assertFails(alice.ref(statePath('alice', 'a'.repeat(101))).set({ status: 'read', statusAt: 1 }));
});
