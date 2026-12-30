const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = require('./helpers/hub-source.cjs').readHubSource();
const courses = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));

test('curriculum redesign keeps the public navigation hidden and exposes a local preview gate', () => {
  assert.match(index, /id="curriculum-tree-nav"[^>]*hidden/);
  assert.match(app, /curriculumPreview/);
  assert.match(app, /127\.0\.0\.1/);
});

test('curriculum redesign uses the existing 275 course catalog without inventing IDs', () => {
  assert.equal(courses.length, 275);
  assert.equal(new Set(courses.map((course) => course.id)).size, 275);
});
