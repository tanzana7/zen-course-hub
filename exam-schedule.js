/* Pure schedule queries are shared by both detail renderers and the enrollment list. */
(function expose(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ZenExamSchedule = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const MESSAGES = Object.freeze({
    title: '試験日程（2027年2月・4Q）',
    notice: '1科目につき複数の日程が表示されます。日程は変更される可能性があります。',
    error: '試験日程を読み込めません。再読み込みしてください。',
    empty: '該当する試験日程はありません。',
    collision: ' ⚠ 重なっている科目があります',
  });

  function getScheduleTitle(data) {
    if (typeof data?.periodTitle === 'string' && data.periodTitle.trim()) {
      return data.periodTitle.trim();
    }
    const ymMatch = typeof data?.yearMonth === 'string' ? /^(\d{4})-(\d{2})$/.exec(data.yearMonth) : null;
    if (ymMatch) {
      const year = Number(ymMatch[1]);
      const month = Number(ymMatch[2]);
      const quarter =
        typeof data?.quarterLabel === 'string' && data.quarterLabel.trim()
          ? `・${data.quarterLabel.trim()}`
          : data.yearMonth === '2027-02'
            ? '・4Q'
            : '';
      return `試験日程（${year}年${month}月${quarter}）`;
    }
    return MESSAGES.title;
  }

  function createCatalog(data) {
    if (!Array.isArray(data?.matched)) throw new TypeError('Invalid exam catalog');
    const yearMonth =
      typeof data?.yearMonth === 'string' && /^\d{4}-\d{2}$/.test(data.yearMonth) ? data.yearMonth : null;
    const datePattern = yearMonth ? new RegExp(`^${yearMonth}-\\d{2}$`) : /^\d{4}-\d{2}-\d{2}$/;
    const catalog = new Map();
    for (const record of data.matched) {
      if (
        !record ||
        typeof record.courseId !== 'string' ||
        !record.courseId ||
        typeof record.courseName !== 'string' ||
        catalog.has(record.courseId) ||
        !Array.isArray(record.examSlots) ||
        record.examSlots.some(
          (slot) =>
            !slot ||
            !datePattern.test(slot.date) ||
            !Number.isInteger(slot.period) ||
            slot.period < 1 ||
            slot.period > 7,
        )
      ) {
        throw new TypeError('Invalid exam record');
      }
      catalog.set(record.courseId, record);
    }
    return catalog;
  }

  function getEnrollmentRows(catalog, enrolledIds, query = '', completedIds = []) {
    const completed = new Set(completedIds);
    const rows = [];
    // 重なりの判定対象は履修予定同士のみ。履修済みの日程は参考表示のため、
    // 予定との重なり・履修済み同士の重なりは警告に含めない。
    const plannedGroups = new Map();
    // Count distinct courses before search so filtering cannot hide a real conflict.
    // Source columns are candidates; no official role or duration is inferred.
    for (const id of new Set(enrolledIds)) {
      const course = catalog.get(id);
      if (!course) continue;
      const isCompleted = completed.has(id);
      for (const slot of course.examSlots) {
        const key = `${slot.date}:${slot.period}`;
        if (!isCompleted) {
          if (!plannedGroups.has(key)) plannedGroups.set(key, new Set());
          plannedGroups.get(key).add(id);
        }
        rows.push({ ...slot, courseId: id, courseName: course.courseName, key, completed: isCompleted });
      }
    }
    return rows
      .filter((row) => row.courseName.includes(query.trim()))
      .map(({ key, ...row }) => ({
        ...row,
        collision: !row.completed && plannedGroups.get(key).size > 1,
      }))
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.period - b.period ||
          a.courseName.localeCompare(b.courseName, 'ja'),
      );
  }

  function reportUrl(course, category) {
    return `feedback.html?${new URLSearchParams({ courseId: course.id, courseName: course.subject, category })}`;
  }

  return { MESSAGES, getScheduleTitle, createCatalog, getEnrollmentRows, reportUrl };
});
