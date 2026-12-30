/** 履修状態の遷移と一覧表示。保存成功後にのみ再描画を依頼する。
 * contextは共有状態と明示的なコールバックだけを受け取る。
 * コールバックは初期化完了後に呼び、コントローラー間でDOMや保存処理を複製しない。
 */
(function expose(root, factory) {
  const api = { create: factory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ZenHubEnrollment = api;
})(typeof window !== 'undefined' ? window : globalThis, function create(context) {
  'use strict';
  if (typeof context.enrollmentRules?.transition !== 'function') {
    throw new TypeError('履修状態の判定モジュールを確認できません');
  }
  const updateStorageWarning = () => {
    if (!context.storageWarning) return;
    const unknownIds = new Set(
      [...context.state.registeredClasses, ...context.state.completedClasses].filter(
        (id) => context.state.coursesMap.size > 0 && !context.state.coursesMap.has(id),
      ),
    );
    const hasStorageIssue = context.state.storageIssues.length > 0 || !context.state.storageWritable;
    if (hasStorageIssue || unknownIds.size > 0) {
      const messages = [];
      if (hasStorageIssue)
        messages.push('保存データを安全に更新できないため、履修状態の変更を一時停止しています。');
      if (unknownIds.size > 0)
        messages.push(`${unknownIds.size}件の保存済み科目は現在の授業データにないため保持しています。`);
      context.storageWarning.textContent = messages.join(' ');
      context.storageWarning.hidden = false;
      return;
    }
    context.storageWarning.textContent = '';
    context.storageWarning.hidden = true;
  };

  const showStorageWarning = (message) => {
    if (!context.storageWarning) return;
    context.storageWarning.textContent = message;
    context.storageWarning.hidden = false;
  };

  /** 削除の取り消し。localStorageを含めて削除前の状態へ完全に戻す。 */
  const restoreEnrollmentState = (registeredIds, completedIds) => {
    const nextRegistered = new Set(registeredIds);
    const nextCompleted = new Set(completedIds);
    const result = saveState(nextRegistered, nextCompleted);
    if (!result.saved) {
      showStorageWarning('変更を元に戻せませんでした。再読み込みして確認してください。');
      return;
    }
    context.state.registeredClasses = nextRegistered;
    context.state.completedClasses = nextCompleted;
    context.renderAll();
  };

  let undoToastTimer = null;
  const hideUndoToast = () => {
    clearTimeout(undoToastTimer);
    undoToastTimer = null;
    if (typeof document === 'undefined') return;
    document.getElementById('app-undo-toast')?.remove();
  };

  const showUndoToast = (message, onUndo) => {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    hideUndoToast();
    const toast = document.createElement('div');
    toast.id = 'app-undo-toast';
    toast.className = 'undo-toast';
    toast.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = message;
    const undoButton = document.createElement('button');
    undoButton.type = 'button';
    undoButton.textContent = '元に戻す';
    undoButton.addEventListener('click', () => {
      hideUndoToast();
      onUndo();
    });
    toast.append(text, undoButton);
    document.body.append(toast);
    undoButton.focus();
    undoToastTimer = setTimeout(hideUndoToast, 5000);
  };

  /**
   * 状態変更のコミット（追加・削除・移動をここで一括管理）
   * @param {string} id - 科目ID
   * @param {'REGISTER'|'COMPLETE'|'DELETE'} action - アクション
   */
  const commitStateChange = (id, action) => {
    // 削除の取り消し用に、書き込み前の両リストのID配列を残す。
    const previousRegistered = [...context.state.registeredClasses];
    const previousCompleted = [...context.state.completedClasses];
    const next = context.enrollmentRules.transition(context.state, id, action);
    if (!next) return false;
    const { registeredClasses: nextRegistered, completedClasses: nextCompleted } = next;
    const result = saveState(nextRegistered, nextCompleted);
    if (!result.saved) {
      showStorageWarning(
        result.rollbackSucceeded === false
          ? '履修データの保存状態を確認できません。再読み込みして確認してください。'
          : '履修データを保存できませんでした。変更は確定していません。',
      );
      return false;
    }
    context.state.registeredClasses = nextRegistered;
    context.state.completedClasses = nextCompleted;
    context.renderAll();
    if (action === 'DELETE') {
      const course = context.state.coursesMap?.get(id);
      showUndoToast(`${course?.subject || '科目'}を削除しました`, () =>
        restoreEnrollmentState(previousRegistered, previousCompleted),
      );
    }
    return true;
  };

  /**
   * データの整合性チェックとクリーンアップ。
   * 未知IDは、後から科目データが追加された場合に復元できるよう保存したままにする。
   */
  const cleanupState = () => {
    // 排他制御の再確認
    context.state.registeredClasses.forEach((id) => context.state.completedClasses.delete(id));
    updateStorageWarning();
  };

  let onboardingDismissed = false;

  const getFirstYearRequiredCourses = () => {
    const courses = Array.isArray(context.state.predefinedData) ? context.state.predefinedData : [];
    const introIds = new Set(context.state.graduationDefinition?.requirements?.introduction?.courseIds || []);
    const firstYearRequired = courses.filter(
      (course) => course && course.year === '1年次' && course.category === '必修',
    );
    if (!introIds.size) return firstYearRequired;
    return firstYearRequired.sort((a, b) => Number(introIds.has(b.id)) - Number(introIds.has(a.id)));
  };

  const commitBulkRegister = (courseIds) => {
    if (!Array.isArray(courseIds) || !courseIds.length) return false;
    const nextRegistered = new Set(context.state.registeredClasses);
    const nextCompleted = new Set(context.state.completedClasses);
    let changed = false;
    for (const id of courseIds) {
      if (typeof id !== 'string' || !id.trim()) continue;
      if (nextCompleted.has(id)) nextCompleted.delete(id);
      if (!nextRegistered.has(id)) {
        nextRegistered.add(id);
        changed = true;
      }
    }
    if (!changed) return true;
    const result = saveState(nextRegistered, nextCompleted);
    if (!result.saved) {
      showStorageWarning(
        result.rollbackSucceeded === false
          ? '履修データの保存状態を確認できません。再読み込みして確認してください。'
          : '履修データを保存できませんでした。変更は確定していません。',
      );
      return false;
    }
    context.state.registeredClasses = nextRegistered;
    context.state.completedClasses = nextCompleted;
    context.renderAll();
    return true;
  };

  const renderOnboardingQuickstart = () => {
    if (typeof document === 'undefined') return;
    const section = document.getElementById('onboarding-quickstart');
    if (!section) return;
    const hasAnyEnrollment =
      context.state.registeredClasses.size > 0 || context.state.completedClasses.size > 0;
    if (!context.state.coursesReady || hasAnyEnrollment || onboardingDismissed) {
      section.hidden = true;
      return;
    }
    const targetCourses = getFirstYearRequiredCourses();
    if (!targetCourses.length) {
      section.hidden = true;
      return;
    }
    const totalCredits = context.sumCredits(targetCourses);
    const desc = document.getElementById('onboarding-quickstart-desc');
    const addBtn = document.getElementById('onboarding-add-required-btn');
    if (desc) {
      desc.textContent = `まずは1年次の必修科目（${targetCourses.length}科目・計${totalCredits}単位）をまとめて「履修予定」に登録して始められます。後から個別に変更・削除できます。`;
    }
    if (addBtn) {
      addBtn.textContent = `1年次必修（${targetCourses.length}科目・${totalCredits}単位）をまとめて追加`;
    }
    section.hidden = false;
  };

  const setupOnboardingQuickstart = () => {
    if (typeof document === 'undefined') return;
    const addBtn = document.getElementById('onboarding-add-required-btn');
    const dismissBtn = document.getElementById('onboarding-dismiss-btn');
    addBtn?.addEventListener('click', () => {
      const targetIds = getFirstYearRequiredCourses().map((course) => course.id);
      if (commitBulkRegister(targetIds)) {
        context.qualityUtils?.trackEvent?.('onboarding_bulk_register', {
          course_count: targetIds.length,
        });
        onboardingDismissed = true;
        renderOnboardingQuickstart();
      }
    });
    dismissBtn?.addEventListener('click', () => {
      onboardingDismissed = true;
      renderOnboardingQuickstart();
    });
  };

  const setupDataTransfer = () => {
    if (typeof document === 'undefined') return;
    const exportBtn = document.getElementById('export-data-btn');
    const importBtn = document.getElementById('import-data-btn');
    const fileInput = document.getElementById('import-data-file');
    const statusEl = document.getElementById('data-transfer-status');

    const setStatus = (message, isError = false) => {
      if (!statusEl) return;
      statusEl.textContent = message;
      statusEl.classList.toggle('is-error', isError);
      statusEl.hidden = !message;
    };

    exportBtn?.addEventListener('click', () => {
      if (typeof context.qualityUtils.buildExportPayload !== 'function') return;
      const payload = context.qualityUtils.buildExportPayload({
        registeredIds: context.state.registeredClasses,
        completedIds: context.state.completedClasses,
        simulatorPlan: context.state.simulatorPlan,
      });
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `zen-course-hub-backup-${dateStr}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      context.qualityUtils?.trackEvent?.('data_export_json', {
        registered_count: context.state.registeredClasses.size,
        completed_count: context.state.completedClasses.size,
        placement_count: context.state.simulatorPlan?.placements?.length || 0,
      });
      setStatus('バックアップJSONを書き出しました。');
    });

    importBtn?.addEventListener('click', () => {
      fileInput?.click();
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const rawText = await file.text();
        const parsed = context.qualityUtils.parseImportPayload?.(rawText);
        if (!parsed?.valid) {
          setStatus(parsed?.error || 'インポートファイルの形式が不正です。', true);
          return;
        }
        const { registeredIds, completedIds, simulatorPlan } = parsed.data;
        const nextRegistered = new Set(registeredIds);
        const nextCompleted = new Set(completedIds);

        const enrollmentSaved = saveState(nextRegistered, nextCompleted);
        if (!enrollmentSaved.saved) {
          setStatus('履修データを保存できないため、インポートを中止しました。', true);
          return;
        }

        if (simulatorPlan && typeof context.saveImportedSimulatorPlan === 'function') {
          const planSaved = context.saveImportedSimulatorPlan(simulatorPlan);
          if (!planSaved) {
            saveState(context.state.registeredClasses, context.state.completedClasses);
            setStatus('4年計画を保存できないため、インポートを中止しました。', true);
            return;
          }
          context.state.simulatorPlan = simulatorPlan;
        }

        context.state.registeredClasses = nextRegistered;
        context.state.completedClasses = nextCompleted;
        context.renderAll();
        context.qualityUtils?.trackEvent?.('data_import_json', {
          registered_count: registeredIds.length,
          completed_count: completedIds.length,
          has_simulator_plan: Boolean(simulatorPlan),
        });
        setStatus(
          `インポートしました（履修予定 ${registeredIds.length}件・履修済み ${completedIds.length}件）。`,
        );
      } catch (_error) {
        setStatus('ファイルの読み込みに失敗しました。', true);
      }
    });
  };

  const saveState = (
    registeredClasses = context.state.registeredClasses,
    completedClasses = context.state.completedClasses,
  ) => {
    if (!context.state.storageWritable) {
      return {
        saved: false,
        rollbackSucceeded: true,
        error: new Error('保存対象のストレージデータを安全に移行できません'),
      };
    }
    const result = context.qualityUtils.saveEnrollmentState(
      context.enrollmentStorageBackend,
      {
        registered: context.STORAGE_KEYS.REGISTERED,
        completed: context.STORAGE_KEYS.COMPLETED,
        schemaVersion: context.STORAGE_KEYS.SCHEMA_VERSION,
      },
      registeredClasses,
      completedClasses,
    );
    if (!result.saved && result.rollbackSucceeded === false) context.state.storageWritable = false;
    return result;
  };

  const createClassItem = (cls) => {
    const li = document.createElement('li');
    li.className = 'class-item';

    li.innerHTML = `
      <div class="class-info">
        <strong>${context.escapeHTML(cls.subject)}</strong>
        <div class="class-meta">
          ${cls.category === '必修' || cls.category === '選択必修' ? `<span class="badge required">${context.escapeHTML(cls.category)}</span>` : ''}
          ${cls.year ? `<span class="badge">${context.escapeHTML(cls.year)}</span>` : ''}
          ${
            cls.quarter
              ? cls.quarter
                  .replace(/\s*([〜～ー－–—-])\s*/g, '$1')
                  .split(/[・,、，\s]+/)
                  .filter(Boolean)
                  .map((q) => `<span class="badge">${context.escapeHTML(q)}</span>`)
                  .join('')
              : ''
          }
        </div>
      </div>
      <div class="actions">
        <button class="delete-btn">削除</button>
      </div>
    `;

    li.querySelector('.delete-btn').onclick = () => {
      // IDベースでの一括削除を共通関数に委譲
      commitStateChange(cls.id, 'DELETE');
    };

    return li;
  };

  const renderList = () => {
    window.ZenExam?.renderEnrollment(
      [...context.state.registeredClasses],
      [...context.state.completedClasses],
    );
    context.list.innerHTML = '';
    context.completedList.innerHTML = '';

    // IDからオブジェクトを復元
    const regObjects = Array.from(context.state.registeredClasses)
      .map((id) => context.state.coursesMap.get(id))
      .filter(Boolean);
    const compObjects = Array.from(context.state.completedClasses)
      .map((id) => context.state.coursesMap.get(id))
      .filter(Boolean);
    // 空の一覧でも次の操作が分かるように、データがない状態を明示する。
    if (!regObjects.length) {
      context.list.innerHTML =
        '<li class="enrollment-empty-state">履修予定はありません。授業を探して追加できます。</li>';
    }
    if (!compObjects.length) {
      context.completedList.innerHTML =
        '<li class="enrollment-empty-state">履修済みの科目はありません。</li>';
    }

    const stats = context.calculateCredits(context.state);
    const regCredits = context.sumCredits(regObjects);
    const earnedCredits = context.sumCredits(compObjects);

    // 修得済みと履修予定込みを同じ純粋な判定器へ渡し、表示上も混同しないようにする。
    // 未知IDは保持しつつ判定入力からは除外し、新学期の科目改訂で全体が判定不能になるのを防ぐ。
    const knownCompletedIds = [...context.state.completedClasses].filter((id) =>
      context.state.coursesMap.has(id),
    );
    const knownRegisteredIds = [...context.state.registeredClasses].filter((id) =>
      context.state.coursesMap.has(id),
    );
    const completedAnalysis = context.analyzeGraduation(knownCompletedIds);
    const plannedAnalysis = context.analyzeGraduation([...knownCompletedIds, ...knownRegisteredIds]);

    regObjects.forEach((cls) => context.list.appendChild(createClassItem(cls)));
    compObjects.forEach((cls) => context.completedList.appendChild(createClassItem(cls)));
    document.getElementById('earned-credits').textContent = earnedCredits;
    // Unknown IDs are retained for recovery but are not counted as visible courses.
    document.getElementById('registered-count').textContent = regObjects.length;
    document.getElementById('registered-credits').textContent = regCredits;
    const mobileEnrollmentToggle = document.getElementById('curriculum-mobile-enrollment-toggle');
    if (mobileEnrollmentToggle) {
      mobileEnrollmentToggle.textContent = `通常履修 ${regObjects.length}科目 / ${regCredits}単位`;
    }

    context.renderGraduationGauge(stats);

    context.renderGraduationAnalysis(completedAnalysis, plannedAnalysis);
    renderOnboardingQuickstart();
    const simulatorModal =
      typeof document.getElementById === 'function' ? document.getElementById('simulator-modal') : null;
    if (!simulatorModal || simulatorModal.classList?.contains('is-active')) {
      context.renderSimulatorGraduationProjection();
    }
    return;
  };
  return {
    updateStorageWarning,
    commitStateChange,
    commitBulkRegister,
    cleanupState,
    renderList,
    setupOnboardingQuickstart,
    setupDataTransfer,
  };
});
