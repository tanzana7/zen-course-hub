const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const definition = JSON.parse(fs.readFileSync(path.join(root, 'curriculum-tree-layout.json'), 'utf8'));

test('phase 3 stores an official-map coordinate definition without shipping the PDF', () => {
  assert.equal(definition.source, 'curriculumtree2025_260310.pdf');
  assert.ok(definition.canvas.width >= 2000);
  assert.ok(definition.canvas.height >= 1500);
  assert.ok(definition.bands.some((band) => band.id === 'introduction'));
  assert.ok(definition.bands.some((band) => band.id === 'project'));
  assert.ok(definition.columns.length >= 6);
  assert.equal(fs.existsSync(path.join(root, 'curriculumtree2025_260310.pdf')), false);
});
