const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateCatalogBundle, loadAndValidate } = require('../scripts/validate-catalog.cjs');

const root = path.resolve(__dirname, '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

test('production catalog bundle passes full cross-file integrity checks', () => {
  const result = loadAndValidate(root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
});

test('catalog integrity validator detects missing IDs, duplicates, and dangling references', () => {
  const courses = readJson('courses.json');
  const graduationDefinition = readJson('graduation-requirements.json');

  const brokenCourse = validateCatalogBundle({
    courses: [...courses, { ...courses[0] }],
    graduationDefinition,
  });
  assert.equal(brokenCourse.valid, false);

  const danglingGrad = JSON.parse(JSON.stringify(graduationDefinition));
  danglingGrad.requirements.introduction.courseIds.push('non_existent_2027_course');
  const gradResult = validateCatalogBundle({
    courses,
    graduationDefinition: danglingGrad,
  });
  assert.equal(gradResult.valid, false);
  assert.ok(gradResult.errors.some((msg) => msg.includes('non_existent_2027_course')));

  const danglingOptional = validateCatalogBundle({
    courses,
    graduationDefinition,
    relations: [{ prerequisiteId: 'academic_literacy', successorId: 'missing_rel', strength: 'recommended' }],
    difficulty: [{ id: 'missing_diff', average: 5, votes: 1 }],
    examCatalog: { matched: [{ courseId: 'missing_exam', courseName: 'X', examSlots: [] }] },
    curriculumLayout: { coursePlacements: [{ courseId: 'missing_layout' }] },
  });
  assert.equal(danglingOptional.valid, false);
  assert.ok(danglingOptional.errors.some((msg) => msg.includes('missing_rel')));
  assert.ok(danglingOptional.errors.some((msg) => msg.includes('missing_diff')));
  assert.ok(danglingOptional.errors.some((msg) => msg.includes('missing_exam')));
  assert.ok(danglingOptional.errors.some((msg) => msg.includes('missing_layout')));
});
