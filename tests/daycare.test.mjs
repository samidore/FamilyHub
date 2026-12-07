import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseDaycares } from '../src/data/daycareSchema.mjs';
import { matchesDaycare } from '../src/lib/daycareFiltering.mjs';

const fact = (summary = null, sources = []) => ({ summary, sources });
const dimensions = ['activities', 'teachers', 'indoor', 'outdoor', 'food', 'care', 'screens', 'cost', 'availability'];

function school() {
  return {
    id: 'sample-center', name: 'Sample Center', town: 'Fair Lawn',
    address: '1 Example Street, Fair Lawn, NJ 07410', phone: null,
    officialUrl: 'https://example.org/fair-lawn/', verifiedDate: '2026-12-06', focus: 'half-day',
    assessment: { reason: '公布上午课程。', tradeoff: '实际班级待观察。', nextStep: '核实当前合同。' },
    halfDay: {
      ...fact('官网公布两岁上午班。', ['provider']), status: 'published',
      minAgeMonths: 24, maxAgeMonths: 35, schedule: '9:00–12:00',
    },
    camera: { ...fact('分校明确家长实时访问。', ['provider']), status: 'parent-live' },
    dimensions: Object.fromEntries(dimensions.map((key) => [key, fact()])),
    licensing: {
      ...fact(), id: null, capacity: null, status: 'unverified',
      inspectionStatus: 'reports-pending', findings: [],
    },
    questions: ['两岁班的实际人数和当班老师是谁？'],
    sources: [
      { id: 'provider', label: '分校说明', url: 'https://example.org/fair-lawn/', kind: 'provider', checkedDate: '2026-12-06' },
      { id: 'directory', label: '目录线索', url: 'https://directory.example.org/center/', kind: 'directory', checkedDate: '2026-12-06' },
      { id: 'regulator', label: '官方记录', url: 'https://www.childcarenj.gov/Provider-Search', kind: 'regulator', checkedDate: '2026-12-06' },
    ],
  };
}

const filterRecord = (overrides = {}) => ({
  search: 'sample center fair lawn art outdoor', town: 'Fair Lawn', focus: 'half-day',
  half: 'published', camera: 'parent-live', minAge: 24, maxAge: 35, ...overrides,
});

test('canonical daycare records retain evidence and explicit unknowns without scores', async () => {
  const raw = JSON.parse(await readFile(new URL('../src/data/daycare.json', import.meta.url), 'utf8'));
  const records = parseDaycares(raw);
  assert(records.some((item) => item.halfDay.status === 'published' && item.halfDay.minAgeMonths === 24));
  assert(records.some((item) => item.camera.status === 'parent-live'));
  assert(records.some((item) => item.halfDay.status === 'unknown'));
  for (const item of records) {
    const facts = [item.halfDay, item.camera, item.licensing, ...Object.values(item.dimensions)];
    assert(facts.every((value) => value.summary === null ? value.sources.length === 0 : value.sources.length > 0), item.id);
    assert(!Object.keys(item).some((key) => /score|rating|rank/i.test(key)), item.id);
  }
  for (const id of ['little-ivy-learning-center', 'glen-rock-coop', 'little-crane-montessori', 'first-pres-nursery-ridgewood']) {
    const item = records.find((record) => record.id === id);
    assert(item, `${id}: reviewed younger program must remain identifiable`);
    const candidate = filterRecord({ half: item.halfDay.status,
      minAge: item.halfDay.minAgeMonths, maxAge: item.halfDay.maxAgeMonths });
    assert.equal(matchesDaycare(candidate, { age: '36' }), false, `${id}: the reviewed younger program does not cover age 36`);
  }
});

test('realistic evidence fixture parses while unknown dimensions remain null', () => {
  const [parsed] = parseDaycares([school()]);
  assert.equal(parsed.dimensions.food.summary, null);
  assert.deepEqual(parsed.dimensions.food.sources, []);
});

test('published half day requires provider evidence, an age and concrete hours', () => {
  for (const [field, value] of [['minAgeMonths', null], ['schedule', null], ['summary', null]]) {
    const item = school();
    item.halfDay[field] = value;
    assert.throws(() => parseDaycares([item]), /half day needs|unknown facts/, field);
  }
  const item = school();
  item.halfDay.sources = ['directory'];
  assert.throws(() => parseDaycares([item]), /requires provider evidence/);
});

test('unknown and directory half-day leads stay outside published and age filters', () => {
  for (const half of ['unknown', 'lead', 'conflicting', 'not-offered']) {
    const item = filterRecord({ half });
    assert.equal(matchesDaycare(item, { half: 'published' }), false, half);
    assert.equal(matchesDaycare(item, { age: '24' }), false, half);
    assert.equal(matchesDaycare(item, {}), true, `${half} remains discoverable without a filter`);
  }
  const item = school();
  item.halfDay = { ...fact('目录列上午班，待校方确认。', ['directory']), status: 'lead',
    minAgeMonths: null, maxAgeMonths: null, schedule: 'AM，起止时间待确认' };
  assert.equal(parseDaycares([item])[0].halfDay.status, 'lead');
});

