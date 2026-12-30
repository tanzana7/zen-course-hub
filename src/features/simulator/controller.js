/** 4年計画の表示・配置・ダイアログ操作。判定自体はSimulatorRulesへ委譲する。
 * contextは共有状態と明示的なコールバックだけを受け取る。
 * コールバックは初期化完了後に呼び、コントローラー間でDOMや保存処理を複製しない。
 */
(function expose(root, factory) {
  const api = { create: factory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ZenHubSimulator = api;
})(typeof window !== 'undefined' ? window : globalThis, function create(context) {
  'use strict';
  const isCoarsePointer = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  let simulatorUndoTimer = null;
  const hideSimulatorUndoToast = () => {
    clearTimeout(simulatorUndoTimer);
    simulatorUndoTimer = null;
    if (typeof document === 'undefined') return;
    document.getElementById('simulator-undo-toast')?.remove();
  };

  const showSimulatorUndoToast = (message, onUndo) => {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    hideSimulatorUndoToast();
    const toast = document.createElement('div');
    toast.id = 'simulator-undo-toast';
    toast.className = 'undo-toast';
    toast.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = message;
    const undoButton = document.createElement('button');
    undoButton.type = 'button';
    undoButton.textContent = '元に戻す';
    undoButton.addEventListener('click', () => {
      hideSimulatorUndoToast();
      onUndo();
    });
    toast.append(text, undoButton);
    document.body.append(toast);
    undoButton.focus();
    simulatorUndoTimer = setTimeout(hideSimulatorUndoToast, 5000);
  };

  const saveSimulatorPlan = (nextPlan) => {
    if (context.state.simulatorStorageWritable === false) return false;
    try {
      const result = context.simulatorRules.savePlanChange(
        localStorage,
        context.SIMULATOR_STORAGE_KEY,
        nextPlan,
      );
      if (result.saved) return true;
      if (result.rollbackSucceeded === false) context.state.simulatorStorageWritable = false;
      console.error('シミュレーター計画を保存できませんでした:', result.error);
    } catch (error) {
      console.error('シミュレーター計画を保存できませんでした:', error);
    }
    return false;
  };

  const commitSimulatorPlan = (nextPlan) => {
    // Do not show a speculative placement or deletion: storage must accept the
    // complete next plan before the in-memory plan and rendered credits change.
    if (!saveSimulatorPlan(nextPlan)) {
      renderSimulator();
      showSimulatorFeedback(
        context.state.simulatorStorageWritable === false
          ? '保存データの形式またはバージョンを確認できないため、計画を変更できません。'
          : '計画を保存できませんでした。ストレージの設定や空き容量を確認してください。',
        true,
      );
      return false;
    }
    context.state.simulatorPlan = nextPlan;
    renderSimulator();
    return true;
  };

  const getQuarterInfo = context.simulatorRules?.getQuarterInfo;

  const getPlacementOption = (course, placement) => {
    return (
      context.simulatorRules
        .getPlacementOptions(course)
        .find((option) => option.start === Number(placement?.selectedQuarter)) || null
    );
  };

  const formatSimulatorPlacement = (course, placement) => {
    const option = getPlacementOption(course, placement);
    if (option) return `${placement.year}年${option.label}`;
    const quarter = Number(placement?.selectedQuarter);
    return `${placement?.year || ''}年${Number.isInteger(quarter) && quarter >= 1 && quarter <= 4 ? `Q${quarter}` : 'Q不明'}（要修正）`;
  };

  const getSimulatorPlacement = (courseId) =>
    context.state.simulatorPlan.placements.find((placement) => placement.courseId === courseId);

  const getSimulatorWarnings = (course, placement) => {
    const prerequisites = context.state.relationsMap.get(course.id)?.prerequisites || [];
    return prerequisites
      .map((relation) => {
        const prerequisite = context.state.coursesMap.get(relation.id);
        if (!prerequisite) return null;
        const prerequisitePlacement = getSimulatorPlacement(prerequisite.id);
        const strengthLabel = relation.strength === 'strongly_recommended' ? '強く推奨' : '推奨';
        const strengthClass = relation.strength === 'strongly_recommended' ? 'strong' : 'recommended';

        // 通常画面で履修済みにした科目は、シミュレーター上では既に完了した前提科目として扱う。
        if (context.state.completedClasses.has(prerequisite.id)) return null;

        if (!prerequisitePlacement) {
          return {
            message: `前提科目「${prerequisite.subject}」がシミュレーター上に未配置です`,
            strengthLabel,
            strengthClass,
          };
        }

        if (
          context.simulatorRules.isPrerequisiteSatisfied(
            prerequisite,
            prerequisitePlacement,
            course,
            placement,
          )
        )
          return null;
        return {
          message: `前提科目「${prerequisite.subject}」をシミュレーター上で先に配置してください`,
          strengthLabel,
          strengthClass,
        };
      })
      .filter(Boolean);
  };

  const getSimulatorPlanWarnings = () =>
    context.state.simulatorPlan.placements.flatMap((placement) => {
      const course = context.state.coursesMap.get(placement.courseId);
      if (!course) return [];
      return getSimulatorWarnings(course, placement).map((warning) => ({
        course,
        placement,
        type: 'prerequisite',
        ...warning,
      }));
    });

  const getSimulatorPlacementIssues = () =>
    context.state.simulatorPlan.placements.flatMap((placement) => {
      const course = context.state.coursesMap.get(placement.courseId);
      if (!course) return [];
      return context.simulatorRules
        .getPlacementIssues(course, placement)
        .map((issue) => ({ course, placement, ...issue }));
    });

  // 科目データの読み込みが終わるまでは、未読込を「データがない／読めない」と
  // 見せない。読み込み中の表示はホーム側（app-loading）と同じ扱い。
  const isCourseDataLoading = () => document.body.classList.contains('app-loading');

  const renderSimulatorPlanCheck = () => {
    const summary = document.getElementById('simulator-plan-check-summary');
    const details = document.getElementById('simulator-plan-check-details');
    if (!summary || !details) return;
    if (isCourseDataLoading()) {
      summary.textContent = '計画チェック（読み込み中…）';
      details.innerHTML =
        '<p class="simulator-plan-check-empty">科目データを読み込み中です。読み込みが終わると計画の確認結果が表示されます。</p>';
      return;
    }

    const prerequisiteWarnings = getSimulatorPlanWarnings();
    const placementIssues = getSimulatorPlacementIssues();
    const quarterIssues = placementIssues.filter((issue) => issue.type === 'quarter').length;
    const strongCount = prerequisiteWarnings.filter((warning) => warning.strengthClass === 'strong').length;
    const recommendedCount = prerequisiteWarnings.length - strongCount;
    // ⚠は要修正（開講Q不適合）があるときだけ。前提の参考情報だけでは警告にしない。
    // 数え方自体は従来どおり（前提の強/推奨もそのまま併記する）。
    summary.textContent = quarterIssues
      ? `⚠ 計画チェック：要修正 ${quarterIssues}・前提 ${strongCount}強/${recommendedCount}推奨`
      : strongCount || recommendedCount
        ? `✓ 計画チェック：要修正 0・前提 ${strongCount}強/${recommendedCount}推奨`
        : '✓ 計画チェック';
    // 総単位の不足と空き年次は既存データの数値だけを使った情報表示。捏造した
    // 年次上限などの警告は追加しない。
    const targetCredits = context.state.graduationDefinition?.requirements?.totalCredits?.targetCredits;
    const planCredits = context.state.simulatorPlan.placements
      .map((placement) => context.state.coursesMap.get(placement.courseId))
      .filter(Boolean)
      .reduce((sum, course) => sum + Number(course.credits || 0), 0);
    const creditInfo =
      Number.isFinite(targetCredits) && targetCredits > 0
        ? [
            {
              type: 'info',
              label: '単位の進捗',
              message: `シミュレーター配置分の合計 ${planCredits}単位 / 卒業要件 ${targetCredits}単位 · 配置分だけではあと ${Math.max(0, targetCredits - planCredits)}単位（未配置の履修済み・履修予定科目は含みません）`,
            },
          ]
        : [];
    const emptyYears = [1, 2, 3, 4].filter(
      (year) => !context.state.simulatorPlan.placements.some((placement) => placement.year === year),
    );
    const emptyYearInfo = emptyYears.length
      ? [
          {
            type: 'info',
            label: '未配置の年次',
            message: emptyYears.map((year) => `${year}年次`).join('・'),
          },
        ]
      : [];
    // マイ履修（履修予定・履修済み）に入っていてまだ配置していない科目。
    // 「4年計画完了時」の単位が配置済み科目のみの合計である理由を示す情報行。
    const placedCourseIds = new Set(
      context.state.simulatorPlan.placements.map((placement) => placement.courseId),
    );
    const unplacedCourses = [
      ...new Set([...context.state.registeredClasses, ...context.state.completedClasses]),
    ]
      .filter((courseId) => !placedCourseIds.has(courseId))
      .map((courseId) => context.state.coursesMap.get(courseId))
      .filter(Boolean);
    const unplacedCourseInfo = unplacedCourses.length
      ? [
          {
            type: 'info',
            label: '未配置の科目',
            message: `${unplacedCourses
              .map(
                (course) =>
                  `${course.subject}${context.state.completedClasses.has(course.id) ? '（履修済み・配置は任意）' : ''}`,
              )
              .join('、')}（${unplacedCourses.length}科目）`,
          },
        ]
      : [];
    // マイ履修（履修予定・履修済みのどちらにも）に含まれない配置済み科目。
    // マイ履修から削除しても配置は保持される仕様のため、その実態を見せる。
    const myCourses = new Set([...context.state.registeredClasses, ...context.state.completedClasses]);
    const orphanPlacements = [
      ...new Set(
        context.state.simulatorPlan.placements
          .map((placement) => placement.courseId)
          .filter((courseId) => !myCourses.has(courseId)),
      ),
    ]
      .map((courseId) => context.state.coursesMap.get(courseId))
      .filter(Boolean);
    const orphanPlacementInfo = orphanPlacements.length
      ? [
          {
            type: 'info',
            label: 'マイ履修にない配置済み科目',
            message: orphanPlacements.map((course) => course.subject).join('、'),
          },
        ]
      : [];
    const renderItem = (warning) => `
          <li class="simulator-check-${context.escapeHTML(warning.type)}"${warning.course ? ` data-sim-warning-course="${context.escapeHTML(warning.course.id)}"` : ''}>
            <strong>${context.escapeHTML(warning.course ? warning.course.subject : warning.label)}</strong>
            <span>${context.escapeHTML(warning.message)}${warning.course ? `（${context.escapeHTML(warning.strengthText)}）` : ''}</span>
          </li>
        `;
    // 説明文（要修正＝開講Q不適合のみ。前提・未配置は参考情報）に合わせて振り分ける。
    // 「判定対象」には要修正だけを置き、前提は参考情報側に並べる。見出しの
    // 件数の数え方（要修正 N・前提 N強/N推奨）は変えない。
    const issueItems = placementIssues.map((issue) => ({ ...issue, strengthText: '要修正' }));
    const prerequisiteInfo = prerequisiteWarnings.map((warning) => ({
      ...warning,
      strengthText: warning.strengthLabel,
    }));
    const referenceItems = [
      ...prerequisiteInfo,
      ...creditInfo,
      ...emptyYearInfo,
      ...unplacedCourseInfo,
      ...orphanPlacementInfo,
    ];
    details.innerHTML =
      issueItems.length || referenceItems.length
        ? `<p class="simulator-plan-check-group-label">判定対象</p>${
            issueItems.length
              ? `<ul>${issueItems.map(renderItem).join('')}</ul>`
              : '<p class="simulator-plan-check-empty">要修正はありません</p>'
          }${
            referenceItems.length
              ? `<p class="simulator-plan-check-reference-label">参考情報</p><ul>${referenceItems.map(renderItem).join('')}</ul>`
              : ''
          }`
        : '<p>計画上の注意はありません</p>';
  };

  const { renderSimulatorGraduationCourseDetail, renderSimulatorGraduationProjection } =
    window.ZenSimulatorGraduation.create({
      get escapeHTML() {
        return context.escapeHTML;
      },
      get state() {
        return context.state;
      },
      get getRequirementDetail() {
        return context.getRequirementDetail;
      },
      get simulatorAvailable() {
        return context.simulatorAvailable;
      },
      get simulatorRules() {
        return context.simulatorRules;
      },
      get analyzeGraduation() {
        return context.analyzeGraduation;
      },
      get renderGraduationAnalysis() {
        return context.renderGraduationAnalysis;
      },
    });

  let simulatorFeedbackTimer = null;

  const showSimulatorFeedback = (message, isError = false) => {
    const feedback = document.getElementById('simulator-feedback');
    if (!feedback) return;
    feedback.setAttribute('role', isError ? 'alert' : 'status');
    feedback.setAttribute('aria-live', isError ? 'assertive' : 'polite');
    feedback.classList.toggle('is-error', isError);
    feedback.textContent = message;
    feedback.hidden = false;
    window.clearTimeout(simulatorFeedbackTimer);
    simulatorFeedbackTimer = window.setTimeout(() => {
      feedback.hidden = true;
      feedback.textContent = '';
      feedback.classList.remove('is-error');
    }, 4500);
  };

  const renderSharedPlanBanner = () => {
    const banner = document.getElementById('simulator-shared-banner');
    const text = document.getElementById('simulator-shared-banner-text');
    if (!banner || !text) return;
    const shared = Array.isArray(context.state.sharedPlanPlacements)
      ? context.state.sharedPlanPlacements
      : [];
    if (!shared.length) {
      banner.hidden = true;
      text.textContent = '';
      return;
    }
    text.textContent = `共有URLの計画（${shared.length}科目）が指定されています。現在の計画を置き換えて読み込めます。`;
    banner.hidden = false;
  };

  const { setupSimulatorModal } = window.ZenSimulatorDialogs.create({
    get state() {
      return context.state;
    },
    get simulatorRules() {
      return context.simulatorRules;
    },
    get qualityUtils() {
      return context.qualityUtils;
    },
    get escapeHTML() {
      return context.escapeHTML;
    },
    get simulatorAvailable() {
      return context.simulatorAvailable;
    },
    get syncPrimaryViewNavigation() {
      return context.syncPrimaryViewNavigation;
    },
    get commitSimulatorPlan() {
      return commitSimulatorPlan;
    },
    get formatSimulatorPlacement() {
      return formatSimulatorPlacement;
    },
    get getSimulatorPlacement() {
      return getSimulatorPlacement;
    },
    get getSimulatorWarnings() {
      return getSimulatorWarnings;
    },
    get renderSimulatorGraduationCourseDetail() {
      return renderSimulatorGraduationCourseDetail;
    },
    get showSimulatorFeedback() {
      return showSimulatorFeedback;
    },
    get renderSimulatorCourseResults() {
      return renderSimulatorCourseResults;
    },
    get clearSimulatorDropHighlights() {
      return clearSimulatorDropHighlights;
    },
    get highlightSimulatorDropCells() {
      return highlightSimulatorDropCells;
    },
    get resolveSimulatorDropCell() {
      return resolveSimulatorDropCell;
    },
    get renderSimulator() {
      return renderSimulator;
    },
    get placeSimulatorCourse() {
      return placeSimulatorCourse;
    },
    get removeSimulatorCourse() {
      return removeSimulatorCourse;
    },
    get autoPlaceFromEnrollment() {
      return autoPlaceFromEnrollment;
    },
    get renderSharedPlanBanner() {
      return renderSharedPlanBanner;
    },
  });

  const renderSimulatorCourseResults = () => {
    const results = document.getElementById('sim-course-results');
    if (!results) return;

    const searchInput = document.getElementById('sim-course-search');
    const yearFilter = document.getElementById('sim-course-year-filter');
    const quarterFilter = document.getElementById('sim-course-quarter-filter');
    const categoryFilter = document.getElementById('sim-course-category-filter');
    const placementFilter = document.getElementById('sim-course-placement-filter');
    const query = String(searchInput?.value || '')
      .trim()
      .toLowerCase();
    const selectedYear = yearFilter?.value || 'すべて表示';
    const selectedQuarter = quarterFilter?.value || 'すべて表示';
    const selectedCategory = categoryFilter?.value || 'すべて表示';
    const selectedPlacement = placementFilter?.value || context.state.simulatorPlacementFilter;

    let matches = context.state.predefinedData.filter((course) => {
      // マイ履修は履修予定と履修済みの合算（ID重複排除）。予定⇄済みの状態遷移でも
      // 一覧から科目が消えないようにする。
      if (
        context.state.simulatorPaletteMode === 'scheduled' &&
        !context.state.registeredClasses.has(course.id) &&
        !context.state.completedClasses.has(course.id)
      )
        return false;
      const isPlaced = Boolean(getSimulatorPlacement(course.id));
      if (selectedPlacement === 'placed' && !isPlaced) return false;
      if (selectedPlacement === 'unplaced' && isPlaced) return false;
      const subject = String(course.subject || '').toLowerCase();
      const teacher = String(course.teacher || '').toLowerCase();
      const matchSearch = !query || subject.includes(query) || teacher.includes(query);
      const matchYear = selectedYear === 'すべて表示' || course.year === selectedYear;
      const quarterNumber = Number.parseInt(String(selectedQuarter).replace(/[^0-9]/g, ''), 10);
      const matchQuarter =
        selectedQuarter === 'すべて表示' || getQuarterInfo(course).quarters.includes(quarterNumber);
      const matchCategory = selectedCategory === 'すべて表示' || course.tag === selectedCategory;
      return matchSearch && matchYear && matchQuarter && matchCategory;
    });

    matches = context.sortCourses(matches, context.state.difficultySort, context.state.difficultyMap);

    // 科目データの到着前は空配列を「0件」と見せない（E項：読み込み中の誤表示）。
    if (isCourseDataLoading()) {
      results.innerHTML =
        '<p class="simulator-empty">科目データを読み込み中です。読み込みが終わると一覧が表示されます。</p>';
      return;
    }

    if (!matches.length) {
      const message =
        context.state.simulatorPaletteMode === 'scheduled'
          ? '履修予定・履修済みの科目はありません。'
          : '該当する科目がありません。';
      results.innerHTML = `<p class="simulator-empty">${message}</p>`;
      return;
    }

    results.innerHTML = matches
      .map((course) => {
        const placement = getSimulatorPlacement(course.id);
        const difficulty = context.state.difficultyMap.get(course.id);
        const placementText = placement
          ? `✓ ${formatSimulatorPlacement(course, placement)}に配置済み`
          : '未配置';
        const difficultyText = difficulty
          ? `難易度 ${difficulty.average.toFixed(1)} / 10.0${Number.isFinite(difficulty.votes) ? `（${difficulty.votes}票）` : ''}`
          : '難易度 ―（投票なし）';
        const placedClass = placement ? ' is-placed' : '';
        const isRegistered = context.state.registeredClasses.has(course.id);
        const isCompleted = context.state.completedClasses.has(course.id);
        // 履修状態バッジは両状態が混ざるマイ履修タブでのみ出す。履修済みを優先
        // 表示して同一科目の二重表示を防ぐ（一覧は科目ID単位で1件）。
        const statusBadge =
          context.state.simulatorPaletteMode === 'scheduled' && (isRegistered || isCompleted)
            ? `<span class="sim-status-badge${isCompleted ? ' is-completed' : ' is-scheduled'}">${isCompleted ? '履修済み' : '履修予定'}</span>`
            : '';
        const draggableAttr = !placement && !isCoarsePointer() ? 'true' : 'false';
        return `
        <article class="sim-course-picker-item${placedClass}" draggable="${draggableAttr}" data-sim-drag-course="${context.escapeHTML(course.id)}" title="${placement ? '「配置先を変更」ボタンから移動できます' : '「配置」ボタンまたはドラッグで配置できます'}">
          <span class="sim-drag-handle" aria-hidden="true" title="${placement ? '配置済みの科目はグリッド上でドラッグして移動できます' : 'ドラッグで配置先へ移動できます'}">⠿</span>
          <div class="sim-course-picker-info">
            <button type="button" class="sim-course-detail-trigger" data-sim-detail-course="${context.escapeHTML(course.id)}">${context.escapeHTML(course.subject)}</button>
            ${statusBadge}
            <span>${context.escapeHTML(course.quarter || 'Q未定')} ｜ ${context.escapeHTML(String(course.credits || 0))}単位</span>
            <small>${context.escapeHTML(difficultyText)} ｜ ${context.escapeHTML(placementText)}</small>
          </div>
          <div class="sim-course-placement-controls">
            <button type="button" class="sim-course-placement-open" data-sim-placement-course="${context.escapeHTML(course.id)}" aria-label="${context.escapeHTML(course.subject)}を${placement ? '別の場所へ移動' : '配置'}">${placement ? '配置先を変更' : '配置'}</button>
          </div>
        </article>
      `;
      })
      .join('');
  };

  const clearSimulatorDropHighlights = () => {
    document.querySelectorAll('#simulator-year-grid [data-sim-drop-quarter]').forEach((cell) => {
      cell.classList.remove('is-drop-allowed', 'is-drop-forbidden', 'is-drop-active');
    });
  };

  const highlightSimulatorDropCells = (courseId) => {
    const course = context.state.coursesMap.get(courseId);
    document.querySelectorAll('#simulator-year-grid [data-sim-drop-quarter]').forEach((cell) => {
      const quarter = Number(cell.dataset.simDropQuarter);
      const allowed = context.simulatorRules.canPlaceCourseAt(course, 1, quarter);
      cell.classList.toggle('is-drop-allowed', allowed);
      cell.classList.toggle('is-drop-forbidden', !allowed);
    });
  };

  // The visible drop target is the whole quarter cell.  Cards sit above that
  // background layer, so a drop on a title, warning, or action area must resolve
  // back to the card's assigned quarter instead of becoming a card-to-card action.
  const resolveSimulatorDropCell = (target) => {
    const yearGrid = document.getElementById('simulator-year-grid');
    if (!yearGrid || !target || typeof target.closest !== 'function') return null;
    const directCell = target.closest('[data-sim-drop-quarter]');
    if (directCell && yearGrid.contains(directCell)) return directCell;
    const card = target.closest('[data-sim-drag-course]');
    if (!card || !yearGrid.contains(card)) return null;
    const year = Number(card.dataset.simCardYear);
    const quarter = Number(card.dataset.simCardQuarter);
    if (!Number.isInteger(year) || !Number.isInteger(quarter)) return null;
    return yearGrid.querySelector(`[data-sim-drop-year="${year}"][data-sim-drop-quarter="${quarter}"]`);
  };

  const renderSimulator = () => {
    const summary = document.getElementById('simulator-summary');
    const totalSummary = document.getElementById('simulator-total-summary');
    const yearGrid = document.getElementById('simulator-year-grid');
    const unknownHost = document.getElementById('simulator-unknown-courses');
    if (!summary || !totalSummary || !yearGrid) return;
    if (isCourseDataLoading()) {
      // 未読込の配置データを「確認が必要な科目」と誤表示しない。
      totalSummary.innerHTML = '<span>総予定単位</span><strong>読み込み中…</strong>';
      summary.innerHTML = '<div><strong>4年間の計画</strong><span>科目データを読み込み中です</span></div>';
      unknownHost.hidden = true;
      unknownHost.replaceChildren();
      yearGrid.replaceChildren();
      renderSimulatorCourseResults();
      return;
    }

    const years = [1, 2, 3, 4];
    const getCourse = (id) => context.state.coursesMap.get(id);
    const yearPlacements = new Map(years.map((year) => [year, []]));
    context.state.simulatorPlan.placements.forEach((placement) => {
      if (yearPlacements.has(placement.year) && getCourse(placement.courseId))
        yearPlacements.get(placement.year).push(placement);
    });

    // span科目が占有するQ区間を先に割り当て、各年に必要な行数だけを確保する。
    // これにより空の年はコンパクトなまま、科目が増えた年だけ4Qセル全体が伸びる。
    const buildYearLaneData = (placements) => {
      const lanes = [];
      const assignments = new Map();
      placements.forEach((placement) => {
        const course = getCourse(placement.courseId);
        const option = getPlacementOption(course, placement);
        // Legacy invalid-Q entries remain visible in their saved cell as a single repairable card.
        const savedQuarter = Number(placement.selectedQuarter);
        const start =
          option?.start ||
          (Number.isInteger(savedQuarter) && savedQuarter >= 1 && savedQuarter <= 4 ? savedQuarter : 1);
        const end = option?.end || start;
        const span = end - start + 1;
        let lane = 0;
        while (lanes[lane]?.some((interval) => start <= interval.end && start + span - 1 >= interval.start))
          lane += 1;
        if (!lanes[lane]) lanes[lane] = [];
        lanes[lane].push({ start, end: start + span - 1 });
        assignments.set(placement.courseId, { lane, start, span, invalidQuarter: !option });
      });
      return { laneCount: lanes.length, assignments };
    };
    const laneDataByYear = new Map(years.map((year) => [year, buildYearLaneData(yearPlacements.get(year))]));
    const quarterCreditsByYear = new Map(
      years.map((year) => [
        year,
        new Map([
          [1, 0],
          [2, 0],
          [3, 0],
          [4, 0],
        ]),
      ]),
    );
    context.state.simulatorPlan.placements.forEach((placement) => {
      const course = getCourse(placement.courseId);
      const quarterCredits = quarterCreditsByYear.get(placement.year);
      const savedQuarter = Number(placement.selectedQuarter);
      if (
        !course ||
        !quarterCredits ||
        !Number.isInteger(savedQuarter) ||
        savedQuarter < 1 ||
        savedQuarter > 4
      )
        return;
      // Span科目の単位は開始Qに一度だけ集計し、Q合計の二重計上を避ける。
      quarterCredits.set(savedQuarter, quarterCredits.get(savedQuarter) + Number(course.credits || 0));
    });

    const totalCredits = context.state.simulatorPlan.placements
      .map((placement) => getCourse(placement.courseId))
      .filter(Boolean)
      .reduce((sum, course) => sum + Number(course.credits || 0), 0);
    totalSummary.innerHTML = `<span>総予定単位</span><strong>${totalCredits}単位</strong>`;
    // マイ履修（履修予定＋履修済み）の合計と計画の合計に差があるときだけ、その
    // 差の内訳を出す。集計方法は既存の単位合計そのまま（表示のみの追加）。
    const diffElement = document.getElementById('simulator-total-diff');
    if (diffElement) {
      const myCourseIds = new Set([...context.state.registeredClasses, ...context.state.completedClasses]);
      const myCredits = [...myCourseIds]
        .map(getCourse)
        .filter(Boolean)
        .reduce((sum, course) => sum + Number(course.credits || 0), 0);
      if (myCredits === totalCredits) {
        diffElement.hidden = true;
        diffElement.textContent = '';
      } else {
        const placedIds = new Set(
          context.state.simulatorPlan.placements.map((placement) => placement.courseId),
        );
        const orphanCourses = [...new Set([...placedIds].filter((id) => !myCourseIds.has(id)))]
          .map(getCourse)
          .filter(Boolean);
        const unplacedCourses = [...myCourseIds]
          .filter((id) => !placedIds.has(id))
          .map(getCourse)
          .filter(Boolean);
        const parts = [];
        if (orphanCourses.length)
          parts.push(
            `マイ履修にない配置済み科目 ${orphanCourses.length}科目・${orphanCourses.reduce((sum, course) => sum + Number(course.credits || 0), 0)}単位分`,
          );
        if (unplacedCourses.length)
          parts.push(
            `マイ履修の未配置科目 ${unplacedCourses.length}科目・${unplacedCourses.reduce((sum, course) => sum + Number(course.credits || 0), 0)}単位分`,
          );
        diffElement.textContent = parts.length
          ? `マイ履修の合計 ${myCredits}単位との差は、${parts.join('と')}です。`
          : `マイ履修の合計は ${myCredits}単位です。`;
        diffElement.hidden = false;
      }
    }
    summary.innerHTML = `
      <div><strong>4年間の総予定単位</strong><span>${totalCredits}単位</span></div>
      ${years.map((year) => `<div><strong>${year}年</strong><span>${yearPlacements.get(year).reduce((sum, placement) => sum + Number(getCourse(placement.courseId)?.credits || 0), 0)}単位</span></div>`).join('')}
    `;

    yearGrid.innerHTML = years
      .map((year) => {
        const laneCount = laneDataByYear.get(year).laneCount;
        // Keep a short but usable card area for empty years, then grow only when
        // lane allocation requires it.  The same template is used by the quarter
        // cells and the card layer so every Q in a year remains equal height.
        const rowTemplate = laneCount
          ? `24px repeat(${laneCount}, minmax(34px, auto))`
          : '24px minmax(34px, auto)';
        return `
      <div class="simulator-year-row" data-sim-year="${year}">
        <div class="simulator-year-label"><strong>${year}年</strong><span>${yearPlacements.get(year).reduce((sum, placement) => sum + Number(getCourse(placement.courseId)?.credits || 0), 0)}単位</span></div>
        <div class="simulator-quarter-grid" style="grid-template-rows: ${rowTemplate};">
          ${[1, 2, 3, 4].map((quarter) => `<div class="simulator-quarter-cell" style="grid-column: ${quarter}; grid-row: 1 / -1;" data-sim-drop-year="${year}" data-sim-drop-quarter="${quarter}"><span class="simulator-quarter-header"><strong>${quarter}Q</strong><small>${quarterCreditsByYear.get(year).get(quarter)}単位</small></span></div>`).join('')}
          <div class="simulator-quarter-card-layer" style="grid-column: 1 / -1; grid-row: 1 / -1; grid-template-rows: ${rowTemplate};" aria-label="${year}年の配置済み科目"></div>
        </div>
      </div>
    `;
      })
      .join('');

    yearPlacements.forEach((placements, year) => {
      const row = yearGrid.querySelector(`[data-sim-year="${year}"]`);
      const cardLayer = row?.querySelector('.simulator-quarter-card-layer');
      if (!cardLayer) return;
      const laneData = laneDataByYear.get(year);

      placements.forEach((placement) => {
        const course = getCourse(placement.courseId);
        const assignment = laneData.assignments.get(placement.courseId);
        if (!assignment) return;

        const warnings = getSimulatorWarnings(course, placement);
        const placementIssues = context.simulatorRules.getPlacementIssues(course, placement);
        const warningTooltip = [
          ...placementIssues.map((issue) => issue.message),
          ...warnings.map((warning) => `${warning.message}（${warning.strengthLabel}）`),
        ].join(' / ');
        const quarterIssue = placementIssues.find((issue) => issue.type === 'quarter');
        const card = document.createElement('article');
        const hasWarning = warnings.length > 0 || placementIssues.length > 0;
        card.className = `sim-course-card${quarterIssue ? ' is-quarter-invalid' : ''}${quarterIssue ? ' has-inline-issue' : ''}${hasWarning ? ' has-warning' : ''}`;
        card.draggable = !isCoarsePointer();
        card.dataset.simDragCourse = course.id;
        card.dataset.simCardYear = String(year);
        card.dataset.simCardQuarter = String(assignment.start);
        card.style.gridColumn = `${assignment.start} / span ${assignment.span}`;
        card.style.gridRow = String(assignment.lane + 2);
        card.title = warningTooltip
          ? `${course.subject}（${course.credits}単位） / ${warningTooltip}`
          : `${course.subject}（${course.credits}単位）`;
        card.innerHTML = `
          <button type="button" class="sim-course-card-title" data-sim-detail-course="${context.escapeHTML(course.id)}" title="${context.escapeHTML(course.subject)}">${context.escapeHTML(course.subject)}</button>
          <span class="sim-course-credits">${context.escapeHTML(String(course.credits || 0))}単位</span>
          ${quarterIssue ? `<span class="sim-course-quarter-warning" title="${context.escapeHTML(quarterIssue.message)}">要修正 · ${context.escapeHTML(quarterIssue.message)}</span>` : ''}
          <div class="sim-course-card-actions">
            ${
              quarterIssue
                ? `<button type="button" class="sim-warning-badge is-strong" data-sim-warning-course="${context.escapeHTML(course.id)}" aria-label="配置の要修正を確認" title="要修正：${context.escapeHTML(placementIssues.map((issue) => issue.message).join(' / '))}">⚠</button>`
                : warnings.length
                  ? `<button type="button" class="sim-warning-badge is-recommendation" data-sim-warning-course="${context.escapeHTML(course.id)}" aria-label="前提科目の参考情報を確認" title="参考情報（要修正ではありません）：${context.escapeHTML(warningTooltip)}">ℹ</button>`
                  : ''
            }
            <button type="button" class="sim-course-detail-view" data-sim-detail-course="${context.escapeHTML(course.id)}" aria-label="${context.escapeHTML(course.subject)}の詳細を見る" title="科目詳細を見る">👁</button>
            <button type="button" class="sim-course-remove" data-sim-remove-course="${context.escapeHTML(course.id)}" aria-label="${context.escapeHTML(course.subject)}を削除">×</button>
          </div>
        `;
        cardLayer.appendChild(card);
      });
    });

    // A missing catalog entry may return in a later data release. Keep it out of
    // Q/credit calculations, but make the saved ID visible and removable by choice.
    if (unknownHost) {
      const unknownPlacements = context.state.simulatorPlan.placements.filter(
        (placement) => !getCourse(placement.courseId),
      );
      unknownHost.hidden = unknownPlacements.length === 0;
      unknownHost.replaceChildren();
      if (unknownPlacements.length) {
        const heading = document.createElement('h3');
        heading.textContent = '確認が必要な科目';
        unknownHost.appendChild(heading);
        unknownPlacements.forEach((placement) => {
          const row = document.createElement('div');
          row.className = 'simulator-unknown-course';
          const info = document.createElement('span');
          const quarter = Number(placement.selectedQuarter);
          const savedQuarter =
            Number.isInteger(quarter) && quarter >= 1 && quarter <= 4 ? `${quarter}Q` : 'Q不明';
          info.textContent = `科目ID: ${placement.courseId} · 保存位置: ${placement.year}年${savedQuarter} · 現在の科目データでは確認できません · 単位不明`;
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = '削除';
          remove.dataset.simRemoveCourse = placement.courseId;
          remove.setAttribute('aria-label', `確認できない科目 ${placement.courseId} を計画から削除`);
          row.append(info, remove);
          unknownHost.appendChild(row);
        });
      }
    }

    const categoryFilter = document.getElementById('sim-course-category-filter');
    if (categoryFilter) {
      // course.tag は分野（情報・数理…）と必修区分を表す値（必修・卒業プロジェクト）が
      // 同じ列に並ぶ。フィルターの挙動は変えずに、別の軸であることを optgroup で示す。
      const categories = [
        ...new Set(context.state.predefinedData.map((course) => course.tag).filter(Boolean)),
      ].sort((a, b) => a.localeCompare(b, 'ja'));
      const groupTags = ['必修', '卒業プロジェクト'];
      const fieldTags = categories.filter((category) => !groupTags.includes(category));
      const currentCategory = categoryFilter.value;
      categoryFilter.innerHTML =
        '<option value="すべて表示">分野</option>' +
        (categories.some((category) => groupTags.includes(category))
          ? `<optgroup label="必修区分など">${categories
              .filter((category) => groupTags.includes(category))
              .map(
                (category) =>
                  `<option value="${context.escapeHTML(category)}">${context.escapeHTML(category)}</option>`,
              )
              .join('')}</optgroup>`
          : '') +
        (fieldTags.length
          ? `<optgroup label="分野">${fieldTags
              .map(
                (category) =>
                  `<option value="${context.escapeHTML(category)}">${context.escapeHTML(category)}</option>`,
              )
              .join('')}</optgroup>`
          : '');
      categoryFilter.value = categories.includes(currentCategory) ? currentCategory : 'すべて表示';
    }

    if (!context.state.simulatorPaletteDefaulted) {
      // 既定タブもマイ履修（予定と済みの合算）を見て決める。
      context.state.simulatorPaletteMode = [
        ...context.state.registeredClasses,
        ...context.state.completedClasses,
      ].some((courseId) => context.state.coursesMap.has(courseId))
        ? 'scheduled'
        : 'all';
      context.state.simulatorPaletteDefaulted = true;
    }
    document.querySelectorAll('[data-sim-palette-mode]').forEach((tab) => {
      const active =
        (tab.dataset.simPaletteMode === 'scheduled' ? 'scheduled' : 'all') ===
        context.state.simulatorPaletteMode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });

    renderSimulatorCourseResults();
    renderSimulatorPlanCheck();
    renderSimulatorGraduationProjection();
    renderSharedPlanBanner();
  };

  const autoPlaceFromEnrollment = ({ overwrite = false } = {}) => {
    const myCourseIds = [
      ...new Set([...context.state.registeredClasses, ...context.state.completedClasses]),
    ].filter((id) => context.state.coursesMap.has(id));
    if (!myCourseIds.length) {
      showSimulatorFeedback('マイ履修に登録されている科目がありません。');
      return false;
    }
    const result = context.simulatorRules.autoPlaceCourses(
      context.state.simulatorPlan.placements,
      context.state.coursesMap,
      myCourseIds,
      { overwrite },
    );
    const saved = commitSimulatorPlan({
      ...context.state.simulatorPlan,
      placements: result.placements,
    });
    if (!saved) return false;
    const totalPlaced = result.placedCount + result.overwrittenCount;
    context.qualityUtils?.trackEvent?.('simulator_auto_place', {
      mode: overwrite ? 'overwrite' : 'add',
      placed_count: totalPlaced,
      skipped_count: result.skippedCount,
    });
    showSimulatorFeedback(
      totalPlaced > 0
        ? `マイ履修から${totalPlaced}科目を仮配置しました${result.skippedCount ? `（${result.skippedCount}科目はスキップ）` : ''}。`
        : '新たに仮配置できる科目はありませんでした。',
    );
    return true;
  };

  const placeSimulatorCourse = (courseId, year, selectedQuarter) => {
    const course = context.state.coursesMap.get(courseId);
    const result = context.simulatorRules.applyPlacement(
      context.state.simulatorPlan.placements,
      course,
      year,
      selectedQuarter,
    );
    if (!result.allowed) {
      if (result.reason === 'not-offered' && course) {
        showSimulatorFeedback(
          `この科目はQ${selectedQuarter}には開講されていません。計画は変更していません。`,
        );
      }
      return false;
    }
    return commitSimulatorPlan({ ...context.state.simulatorPlan, placements: result.placements });
  };

  const removeSimulatorCourse = (courseId) => {
    const previousPlan = {
      ...context.state.simulatorPlan,
      placements: [...context.state.simulatorPlan.placements],
    };
    const placements = previousPlan.placements.filter((placement) => placement.courseId !== courseId);
    if (placements.length < previousPlan.placements.length) {
      const course = context.state.coursesMap?.get(courseId);
      const originalPlan = context.state.simulatorPlan;
      const notifyUndo = () => {
        if (context.state.simulatorPlan !== originalPlan) {
          showSimulatorUndoToast(`${course?.subject || '科目'}を計画から削除しました`, () =>
            commitSimulatorPlan(previousPlan),
          );
        }
      };
      if (typeof queueMicrotask === 'function') queueMicrotask(notifyUndo);
      else Promise.resolve().then(notifyUndo);
    }
    return commitSimulatorPlan({ ...context.state.simulatorPlan, placements });
  };

  return {
    saveSimulatorPlan,
    renderSimulatorGraduationProjection,
    renderSimulatorCourseResults,
    renderSimulator,
    setupSimulatorModal,
  };
});
