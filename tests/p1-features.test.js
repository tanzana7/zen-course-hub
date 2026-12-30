const test = require('node:test');
const assert = require('node:assert/strict');

const courses = require('../courses.json');
const graduationDefinition = require('../graduation-requirements.json');
const simulatorRules = require('../simulator-rules.js');
const qualityUtils = require('../quality-utils.js');
const enrollmentRules = require('../src/domain/enrollment-state.js');
const courseSorting = require('../course-sorting.js');
const { create: createCatalogController } = require('../src/features/catalog/controller.js');
const { create: createEnrollmentController } = require('../src/features/enrollment/controller.js');

const createMockElement = (initial = {}) => {
  const listeners = new Map();
  return {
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
          if (this._set.has(name)) {
            this._set.delete(name);
            return false;
          }
          this._set.add(name);
          return true;
        }
        if (force) this._set.add(name);
        else this._set.delete(name);
        return Boolean(force);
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
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    _listeners: listeners,
    ...initial,
  };
};

test('P1-1: autoPlaceCourses places unplaced courses and respects overwrite flag', () => {
  const coursesMap = new Map(courses.map((course) => [course.id, course]));
  const existing = [{ courseId: 'academic_literacy', year: 2, selectedQuarter: 3 }];

  const skippedResult = simulatorRules.autoPlaceCourses(
    existing,
    coursesMap,
    ['academic_literacy', 'it_literacy', 'unknown_course'],
    { overwrite: false },
  );
  assert.equal(skippedResult.placedCount, 1);
  assert.equal(skippedResult.overwrittenCount, 0);
  assert.equal(skippedResult.skippedCount, 2);
  assert.deepEqual(
    skippedResult.placements.find((p) => p.courseId === 'academic_literacy'),
    { courseId: 'academic_literacy', year: 2, selectedQuarter: 3 },
  );
  assert.deepEqual(
    skippedResult.placements.find((p) => p.courseId === 'it_literacy'),
    { courseId: 'it_literacy', year: 1, selectedQuarter: 1 },
  );

  const overwriteResult = simulatorRules.autoPlaceCourses(existing, coursesMap, ['academic_literacy'], {
    overwrite: true,
  });
  assert.equal(overwriteResult.overwrittenCount, 1);
  assert.deepEqual(
    overwriteResult.placements.find((p) => p.courseId === 'academic_literacy'),
    { courseId: 'academic_literacy', year: 1, selectedQuarter: 1 },
  );
});

test('P1-2: JSON export/import validates schema, rejects corrupt/future payloads, and preserves unknown IDs', () => {
  const payload = qualityUtils.buildExportPayload({
    registeredIds: new Set(['academic_literacy', 'legacy_unknown_id']),
    completedIds: new Set(['it_literacy']),
    simulatorPlan: {
      version: 1,
      placements: [{ courseId: 'academic_literacy', year: 1, selectedQuarter: 1 }],
    },
  });
  const parsed = qualityUtils.parseImportPayload(JSON.stringify(payload));
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.data.registeredIds, ['academic_literacy', 'legacy_unknown_id']);
  assert.deepEqual(parsed.data.completedIds, ['it_literacy']);
  assert.deepEqual(parsed.data.simulatorPlan, {
    version: 1,
    placements: [{ courseId: 'academic_literacy', year: 1, selectedQuarter: 1 }],
  });

  for (const invalidJson of [
    '',
    '{broken',
    '[]',
    JSON.stringify({ schemaVersion: 99, enrollment: { myClasses: [] } }),
    JSON.stringify({ schemaVersion: 1, enrollment: { myClasses: [123] } }),
    JSON.stringify({
      schemaVersion: 1,
      simulatorPlan: { version: 2, placements: [] },
    }),
    JSON.stringify({
      schemaVersion: 1,
      simulatorPlan: { version: 1, placements: [{ courseId: 'a', year: 5, selectedQuarter: 1 }] },
    }),
  ]) {
    assert.equal(qualityUtils.parseImportPayload(invalidJson).valid, false);
  }
});

