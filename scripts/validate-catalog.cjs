const fs = require('node:fs');
const path = require('node:path');
const engine = require('../graduation-requirements.js');

const VALID_YEARS = new Set(['1年次', '2年次', '3年次', '4年次']);

function validateCatalogBundle({
  courses,
  graduationDefinition,
  relations = [],
  difficulty = [],
  examCatalog = null,
  curriculumLayout = null,
}) {
  const errors = [];

  const courseResult = engine.validateCourses(courses);
  if (!courseResult.valid) {
    errors.push(courseResult.message);
    return { valid: false, errors };
  }

  const courseIds = new Set(courses.map((course) => course.id));

  for (const course of courses) {
    if (!VALID_YEARS.has(course.year)) {
      errors.push(`開講年次(year)が不正です: ${course.id} (${course.year})`);
    }
    if (typeof course.quarter !== 'string' || !course.quarter.trim()) {
      errors.push(`開講Q(quarter)が空です: ${course.id}`);
    }
    if (typeof course.teacher !== 'string') {
      errors.push(`教員情報(teacher)が文字列ではありません: ${course.id}`);
    }
    if (course.url !== undefined && course.url !== '' && !/^https?:\/\//i.test(String(course.url))) {
      errors.push(`シラバスURLが不正です: ${course.id} (${course.url})`);
    }
  }

  const gradResult = engine.validateRequirementsAgainstCourses(graduationDefinition, courses);
  if (!gradResult.valid) {
    errors.push(gradResult.message);
  } else {
    for (const group of graduationDefinition.requirements.foundation.groups) {
      if (!courses.some((course) => course.foundationRequirement === group.metadataValue)) {
        errors.push(`基礎分野「${group.label}」に該当する科目がありません (${group.metadataValue})`);
      }
    }
  }

  if (!Array.isArray(relations)) {
    errors.push('course-relations.json が配列ではありません');
  } else {
    const seenRelations = new Set();
    for (const rel of relations) {
      if (!courseIds.has(rel?.prerequisiteId)) {
        errors.push(`関連科目の前提IDが存在しません: ${rel?.prerequisiteId}`);
      }
      if (!courseIds.has(rel?.successorId)) {
        errors.push(`関連科目の後継IDが存在しません: ${rel?.successorId}`);
      }
      if (rel?.prerequisiteId && rel?.prerequisiteId === rel?.successorId) {
        errors.push(`関連科目が自己参照しています: ${rel.prerequisiteId}`);
      }
      const key = `${rel?.prerequisiteId}>${rel?.successorId}`;
      if (seenRelations.has(key)) {
        errors.push(`関連科目が重複しています: ${key}`);
      }
      seenRelations.add(key);
    }
  }

  if (!Array.isArray(difficulty)) {
    errors.push('difficulty.json が配列ではありません');
  } else {
    const seenDiffIds = new Set();
    for (const entry of difficulty) {
      if (!courseIds.has(entry?.id)) {
        errors.push(`難易度データの科目IDが存在しません: ${entry?.id}`);
      }
      if (seenDiffIds.has(entry?.id)) {
        errors.push(`難易度データの科目IDが重複しています: ${entry?.id}`);
      }
      seenDiffIds.add(entry?.id);
    }
  }

  if (examCatalog) {
    if (!Array.isArray(examCatalog.matched)) {
      errors.push('exam-schedule-catalog.json の matched が配列ではありません');
    } else {
      const seenExamIds = new Set();
      for (const entry of examCatalog.matched) {
        if (!courseIds.has(entry?.courseId)) {
          errors.push(`試験日程データの科目IDが存在しません: ${entry?.courseId}`);
        }
        if (seenExamIds.has(entry?.courseId)) {
          errors.push(`試験日程データの科目IDが重複しています: ${entry?.courseId}`);
        }
        seenExamIds.add(entry?.courseId);
      }
    }
  }

  if (curriculumLayout) {
    if (!Array.isArray(curriculumLayout.coursePlacements)) {
      errors.push('curriculum-tree-layout.json の coursePlacements が配列ではありません');
    } else {
      const seenLayoutIds = new Set();
      for (const entry of curriculumLayout.coursePlacements) {
        if (!courseIds.has(entry?.courseId)) {
          errors.push(`カリキュラム配置データの科目IDが存在しません: ${entry?.courseId}`);
        }
        if (seenLayoutIds.has(entry?.courseId)) {
          errors.push(`カリキュラム配置データの科目IDが重複しています: ${entry?.courseId}`);
        }
        seenLayoutIds.add(entry?.courseId);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function loadAndValidate(rootDir = path.resolve(__dirname, '..')) {
  const readJson = (file) => JSON.parse(fs.readFileSync(path.join(rootDir, file), 'utf8'));
  return validateCatalogBundle({
    courses: readJson('courses.json'),
    graduationDefinition: readJson('graduation-requirements.json'),
    relations: readJson('course-relations.json'),
    difficulty: readJson('difficulty.json'),
    examCatalog: readJson('exam-schedule-catalog.json'),
    curriculumLayout: readJson('curriculum-tree-layout.json'),
  });
}

if (require.main === module) {
  const result = loadAndValidate();
  if (!result.valid) {
    console.error('カタログ整合性チェックに失敗しました:');
    for (const err of result.errors) console.error(` - ${err}`);
    process.exit(1);
  }
  console.log('Catalog integrity check passed.');
}

module.exports = { validateCatalogBundle, loadAndValidate };
