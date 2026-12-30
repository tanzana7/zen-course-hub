const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const audit = JSON.parse(
  fs.readFileSync(path.join(root, 'docs/curriculum-tree-phase7-course-audit.json'), 'utf8'),
);
const courses = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));
const relations = JSON.parse(fs.readFileSync(path.join(root, 'course-relations.json'), 'utf8'));

test('phase 7 audit covers every catalog course and classifies exact collisions', () => {
  assert.equal(audit.catalogCourseCount, 275);
  assert.equal(audit.placementCount, 275);
  assert.equal(audit.entries.length, 275);
  assert.equal(new Set(audit.entries.map((entry) => entry.courseId)).size, 275);
  assert.equal(audit.exactDuplicateSlotCount, 18);
  assert.equal(audit.exactDuplicateEntryCount, 36);
  assert.equal(audit.entries.filter((entry) => !entry.coordinateVerified).length, 36);
  assert.ok(audit.entries.every((entry) => courses.some((course) => course.id === entry.courseId)));
});

test('phase 7 preserves the 335 advisory relations and valid IDs', () => {
  const ids = new Set(courses.map((course) => course.id));
  assert.equal(relations.length, 335);
  assert.ok(relations.every((relation) => ids.has(relation.prerequisiteId) && ids.has(relation.successorId)));
  assert.ok(relations.every((relation) => relation.prerequisiteId !== relation.successorId));
  assert.equal(
    new Set(relations.map((relation) => `${relation.prerequisiteId}|${relation.successorId}`)).size,
    relations.length,
  );
});
