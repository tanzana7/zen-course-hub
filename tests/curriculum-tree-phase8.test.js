const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const audit = JSON.parse(
  fs.readFileSync(path.join(root, 'docs/curriculum-tree-phase8-course-audit.json'), 'utf8'),
);
const layout = JSON.parse(fs.readFileSync(path.join(root, 'curriculum-tree-layout.json'), 'utf8'));
const courses = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));

test('phase 8 audit covers all catalog courses and every exact duplicate slot', () => {
  assert.equal(audit.catalogCourseCount, 275);
  assert.equal(audit.placementCount, 275);
  assert.equal(audit.entries.length, 275);
  assert.equal(audit.exactDuplicateSlotCount, 18);
  assert.equal(audit.exactDuplicateEntryCount, 36);
  assert.equal(audit.coordinateCorrections, 0);
  assert.equal(audit.demotedEntries, 0);
  assert.equal(audit.duplicateGroups.length, 18);
  assert.ok(
    audit.duplicateGroups.every(
      (group) => group.status === 'unresolved' && group.coordinateAction === 'preserved',
    ),
  );
  assert.equal(new Set(audit.entries.map((entry) => entry.courseId)).size, 275);
  assert.ok(audit.entries.every((entry) => courses.some((course) => course.id === entry.courseId)));
});

test('phase 8 preserves source coordinates', () => {
  const byId = new Map(layout.coursePlacements.map((entry) => [entry.courseId, entry]));
  for (const group of audit.duplicateGroups) {
    const source = byId.get(group.courseIds[0]);
    assert.deepEqual(group.rectangle, [source.x, source.y, source.width, source.height]);
    assert.equal(group.courseIds.length, 2);
  }
});
