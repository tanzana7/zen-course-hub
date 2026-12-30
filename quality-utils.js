/**
 * Quality Pass V1 utilities.
 *
 * Enrollment data intentionally keeps the legacy `myClasses` and
 * `completedClasses` array format.  A separate schema key lets future
 * versions refuse an unsafe overwrite without forcing a destructive migration
 * when an existing user opens the app.
 */
(function exposeQualityUtils(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ZenQualityUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const CURRENT_STORAGE_SCHEMA_VERSION = 1;

  const normalizeIdArray = (value) => {
    if (!Array.isArray(value)) return { valid: false, ids: [] };
    const ids = [];
    const seen = new Set();
    for (const item of value) {
      const candidate =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && typeof item.id === 'string'
            ? item.id
            : null;
      if (candidate === null || !candidate.trim()) return { valid: false, ids: [] };
      const id = candidate.trim();
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return { valid: true, ids };
  };

  const parseIdList = (raw) => {
    if (raw === null) return { status: 'missing', ids: [] };
    if (raw === 'undefined' || raw === 'null') return { status: 'corrupt', ids: [] };
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const normalized = normalizeIdArray(parsed);
        return normalized.valid ? { status: 'legacy', ids: normalized.ids } : { status: 'invalid', ids: [] };
      }
      if (parsed && typeof parsed === 'object' && Number.isInteger(parsed.schemaVersion)) {
        if (parsed.schemaVersion > CURRENT_STORAGE_SCHEMA_VERSION) {
          return { status: 'future', ids: [] };
        }
        const normalized = normalizeIdArray(parsed.ids);
        return normalized.valid ? { status: 'valid', ids: normalized.ids } : { status: 'invalid', ids: [] };
      }
      return { status: 'invalid', ids: [] };
    } catch (error) {
      return { status: 'corrupt', ids: [] };
    }
  };

  const readSchemaVersion = (storage, key) => {
    try {
      const raw = storage.getItem(key);
      if (raw === null) return { status: 'legacy', version: 0 };
      const version = Number(raw);
      if (!Number.isInteger(version) || version < 1) return { status: 'corrupt', version: null };
      if (version > CURRENT_STORAGE_SCHEMA_VERSION) return { status: 'future', version };
      return { status: 'valid', version };
    } catch (error) {
      return { status: 'unavailable', version: null };
    }
  };

  const readEnrollmentState = (storage, keys) => {
    try {
      const registeredRaw = storage.getItem(keys.registered);
      const completedRaw = storage.getItem(keys.completed);
      const registered = parseIdList(registeredRaw);
      const completed = parseIdList(completedRaw);
      const schema = readSchemaVersion(storage, keys.schemaVersion);
      const statuses = [registered.status, completed.status, schema.status];
      const writable = !statuses.some((status) =>
        ['corrupt', 'invalid', 'future', 'unavailable'].includes(status),
      );
      return { registered, completed, schema, writable };
    } catch (error) {
      return {
        registered: { status: 'unavailable', ids: [] },
        completed: { status: 'unavailable', ids: [] },
        schema: { status: 'unavailable', version: null },
        writable: false,
        error,
      };
    }
  };

  const rollback = (storage, previous, keys) => {
    const rollbackErrors = [];
    for (const key of [keys.registered, keys.completed, keys.schemaVersion]) {
      try {
        if (previous[key] === null) storage.removeItem(key);
        else storage.setItem(key, previous[key]);
      } catch (error) {
        rollbackErrors.push({ key, error });
      }
    }
    return { succeeded: rollbackErrors.length === 0, errors: rollbackErrors };
  };

  const saveEnrollmentState = (storage, keys, registeredIds, completedIds) => {
    const current = readEnrollmentState(storage, keys);
    if (!current.writable) {
      return {
        saved: false,
        rollbackSucceeded: true,
        error: new Error('保存データの形式またはスキーマを確認できないため上書きしません'),
      };
    }
    const registered = normalizeIdArray(Array.from(registeredIds || []));
    const completed = normalizeIdArray(Array.from(completedIds || []));
    if (!registered.valid || !completed.valid) {
      return { saved: false, rollbackSucceeded: true, error: new TypeError('履修データの形式が不正です') };
    }

    const next = {
      [keys.registered]: JSON.stringify(registered.ids),
      [keys.completed]: JSON.stringify(completed.ids),
      [keys.schemaVersion]: String(CURRENT_STORAGE_SCHEMA_VERSION),
    };
    const previous = {};
    try {
      for (const key of Object.keys(next)) previous[key] = storage.getItem(key);
    } catch (error) {
      return { saved: false, rollbackSucceeded: true, error };
    }

    try {
      for (const key of [keys.registered, keys.completed, keys.schemaVersion]) {
        storage.setItem(key, next[key]);
        if (storage.getItem(key) !== next[key]) throw new Error(`保存内容を検証できませんでした: ${key}`);
      }
      return { saved: true, rollbackSucceeded: true };
    } catch (error) {
      const restored = rollback(storage, previous, keys);
      return {
        saved: false,
        rollbackSucceeded: restored.succeeded,
        rollbackErrors: restored.errors,
        error,
      };
    }
  };

  const escapeHTML = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (character) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[character],
    );

  const sanitizeExternalUrl = (value) => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!/^https?:\/\//i.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null;
    } catch (error) {
      return null;
    }
  };

  // The curriculum canvas may be much larger than a phone viewport. Fit mode
  // is intentionally allowed below the ordinary 25% manual-zoom floor so the
  // complete map remains discoverable without changing the user's normal zoom
  // controls.
  const calculateCurriculumFit = ({
    viewportWidth,
    viewportHeight,
    contentWidth,
    contentHeight,
    padding = 28,
    maxScale = 1,
    minScale = 0.05,
  }) => {
    const width = Number(viewportWidth);
    const height = Number(viewportHeight);
    const contentW = Number(contentWidth);
    const contentH = Number(contentHeight);
    if (
      ![width, height, contentW, contentH].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0 ||
      contentW <= 0 ||
      contentH <= 0
    ) {
      return { scale: 1, panX: 0, panY: 0, availableWidth: 0, availableHeight: 0 };
    }
    const availableWidth = Math.max(1, width - Math.max(0, Number(padding) || 0));
    const availableHeight = Math.max(1, height - Math.max(0, Number(padding) || 0));
    const rawScale = Math.min(availableWidth / contentW, availableHeight / contentH, Number(maxScale) || 1);
    const scale = Math.max(Number(minScale) || 0.05, Math.min(Number(maxScale) || 1, rawScale));
    return {
      scale: Number(scale.toFixed(4)),
      panX: Number(((width - contentW * scale) / 2).toFixed(2)),
      panY: Number(((height - contentH * scale) / 2).toFixed(2)),
      availableWidth,
      availableHeight,
    };
  };

  const buildExportPayload = ({ registeredIds, completedIds, simulatorPlan }) => {
    const registered = normalizeIdArray(Array.from(registeredIds || []));
    const completed = normalizeIdArray(Array.from(completedIds || []));
    const placements = Array.isArray(simulatorPlan?.placements)
      ? simulatorPlan.placements
          .filter(
            (item) =>
              item &&
              typeof item.courseId === 'string' &&
              item.courseId.trim() &&
              Number.isInteger(item.year) &&
              item.year >= 1 &&
              item.year <= 4 &&
              Number.isInteger(item.selectedQuarter) &&
              item.selectedQuarter >= 1 &&
              item.selectedQuarter <= 4,
          )
          .map((item) => ({
            courseId: item.courseId.trim(),
            year: item.year,
            selectedQuarter: item.selectedQuarter,
          }))
      : [];
    return {
      schemaVersion: CURRENT_STORAGE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      enrollment: {
        myClasses: registered.valid ? registered.ids : [],
        completedClasses: completed.valid ? completed.ids : [],
      },
      simulatorPlan: {
        version: 1,
        placements,
      },
    };
  };

  const parseImportPayload = (rawJson) => {
    if (typeof rawJson !== 'string' || !rawJson.trim()) {
      return { valid: false, error: 'インポートするデータが空です。' };
    }
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch (_error) {
      return { valid: false, error: 'JSONの形式が正しくありません。' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'インポートデータの形式が不正です。' };
    }
    if (
      parsed.schemaVersion !== undefined &&
      (!Number.isInteger(parsed.schemaVersion) ||
        parsed.schemaVersion < 1 ||
        parsed.schemaVersion > CURRENT_STORAGE_SCHEMA_VERSION)
    ) {
      return { valid: false, error: '対応していないデータバージョンです。' };
    }

    const enrollmentObj =
      parsed.enrollment && typeof parsed.enrollment === 'object' ? parsed.enrollment : parsed;
    const rawRegistered = enrollmentObj.myClasses;
    const rawCompleted = enrollmentObj.completedClasses;
    const registered =
      rawRegistered === undefined ? { valid: true, ids: [] } : normalizeIdArray(rawRegistered);
    const completed = rawCompleted === undefined ? { valid: true, ids: [] } : normalizeIdArray(rawCompleted);
    if (!registered.valid || !completed.valid) {
      return { valid: false, error: '履修データの形式が不正です。' };
    }
    if (rawRegistered === undefined && rawCompleted === undefined && parsed.simulatorPlan === undefined) {
      return { valid: false, error: '履修データまたは4年計画が見つかりません。' };
    }

    const registeredSet = new Set(registered.ids);
    const deduplicatedCompleted = completed.ids.filter((id) => !registeredSet.has(id));

    let simulatorPlan = null;
    if (parsed.simulatorPlan !== undefined) {
      const plan = parsed.simulatorPlan;
      if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
        return { valid: false, error: '4年計画データの形式が不正です。' };
      }
      if (plan.version !== undefined && (!Number.isInteger(plan.version) || plan.version !== 1)) {
        return { valid: false, error: '対応していない4年計画バージョンです。' };
      }
      if (!Array.isArray(plan.placements)) {
        return { valid: false, error: '4年計画の配置配列が不正です。' };
      }
      const seenCourseIds = new Set();
      const placements = [];
      for (const item of plan.placements) {
        if (!item || typeof item !== 'object') {
          return { valid: false, error: '4年計画の配置データに不正な項目があります。' };
        }
        const courseId = typeof item.courseId === 'string' ? item.courseId.trim() : '';
        const year = Number(item.year);
        const selectedQuarter = Number(item.selectedQuarter ?? item.startQuarter ?? item.quarter);
        if (
          !courseId ||
          !Number.isInteger(year) ||
          year < 1 ||
          year > 4 ||
          !Number.isInteger(selectedQuarter) ||
          selectedQuarter < 1 ||
          selectedQuarter > 4
        ) {
          return { valid: false, error: '4年計画の年次・クォーター情報が不正です。' };
        }
        if (!seenCourseIds.has(courseId)) {
          seenCourseIds.add(courseId);
          placements.push({ courseId, year, selectedQuarter });
        }
      }
      simulatorPlan = { version: 1, placements };
    }

    return {
      valid: true,
      data: {
        registeredIds: registered.ids,
        completedIds: deduplicatedCompleted,
        simulatorPlan,
      },
    };
  };

  const encodeSharePlan = (placements) => {
    if (!Array.isArray(placements) || placements.length === 0) return '';
    return placements
      .filter(
        (item) =>
          item &&
          typeof item.courseId === 'string' &&
          /^[a-zA-Z0-9_-]+$/.test(item.courseId) &&
          Number.isInteger(item.year) &&
          item.year >= 1 &&
          item.year <= 4 &&
          Number.isInteger(item.selectedQuarter) &&
          item.selectedQuarter >= 1 &&
          item.selectedQuarter <= 4,
      )
      .map((item) => `${item.courseId}@${item.year}-${item.selectedQuarter}`)
      .join(',');
  };

  const decodeSharePlan = (encoded, coursesMap) => {
    if (typeof encoded !== 'string' || !encoded.trim() || !(coursesMap instanceof Map)) {
      return [];
    }
    const seen = new Set();
    const placements = [];
    for (const token of encoded.trim().split(',')) {
      const match = /^([a-zA-Z0-9_-]+)@([1-4])-([1-4])$/.exec(token.trim());
      if (!match) continue;
      const courseId = match[1];
      const year = Number(match[2]);
      const selectedQuarter = Number(match[3]);
      if (!coursesMap.has(courseId) || seen.has(courseId)) continue;
      seen.add(courseId);
      placements.push({ courseId, year, selectedQuarter });
    }
    return placements;
  };

  const formatPlanShareText = (placements, coursesMap) => {
    if (!Array.isArray(placements) || !(coursesMap instanceof Map)) return '';
    const byYearQuarter = new Map();
    for (const placement of placements) {
      const course = coursesMap.get(placement?.courseId);
      if (!course) continue;
      const key = `${placement.year}-${placement.selectedQuarter}`;
      if (!byYearQuarter.has(key)) byYearQuarter.set(key, []);
      byYearQuarter.get(key).push(course);
    }
    const lines = ['【ZEN履修登録Hub 4年計画】'];
    for (const year of [1, 2, 3, 4]) {
      const yearLines = [];
      for (const quarter of [1, 2, 3, 4]) {
        const items = byYearQuarter.get(`${year}-${quarter}`) || [];
        if (items.length) {
          yearLines.push(`  ${quarter}Q: ${items.map((c) => `${c.subject}(${c.credits}単位)`).join(' / ')}`);
        }
      }
      if (yearLines.length) {
        lines.push(`${year}年次`);
        lines.push(...yearLines);
      }
    }
    return lines.length > 1 ? lines.join('\n') : '';
  };

  const debounce = (fn, waitMs = 150) => {
    let timerId = null;
    return (...args) => {
      if (timerId !== null) clearTimeout(timerId);
      timerId = setTimeout(() => {
        timerId = null;
        fn(...args);
      }, waitMs);
    };
  };

  const trackEvent = (eventName, params = {}) => {
    try {
      if (typeof eventName !== 'string' || !eventName.trim()) return false;
      const gtag = typeof globalThis !== 'undefined' ? globalThis.gtag : undefined;
      if (typeof gtag !== 'function') return false;
      gtag('event', eventName.trim(), params && typeof params === 'object' ? params : {});
      return true;
    } catch (_error) {
      return false;
    }
  };

  return {
    CURRENT_STORAGE_SCHEMA_VERSION,
    normalizeIdArray,
    parseIdList,
    readEnrollmentState,
    saveEnrollmentState,
    escapeHTML,
    sanitizeExternalUrl,
    calculateCurriculumFit,
    buildExportPayload,
    parseImportPayload,
    encodeSharePlan,
    decodeSharePlan,
    formatPlanShareText,
    debounce,
    trackEvent,
  };
});
