const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const courses = require('../courses.json');
const graduationDefinition = require('../graduation-requirements.json');
const graduationEngine = require('../graduation-requirements.js');
const simulatorRules = require('../simulator-rules.js');
const qualityUtils = require('../quality-utils.js');
const enrollmentRules = require('../src/domain/enrollment-state.js');
const courseSorting = require('../course-sorting.js');
const examSchedule = require('../exam-schedule.js');
const { create: createGraduationController } = require('../src/features/graduation/controller.js');
const { create: createEnrollmentController } = require('../src/features/enrollment/controller.js');
const { create: createCatalogController } = require('../src/features/catalog/controller.js');

const createMockElement = (initial = {}) => ({
  textContent: '',
  innerHTML: '',
  hidden: false,
  disabled: false,
  value: '',
  dataset: {},
  classList: {
    _set: new Set(),
    add(...names) {
      names.forEach((name) => this._set.add(name));
    },
    remove(...names) {
      names.forEach((name) => this._set.delete(name));
    },
    toggle(name, force) {
      if (force === undefined) {
        if (this._set.has(name)) this._set.delete(name);
        else this._set.add(name);
      } else if (force) {
        this._set.add(name);
      } else {
        this._set.delete(name);
      }
    },
    contains(name) {
      return this._set.has(name);
    },
  },
  attributes: {},
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  },
  removeAttribute(name) {
    delete this.attributes[name];
  },
  appendChild() {},
  append() {},
  replaceChildren() {},
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  ...initial,
});

test('P0-1: home graduation gauge and analysis exclude unknown IDs while keeping storage warning', () => {
  const knownIds = ['academic_literacy', 'it_literacy'];
  const filtered = graduationEngine.filterKnownCourseIds(
    [...knownIds, 'removed_course_2026', 'academic_literacy'],
    courses,
  );
  assert.deepEqual(filtered, knownIds);

  const coursesMap = new Map(courses.map((course) => [course.id, course]));
  const state = {
    registeredClasses: new Set(['it_literacy', 'removed_planned_2026']),
    completedClasses: new Set(['academic_literacy', 'removed_completed_2026']),
    coursesMap,
    predefinedData: courses,
    graduationDefinition,
    courseValidationError: null,
    storageWritable: true,
    storageIssues: [],
  };

  const prevWindow = global.window;
  const prevDocument = global.document;
  const elements = new Map([
    ['earned-credits', createMockElement()],
    ['registered-count', createMockElement()],
    ['registered-credits', createMockElement()],
    ['curriculum-mobile-enrollment-toggle', createMockElement()],
  ]);
  const storageWarning = createMockElement({ hidden: true });
  const listEl = createMockElement();
  const completedListEl = createMockElement();

  global.window = { GraduationRequirementsEngine: graduationEngine };
  global.document = {
    getElementById: (id) => elements.get(id) || null,
    querySelector: () => null,
    createElement: () => createMockElement({ querySelector: () => createMockElement() }),
  };

  try {
    const grad = createGraduationController({
      state,
      escapeHTML: qualityUtils.escapeHTML,
    });
    const creditStats = grad.calculateCredits(state);
    assert.equal(creditStats.valid, true);
    assert.equal(creditStats.totalCredits, 4);

    const analyzedInputs = [];
    const enrollment = createEnrollmentController({
      enrollmentRules,
      list: listEl,
      completedList: completedListEl,
      storageWarning,
      STORAGE_KEYS: {
        REGISTERED: 'myClasses',
        COMPLETED: 'completedClasses',
        SCHEMA_VERSION: 'zenCourseHubStorageSchemaVersion',
      },
      enrollmentStorageBackend: { getItem: () => null, setItem() {}, removeItem() {} },
      qualityUtils,
      state,
      escapeHTML: qualityUtils.escapeHTML,
      renderSimulatorGraduationProjection() {},
      sumCredits: grad.sumCredits,
      analyzeGraduation: (ids) => {
        analyzedInputs.push(ids);
        return grad.analyzeGraduation(ids);
      },
      calculateCredits: grad.calculateCredits,
      renderGraduationGauge() {},
      renderGraduationAnalysis(completed, planned) {
        assert.equal(completed.valid, true);
        assert.equal(planned.valid, true);
      },
      renderAll() {},
    });

    enrollment.updateStorageWarning();
    assert.equal(storageWarning.hidden, false);
    assert.match(storageWarning.textContent, /2件の保存済み科目は現在の授業データにないため保持しています/);

    enrollment.renderList();
    assert.deepEqual(analyzedInputs, [['academic_literacy'], ['academic_literacy', 'it_literacy']]);
    assert.equal(elements.get('earned-credits').textContent, 2);
    assert.equal(elements.get('registered-count').textContent, 1);
    assert.equal(elements.get('registered-credits').textContent, 2);
  } finally {
    global.window = prevWindow;
    global.document = prevDocument;
  }
});