test('age 24 excludes two-and-a-half-year programs and honors published age boundaries', () => {
  assert.equal(matchesDaycare(filterRecord({ minAge: 30 }), { age: '24' }), false);
  assert.equal(matchesDaycare(filterRecord({ minAge: null }), { age: '24' }), false);
  assert.equal(matchesDaycare(filterRecord(), { age: '24' }), true);
  assert.equal(matchesDaycare(filterRecord(), { age: '35' }), true);
  assert.equal(matchesDaycare(filterRecord(), { age: '36' }), false);
  assert.equal(matchesDaycare(filterRecord({ maxAge: null }), { age: '36' }), true);
});

test('only parent-live evidence satisfies the parent livestream filter', () => {
  for (const camera of ['parent-live', 'legacy-live', 'staff-only', 'request-only', 'unknown']) {
    const item = filterRecord({ camera });
    assert.equal(matchesDaycare(item, { camera: 'parent-live' }), camera === 'parent-live', camera);
    assert.equal(matchesDaycare(item, { camera }), true, `each ${camera} status can be found separately`);
  }
});

test('camera access categories cannot be substantiated solely by a directory', () => {
  for (const status of ['parent-live', 'legacy-live', 'staff-only', 'request-only']) {
    const item = school();
    item.camera = { ...fact('目录摄像头信息。', ['directory']), status };
    assert.throws(() => parseDaycares([item]), /requires provider evidence/, status);
  }
});

test('the combined half-day and camera filter never broadens either requirement', () => {
  assert.equal(matchesDaycare(filterRecord(), { half: 'published', camera: 'parent-live', age: '24' }), true);
  assert.equal(matchesDaycare(filterRecord({ half: 'lead' }), { half: 'published', camera: 'parent-live' }), false);
  assert.equal(matchesDaycare(filterRecord({ camera: 'staff-only' }), { half: 'published', camera: 'parent-live' }), false);
});

test('search, town and investigation focus compose without changing evidence status', () => {
  const item = filterRecord();
  assert.equal(matchesDaycare(item, { q: '  OUTDOOR  ', town: 'Fair Lawn', focus: 'half-day' }), true);
  assert.equal(matchesDaycare(item, { q: 'outdoor', town: 'Paramus' }), false);
  assert.equal(matchesDaycare(item, { focus: 'verify-schedule' }), false);
});

test('arbitrary scores, dimension ratings and private fields are rejected', () => {
  for (const key of ['score', 'rating', 'rank', 'childName', 'attendanceHistory']) {
    const item = school();
    item[key] = key === 'score' ? 99 : 'not public evidence';
    assert.throws(() => parseDaycares([item]), /unexpected or missing fields/, key);
  }
  const item = school();
  item.dimensions.food.rating = 5;
  assert.throws(() => parseDaycares([item]), /unexpected or missing fields/);
});

test('facts reject missing, duplicate and unknown source references', () => {
  for (const sources of [[], ['missing'], ['provider', 'provider']]) {
    const item = school();
    item.dimensions.food = fact('学校称提供午餐，菜单待取。', sources);
    assert.throws(() => parseDaycares([item]), /evidence|source|reference/, JSON.stringify(sources));
  }
  const item = school();
  item.dimensions.food = fact(null, ['provider']);
  assert.throws(() => parseDaycares([item]), /unknown facts/);
});

test('official licensing and inspection findings require regulator provenance', () => {
  const item = school();
  item.licensing = { ...fact('目录声称已获许可。', ['directory']), id: 'CCC123456', capacity: 100,
    status: 'official-listed', inspectionStatus: 'reports-pending', findings: [] };
  assert.throws(() => parseDaycares([item]), /requires regulator evidence/);
  item.licensing.sources = ['regulator'];
  item.licensing.inspectionStatus = 'official-history';
  item.licensing.findings = [{ date: '2026-10-01', type: 'inspection', summary: '所需文件待补充。',
    resolution: null, sources: ['provider'] }];
  assert.throws(() => parseDaycares([item]), /requires regulator evidence/);
  item.licensing.findings[0].sources = ['regulator'];
  assert.doesNotThrow(() => parseDaycares([item]));
  item.licensing.findings = [];
  assert.throws(() => parseDaycares([item]), /history must match/);
});

test('source records reject unsafe URLs, invalid dates and duplicate identities', () => {
  for (const url of ['http://example.org/', 'javascript:alert(1)', 'https://user:secret@example.org/']) {
    const item = school();
    item.sources[0].url = url;
    assert.throws(() => parseDaycares([item]), /public HTTPS URL/);
  }
  const item = school();
  item.sources[0].checkedDate = '2026-02-30';
  assert.throws(() => parseDaycares([item]), /invalid date/);
  item.sources[0].checkedDate = '2026-12-06';
  item.sources[1].id = 'provider';
  assert.throws(() => parseDaycares([item]), /duplicate source ID/);
});
