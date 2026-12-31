import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recordsFor, customerPlan } from './records.cjs';
import { overlapMap, validate } from './validation.js';

function box(x, y, w, h) {
  return [[x, y], [x+w, y], [x+w, y+h], [x, y+h]];
}
const row = (uid, ...shape) => ({uid, shape, number: uid, size: [10, 20]});
const inspect = (plan, edits = {}) =>
  validate(plan, recordsFor(plan, edits), overlapMap(plan.plots));

test('holes, shared edges, corner contacts and disjoint triangles are not overlaps', () => {
  const lots = [
    row('1', box(0,0,10,10), box(2,2,6,6)),
    row('2', box(3,3,3,3)), row('3', box(10,0,10,10)),
    row('4', [[20,10],[24,10],[20,14]]),
    row('5', [[24,14],[24,10],[20,14]]),
  ];
  assert.equal(overlapMap(lots).size, 0);
});

test('partial overlap and containment identify both boundaries, independent of edits', () => {
  const plan = {plots:[row('1',box(0,0,5,5)),row('2',box(4,3,4,4)),row('3',box(1,1,1,1))]};
  const report = inspect(plan, {'1':{status:'Sold'}});
  assert.equal(report.issues.size, 3);
  assert.match(report.issues.get('1')[0], /B002/);
  assert.match(report.issues.get('1')[0], /B003/);
  assert.match(report.issues.get('2')[0], /B001/);
});

test('missing information stays flagged after status edits and clears after correction', () => {
  const plan = {plots:[{uid:'a',shape:[box(0,0,1,1)],numberIssue:'Duplicate number 2 in PDF'}]};
  assert.deepEqual(inspect(plan,{a:{status:'Sold'}}).issues.get('a'),
    ['Duplicate number 2 in PDF','Missing size']);
  assert.equal(inspect(plan,{a:{number:'12',size:'30 ft'}}).issues.size, 0);
});

test('duplicate labels, suggestions and plan-wide mismatches are advisory and private', () => {
  const plan = {printedTotal:5,declaredArea:100,outlineArea:90,plots:[
    {...row('1',box(0,0,1,1)),pdfMismatch:true},row('01',box(1,0,1,1)),
    {uid:'3',shape:[box(2,0,1,1)],suggestNumber:3,suggestSize:[10,20]},
  ]};
  const report = inspect(plan);
  assert.equal(report.general.length, 2);
  assert.match(report.issues.get('1').join(' '), /align with PDF/);
  assert.match(report.issues.get('01')[0], /Duplicate/);
  assert.deepEqual(report.issues.get('3'), ['Confirm suggested number','Confirm suggested size']);
  assert.doesNotMatch(JSON.stringify(customerPlan(plan)), /printedTotal|pdfMismatch|declaredArea/);
});

test('existing bundled projects have no spurious geometric overlaps', () => {
  for (const file of ['scene.json','siruvani.json']) {
    const plan = JSON.parse(readFileSync(new URL(file,import.meta.url)));
    assert.equal(overlapMap(plan.plots).size,0);
  }
});

test('AI proposals stay admin-only until accepted, and dismissal hides them', () => {
  const plan = {aiRecovered:true, plots:[{uid:'a',shape:[box(0,0,1,1)],
    aiSuggestion:{number:'A12',size:'30 x 40 ft'}}]};
  const result = inspect(plan);
  assert.match(result.general[0], /AI classified/);
  assert.match(result.issues.get('a').join(' '), /AI suggests plot A12/);
  assert.doesNotMatch(JSON.stringify(customerPlan(plan)), /aiSuggestion|A12|aiRecovered|30 x 40/);
  assert.doesNotMatch(inspect(plan,{a:{dismissed:true}}).issues.get('a').join(' '), /AI suggests/);
  const accepted = {a:{number:'A12',size:'30 x 40 ft'}};
  assert.equal(inspect(plan,accepted).issues.size,0);
  assert.equal(customerPlan(plan,accepted).plots[0].publicDetails.number,'A12');
});
