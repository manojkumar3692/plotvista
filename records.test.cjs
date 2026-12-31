const { test } = require('node:test');
const assert = require('node:assert/strict');
const { customerPlan, recordsFor, collision, detailOf, savedValues } = require('./records.cjs');
const plan = require('./scene.json');
const initial = recordsFor(plan, {});
const byId = (n) => initial.find((r) => r.shownNumber === String(n));
test('row view preserves evidence and original review counts', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => initial.filter((r) => r.category === k).length),
    [59, 260, 336, 0]
  );
  assert.equal(initial.filter((r) => !r.label).length, 8);
  assert.equal(byId(33).row.evidence[1].source, 32);
  assert.equal(byId(33).size, '');
  assert.equal(byId(33).shownSize, '9.1 m × 12.2 m');
  assert.deepEqual(byId(34).row.idBetween, [33, 36]);
  assert.equal(byId(34).label, '~34');
  assert.equal(byId(35).shownSize, '7.6 m × 12.2 m');
  assert.equal(byId(36).category, 2);
});
test('customer copies omit private data and estimated dimensions after a partial edit', () => {
  const { row } = byId(33);
  const updated = {
    ...detailOf(row),
    status: 'Reserved',
    details: 'Sunny',
    price: '₹30 lakh',
    facing: 'East',
    privateField: 'omit',
  };
  const clean = customerPlan({ ...plan, saved: { extra: 'omit' } }, { [row.uid]: updated });
  const p = clean.plots.find((p) => p.uid === row.uid);
  assert.equal(p.publicDetails.status, 'Reserved');
  assert.equal(p.publicDetails.price, '₹30 lakh');
  assert.equal(p.publicDetails.size, '');
  assert.equal(p.publicDetails.privateField, undefined);
  assert.equal(clean.plots.find((p) => p.uid === byId(34).row.uid).number, '');
  for (const key of ['reference', 'docId', 'saved']) assert.equal(key in clean, false);
  for (const key of ['evidence', 'suggestSize', 'idBetween', 'suggestNumber', 'review'])
    assert.equal(
      clean.plots.some((p) => key in p),
      false
    );
  assert.deepEqual(
    clean.plots.map((p) => p.shape),
    plan.plots.map((p) => p.shape)
  );
});
test('manual numbers take priority over suggestions and duplicates are caught', () => {
  const { row } = initial.find((p) => !p.label);
  assert.equal(collision(initial, row, '017'), true);
  assert.equal(collision(initial, row, '34'), false);
  const values = { ...detailOf(row), number: '34' };
  const edited = recordsFor(plan, { [row.uid]: values });
  assert.equal(edited.find((p) => p.row === row).category, 3);
  assert.equal(edited.find((p) => p.row === byId(34).row).shownNumber, '');
  assert.equal(edited.filter((p) => p.shownNumber === '34').length, 1);
  assert.equal(collision(edited, byId(17).row, '034'), true);
});
test('draft transfer round-trips accepted and dismissed suggestions', () => {
  const a = byId(33),
    b = byId(34);
  const input = {
    [a.row.uid]: { ...detailOf(a.row), size: a.shownSize },
    [b.row.uid]: { ...detailOf(b.row), dismissed: true },
    unknown: { number: '123', size: '' },
  };
  const edits = savedValues(plan, JSON.parse(JSON.stringify(input)));
  assert.equal(Object.keys(edits).length, 2);
  const restored = recordsFor(plan, edits);
  assert.equal(restored.find((p) => p.row === b.row).label, '');
  assert.equal(restored.find((p) => p.row === a.row).estimated, false);
  assert.equal(
    customerPlan(plan, edits).plots.find((p) => p.uid === a.row.uid).publicDetails.size,
    a.shownSize
  );
});
test('every plot starts available and a status change alone never approves a suggestion', () => {
  assert.ok(initial.every((r) => r.status === 'Available'));
  assert.equal(initial.length, 655);
  const p = initial.find((r) => r.guessed && r.estimated);
  assert.equal(detailOf(p.row, { status: '' }).status, 'Available');
  const changes = { [p.row.uid]: { ...detailOf(p.row), status: 'Sold' } };
  const admin = recordsFor(plan, changes);
  assert.equal(admin.find((r) => r.row === p.row).label, p.label);
  const customer = recordsFor(customerPlan(plan, changes), {});
  const sold = customer.find((r) => r.row.uid === p.row.uid);
  assert.equal(sold.number, '');
  assert.equal(sold.label, p.label);
  assert.equal(sold.guessed, true);
  assert.equal(sold.shownSize, '');
  assert.equal(sold.status, 'Sold');
  assert.equal(customer.filter((r) => r.status === 'Available').length, 654);
});
test('customer labels follow admin confirmation, dismissal and conflicts without sharing private metadata', () => {
  const guessed = byId(34).row,
    other = initial.find((r) => !r.label).row;
  const variants = [
    {},
    { [guessed.uid]: { ...detailOf(guessed), dismissed: true } },
    { [guessed.uid]: { ...detailOf(guessed), number: '34' } },
    { [guessed.uid]: { ...detailOf(guessed), number: '34A' } },
    { [other.uid]: { ...detailOf(other), number: '034' } },
  ];
  for (const edits of variants) {
    const admin = recordsFor(plan, edits);
    const snapshot = customerPlan(plan, edits);
    const customer = recordsFor(snapshot, {});
    assert.deepEqual(
      customer.map((r) => r.label),
      admin.map((r) => r.label)
    );
    assert.equal(
      customer.some((r) => r.estimated),
      false
    );
    const live = recordsFor(
      { plots: snapshot.plots.map(({ uid }) => ({ uid })) },
      Object.fromEntries(snapshot.plots.map((p) => [p.uid, p.publicDetails]))
    );
    assert.deepEqual(
      live.map((r) => r.label),
      customer.map((r) => r.label)
    );
  }
});