test('P0-2: simulator plan storage rejects corrupt/future data without overwriting and verifies writes', () => {
  const key = 'fourYearSimulatorPlanV1';

  for (const raw of [
    '{broken',
    'null',
    'undefined',
    '[]',
    '{"version":0,"placements":[]}',
    '{"version":99,"placements":[]}',
  ]) {
    const values = new Map([[key, raw]]);
    const storage = {
      getItem: (k) => (values.has(k) ? values.get(k) : null),
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (k) => values.delete(k),
    };
    const read = simulatorRules.readPlanState(storage, key);
    assert.equal(read.writable, false);
    assert.deepEqual(read.plan, simulatorRules.createEmptyPlan());

    const saveResult = simulatorRules.savePlanChange(storage, key, simulatorRules.createEmptyPlan());
    assert.equal(saveResult.saved, false);
    assert.equal(values.get(key), raw);
  }

  // Read-back mismatch rolls back to the previous persisted plan.
  const previous = JSON.stringify({
    version: 1,
    placements: [{ courseId: 'academic_literacy', year: 1, selectedQuarter: 1 }],
  });
  const values = new Map([[key, previous]]);
  let ignoreNextWrite = true;
  const mismatchStorage = {
    getItem: (k) => (values.has(k) ? values.get(k) : null),
    setItem: (k, v) => {
      if (ignoreNextWrite) {
        ignoreNextWrite = false;
        return;
      }
      values.set(k, String(v));
    },
    removeItem: (k) => values.delete(k),
  };
  const nextPlan = { version: 1, placements: [] };
  const mismatchResult = simulatorRules.savePlanChange(mismatchStorage, key, nextPlan);
  assert.equal(mismatchResult.saved, false);
  assert.equal(mismatchResult.rollbackSucceeded, true);
  assert.equal(values.get(key), previous);

  // Unavailable storage & resetPlanStorage
  const throwingStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('SecurityError');
    },
  };
  assert.equal(simulatorRules.readPlanState(throwingStorage, key).status, 'unavailable');
  assert.throws(() => simulatorRules.resetPlanStorage(throwingStorage, key));
  assert.deepEqual(simulatorRules.resetPlanStorage(mismatchStorage, key), simulatorRules.createEmptyPlan());
});

test('P0-3: filterIntro is removed and multilingual filter uses graduationDefinition IDs instead of subject name', () => {
  const navSource = fs.readFileSync(
    path.join(__dirname, '..', 'src/features/navigation/controller.js'),
    'utf8',
  );
  const catalogSource = fs.readFileSync(
    path.join(__dirname, '..', 'src/features/catalog/controller.js'),
    'utf8',
  );
  assert.doesNotMatch(navSource, /filterIntro|intro-filter/);
  assert.doesNotMatch(catalogSource, /filterIntro|多言語ITコミュニケーション/);

  const prevDocument = global.document;
  const prevWindow = global.window;
  const appended = [];
  const predefinedList = createMockElement({
    appendChild: (node) => appended.push(node),
  });
  const elements = new Map([
    ['filter-active-count', createMockElement()],
    ['search-count', createMockElement()],
    ['clear-course-filters', createMockElement()],
  ]);
  global.document = {
    addEventListener() {},
    getElementById: (id) => elements.get(id) || null,
    createElement: () =>
      createMockElement({
        querySelector: () => createMockElement(),
        querySelectorAll: () => [],
      }),
  };
  global.window = { ZenExam: { detail: () => '' } };

  try {
    const customCourse = {
      id: 'multilingual_it_comm',
      subject: '名称変更後の多言語科目',
      teacher: '教員A',
      credits: 2,
      year: '1年次',
      category: '必修',
      quarter: '1Q',
      tag: '必修',
    };
    const state = {
      coursesReady: true,
      predefinedData: [customCourse],
      coursesMap: new Map([[customCourse.id, customCourse]]),
      registeredClasses: new Set(),
      completedClasses: new Set(),
      difficultyMap: new Map(),
      relationsMap: new Map(),
      graduationDefinition,
      filterYear: 'すべて表示',
      filterQuarter: 'すべて表示',
      filterCategory: '多言語情報理解',
      filterRequirement: 'すべて表示',
      filterSearch: '',
      difficultySort: 'default',
      excludePixiv: false,
    };
    const catalog = createCatalogController({
      predefinedList,
      relatedCourseDetailHost: null,
      sortCourses: courseSorting.sortCourses,
      state,
      escapeHTML: qualityUtils.escapeHTML,
      sanitizeExternalUrl: qualityUtils.sanitizeExternalUrl,
      syncCourseSortOptions() {},
      saveFilterPreferences() {},
      commitStateChange() {},
    });
    catalog.renderPredefinedList();
    assert.equal(appended.length, 1);
    assert.equal(appended[0].dataset.courseId, 'multilingual_it_comm');
  } finally {
    global.document = prevDocument;
    global.window = prevWindow;
  }
});

test('P0-4: exam-feedback handles failed catalog load without passing 0 and app.js avoids alert()', () => {
  const summaryEl = createMockElement();
  const hostEl = createMockElement();
  const doc = {
    getElementById: (id) => (id === 'exam-list' ? hostEl : null),
    querySelector: (selector) => (selector === '#exam-schedule > summary' ? summaryEl : null),
    addEventListener() {},
  };
  const win = {
    document: doc,
    ZenExamSchedule: examSchedule,
    ZenQualityUtils: qualityUtils,
    fetch: () => Promise.reject(new Error('network down')),
  };

  const examFeedbackSource = fs.readFileSync(path.join(__dirname, '..', 'exam-feedback.js'), 'utf8');
  vm.runInNewContext(examFeedbackSource, { window: win, fetch: win.fetch, console });

  return win.ZenExam.ready.then(() => {
    win.ZenExam.renderEnrollment(['academic_literacy'], []);
    assert.equal(hostEl.textContent, examSchedule.MESSAGES.error);
    assert.equal(summaryEl.textContent, '試験日程');

    const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    assert.doesNotMatch(appSource, /\balert\s*\(/);
    assert.match(appSource, /data-status-reload-btn/);
  });
});
