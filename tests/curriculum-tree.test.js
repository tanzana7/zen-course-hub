const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));

test('curriculum tree source data keeps the expected course and relation counts', () => {
  const courses = readJson('courses.json');
  const relations = readJson('course-relations.json');
  const difficulty = readJson('difficulty.json');

  assert.equal(courses.length, 275);
  assert.equal(relations.length, 335);
  assert.equal(relations.filter((entry) => entry.strength === 'strongly_recommended').length, 21);
  assert.equal(relations.filter((entry) => entry.strength === 'recommended').length, 314);
  assert.equal(difficulty.length, 113);
});

test('curriculum relation direction is prerequisite to successor and has no invalid pairs', () => {
  const courses = readJson('courses.json');
  const relations = readJson('course-relations.json');
  const courseIds = new Set(courses.map((course) => course.id));
  const pairKeys = new Set();

  relations.forEach((relation) => {
    assert.ok(courseIds.has(relation.prerequisiteId));
    assert.ok(courseIds.has(relation.successorId));
    assert.notEqual(relation.prerequisiteId, relation.successorId);
    assert.ok(['strongly_recommended', 'recommended'].includes(relation.strength));

    const pairKey = `${relation.prerequisiteId}>${relation.successorId}`;
    assert.equal(pairKeys.has(pairKey), false);
    pairKeys.add(pairKey);
  });
});

test('curriculum relations preserve strong and normal recommendation distinctions', () => {
  const relations = readJson('course-relations.json');
  const strengths = new Set(relations.map((relation) => relation.strength));

  assert.deepEqual([...strengths].sort(), ['recommended', 'strongly_recommended']);
  assert.equal(relations.filter((relation) => relation.strength === 'strongly_recommended').length, 21);
  assert.equal(relations.filter((relation) => relation.strength === 'recommended').length, 314);
});
