const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const layout = JSON.parse(fs.readFileSync(path.join(root, 'curriculum-tree-layout.json'), 'utf8'));
const courses = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));

test('phase 5 high-resolution audit records additional individual placements', () => {
  assert.equal(layout.pdfPage.inspection.highResolution.renderDpi, 150);
  assert.equal(layout.pdfPage.inspection.highResolution.regions, 16);
  assert.ok(layout.coursePlacements.length >= 120);
  assert.equal(
    layout.coursePlacements.filter((entry) => entry.confidence === 'confirmed').length,
    layout.coursePlacements.length,
  );
  assert.equal(
    layout.coursePlacements.filter((entry) => entry.verificationMethod === 'visual-tile-150dpi').length,
    38,
  );
});

test('phase 5 placement IDs remain a complete subset of the catalog', () => {
  const ids = new Set(courses.map((course) => course.id));
  const placements = layout.coursePlacements;
  assert.equal(new Set(placements.map((entry) => entry.courseId)).size, placements.length);
  assert.ok(placements.every((entry) => ids.has(entry.courseId)));
  assert.ok(layout.pdfOnlySubjects.includes('人生設計とお金の管理'));
});