test('P1-2: share plan encoding/decoding filters unknown IDs and formats readable text', () => {
  const coursesMap = new Map(courses.map((course) => [course.id, course]));
  const encoded = qualityUtils.encodeSharePlan([
    { courseId: 'academic_literacy', year: 1, selectedQuarter: 1 },
    { courseId: 'it_literacy', year: 1, selectedQuarter: 3 },
  ]);
  assert.equal(encoded, 'academic_literacy@1-1,it_literacy@1-3');

  const decoded = qualityUtils.decodeSharePlan(
    'academic_literacy@1-1,unknown_id@2-2,bad_token,it_literacy@1-3',
    coursesMap,
  );
  assert.deepEqual(decoded, [
    { courseId: 'academic_literacy', year: 1, selectedQuarter: 1 },
    { courseId: 'it_literacy', year: 1, selectedQuarter: 3 },
  ]);

  const text = qualityUtils.formatPlanShareText(decoded, coursesMap);
  assert.match(text, /ZEN履修登録Hub 4年計画/);
  assert.match(text, /1年次/);
  assert.match(text, /アカデミックリテラシー/);
  assert.match(text, /ITリテラシー/);
});

test('P1-3: catalog lazily populates detail markup and syncCatalogItemStates updates buttons without DOM rebuild', () => {
  const prevDocument = global.document;
  const prevWindow = global.window;

  const sampleCourse = courses[0];
  const classItemEl = createMockElement();
  const addBtnEl = createMockElement();
  const completeBtnEl = createMockElement();
  const detailBtnEl = createMockElement();
  const detailDivEl = createMockElement({ dataset: { detailLoaded: 'false' } });
  const cardLi = createMockElement({
    dataset: { courseId: sampleCourse.id },
    querySelector(selector) {
      if (selector === '.class-item') return classItemEl;
      if (selector === '.add-predefined') return addBtnEl;
      if (selector === '.complete-predefined') return completeBtnEl;
      if (selector === '.detail-btn') return detailBtnEl;
      if (selector === '.class-detail') return detailDivEl;
      return null;
    },
    querySelectorAll: () => [],
  });
  const appended = [];
  const predefinedList = createMockElement({
    appendChild: (node) => appended.push(node),
    querySelectorAll: (selector) => (selector === '.predefined-item[data-course-id]' ? [cardLi] : []),
  });

  global.document = {
    addEventListener() {},
    getElementById: () => null,
    createElement: () => cardLi,
  };
  global.window = { ZenExam: { detail: () => '' } };

  try {
    const state = {
      coursesReady: true,
      predefinedData: [sampleCourse],
      coursesMap: new Map([[sampleCourse.id, sampleCourse]]),
      registeredClasses: new Set(),
      completedClasses: new Set(),
      difficultyMap: new Map(),
      relationsMap: new Map(),
      graduationDefinition,
      filterYear: 'すべて表示',
      filterQuarter: 'すべて表示',
      filterCategory: '分野',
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
    assert.equal(detailDivEl.innerHTML, '');

    // Clicking detail populates detail markup lazily.
    detailBtnEl.onclick();
    assert.equal(detailDivEl.dataset.detailLoaded, 'true');
    assert.match(detailDivEl.innerHTML, new RegExp(sampleCourse.subject));

    // Differential update preserves detailDivEl.innerHTML and updates button states.
    state.registeredClasses.add(sampleCourse.id);
    catalog.syncCatalogItemStates();
    assert.equal(classItemEl.classList.contains('added'), true);
    assert.equal(addBtnEl.disabled, true);
    assert.equal(addBtnEl.textContent, '履修予定 ✓');
    assert.equal(completeBtnEl.textContent, '履修済みにする');
    assert.equal(detailDivEl.dataset.detailLoaded, 'true');
  } finally {
    global.document = prevDocument;
    global.window = prevWindow;
  }
});

test('P1-1 & P1-3: bulk onboarding commits atomically and renderList skips simulator projection when modal is inactive', () => {
  const prevDocument = global.document;
  const prevWindow = global.window;
  const simulatorModal = createMockElement(); // not .is-active
  const elements = new Map([
    ['simulator-modal', simulatorModal],
    ['earned-credits', createMockElement()],
    ['registered-count', createMockElement()],
    ['registered-credits', createMockElement()],
    ['curriculum-mobile-enrollment-toggle', createMockElement()],
  ]);
  global.window = {};
  global.document = {
    getElementById: (id) => elements.get(id) || null,
    createElement: () => createMockElement({ querySelector: () => createMockElement() }),
  };

  try {
    const values = new Map();
    const storage = {
      getItem: (k) => (values.has(k) ? values.get(k) : null),
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (k) => values.delete(k),
    };
    const state = {
      coursesReady: true,
      registeredClasses: new Set(),
      completedClasses: new Set(),
      coursesMap: new Map(courses.map((c) => [c.id, c])),
      storageWritable: true,
      storageIssues: [],
    };
    let projectionCalls = 0;
    let renderAllCalls = 0;
    const enrollment = createEnrollmentController({
      enrollmentRules,
      list: createMockElement(),
      completedList: createMockElement(),
      storageWarning: createMockElement({ hidden: true }),
      STORAGE_KEYS: {
        REGISTERED: 'myClasses',
        COMPLETED: 'completedClasses',
        SCHEMA_VERSION: 'zenCourseHubStorageSchemaVersion',
      },
      enrollmentStorageBackend: storage,
      qualityUtils,
      state,
      escapeHTML: qualityUtils.escapeHTML,
      renderSimulatorGraduationProjection: () => {
        projectionCalls += 1;
      },
      sumCredits: (arr) => arr.reduce((sum, item) => sum + Number(item.credits || 0), 0),
      analyzeGraduation: () => ({ valid: false }),
      calculateCredits: () => ({ valid: false }),
      renderGraduationGauge() {},
      renderGraduationAnalysis() {},
      renderAll: () => {
        renderAllCalls += 1;
      },
    });

    assert.equal(enrollment.commitBulkRegister(['academic_literacy', 'it_literacy']), true);
    assert.deepEqual([...state.registeredClasses], ['academic_literacy', 'it_literacy']);
    assert.equal(renderAllCalls, 1);

    enrollment.renderList();
    assert.equal(projectionCalls, 0);

    simulatorModal.classList.add('is-active');
    enrollment.renderList();
    assert.equal(projectionCalls, 1);
  } finally {
    global.document = prevDocument;
    global.window = prevWindow;
  }
});

test('GA4 trackEvent safely no-ops without gtag and forwards sanitized metadata when gtag exists', () => {
  const prevGtag = globalThis.gtag;
  try {
    delete globalThis.gtag;
    assert.equal(qualityUtils.trackEvent('onboarding_bulk_register', { course_count: 5 }), false);

    const calls = [];
    globalThis.gtag = (type, name, params) => calls.push({ type, name, params });
    assert.equal(qualityUtils.trackEvent('simulator_auto_place', { mode: 'add', placed_count: 3 }), true);
    assert.deepEqual(calls, [
      { type: 'event', name: 'simulator_auto_place', params: { mode: 'add', placed_count: 3 } },
    ]);

    globalThis.gtag = () => {
      throw new Error('blocked');
    };
    assert.equal(qualityUtils.trackEvent('data_export_json', { registered_count: 1 }), false);
  } finally {
    if (prevGtag === undefined) delete globalThis.gtag;
    else globalThis.gtag = prevGtag;
  }
});

test('index.html and style.css no longer bundle unused embedded curriculum map assets', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.resolve(__dirname, '..');
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const styleCss = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

  assert.doesNotMatch(indexHtml, /id="curriculum-tree-view"/);
  assert.doesNotMatch(indexHtml, /src\/features\/curriculum\//);
  assert.match(indexHtml, /id="curriculum-tree-nav"/);
  assert.doesNotMatch(styleCss, /body\.curriculum-tree-mode \.curriculum-tree-view/);
});

test('qualityUtils.debounce coalesces rapid calls into a single trailing invocation', async () => {
  let count = 0;
  let lastArg = null;
  const debounced = qualityUtils.debounce((value) => {
    count += 1;
    lastArg = value;
  }, 20);

  debounced('a');
  debounced('ab');
  debounced('abc');
  assert.equal(count, 0);

  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(count, 1);
  assert.equal(lastArg, 'abc');
});
