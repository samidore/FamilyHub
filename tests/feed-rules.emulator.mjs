// Members read the published batch but never write it; feedback is private to the member who gave it.
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';

const rules = await readFile('database.rules.json', 'utf8');
const env = await initializeTestEnvironment({ projectId: 'family-hub-rules', database: { host: '127.0.0.1', port: 9000, rules } });
const google = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).database();
const household = 'households/feed-test';
const batch = `${household}/feed/batch`;
const feedback = (uid, date = '2026-01-02', slug = 'sample-one') => `${household}/feed/feedback/${uid}/${date}/${slug}`;

test.beforeEach(() => env.withSecurityRulesDisabled((ctx) => ctx.database().ref(household).set({
  members: { alice: { email: 'alice@example.com' }, bob: { email: 'bob@example.com' } },
  feed: { batch: { date: '2026-01-02', items: [{ slug: 'sample-one' }] }, feedback: { bob: { '2026-01-02': { 'sample-one': { pick: '没意思', at: 1 } } } } },
})));
test.after(() => env.cleanup());

test('only members read the batch, and no client writes it', async () => {
  await assertSucceeds(google('alice').ref(batch).get());
  await assertFails(google('outsider').ref(batch).get());
  await assertFails(env.unauthenticatedContext().database().ref(batch).get());
  await assertFails(google('alice').ref(batch).set({ date: '2026-01-03' }));
  await assertFails(google('alice').ref(`${batch}/items/0/slug`).set('changed'));
  await assertFails(google('alice').ref(batch).remove());
});

test('a member creates, changes, reads and removes only their own feedback', async () => {
  const alice = google('alice');
  await assertSucceeds(alice.ref(feedback('alice')).set({ pick: '想看深的', at: 1 }));
  await assertSucceeds(alice.ref(feedback('alice')).set({ note: '再写细一点', at: 2 }));
  await assertSucceeds(alice.ref(feedback('alice')).set({ pick: '早知道了', note: '再写细一点', at: 3 }));
  await assertSucceeds(alice.ref(`${household}/feed/feedback/alice`).get());
  await assertSucceeds(alice.ref(feedback('alice')).remove());

  await assertFails(alice.ref(feedback('bob')).get());
  await assertFails(alice.ref(feedback('bob')).set({ pick: '想看深的', at: 2 }));
  await assertFails(alice.ref(feedback('bob')).remove());
  await assertFails(alice.ref(`${household}/feed/feedback`).get());
  await assertFails(google('outsider').ref(feedback('outsider')).set({ pick: '想看深的', at: 1 }));
  await assertFails(google('outsider').ref(feedback('outsider')).get());
});

test('feedback with unknown fields, wrong types or oversized text is rejected', async () => {
  const alice = google('alice');
  for (const value of [
    { at: 1 }, { pick: '想看深的' }, { pick: '别的', at: 1 }, { pick: true, at: 1 }, { pick: '想看深的', at: '1' }, { pick: '想看深的', at: 0 },
    { note: '', at: 1 }, { note: 5, at: 1 }, { note: '字'.repeat(2001), at: 1 }, { pick: '想看深的', at: 1, extra: true }, '想看深的',
  ]) await assertFails(alice.ref(feedback('alice')).set(value));
  await assertSucceeds(alice.ref(feedback('alice')).set({ note: '字'.repeat(2000), at: 1 }));
  await assertFails(alice.ref(feedback('alice', 'today')).set({ pick: '想看深的', at: 1 }));
  await assertFails(alice.ref(feedback('alice', '2026-01-02', 'Bad_Slug')).set({ pick: '想看深的', at: 1 }));
  await assertFails(alice.ref(feedback('alice', '2026-01-02', 'a'.repeat(81))).set({ pick: '想看深的', at: 1 }));
});
