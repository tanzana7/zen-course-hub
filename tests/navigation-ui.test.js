const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const index = fs.readFileSync('index.html', 'utf8');
const app = require('./helpers/hub-source.cjs').readHubSource();

test('primary views share one navigation group and the simulator has no floating toolbar entry', () => {
  const navigation = index.match(/<nav class="primary-view-navigation"[\s\S]*?<\/nav>/)?.[0] || '';
  assert.match(navigation, /id="course-list-nav"[^>]*data-view="list"/);
  assert.match(navigation, /id="curriculum-tree-nav"[^>]*data-view="tree"/);
  assert.match(navigation, /id="simulator-btn"[^>]*data-view="simulator"/);
  assert.match(navigation, /4年シミュレーター<\/span><span class="view-beta-badge"/);
  assert.equal((index.match(/id="simulator-btn"/g) || []).length, 1);
  assert.doesNotMatch(index, /course-list-toolbar[\s\S]*?id="simulator-btn"/);
  assert.match(app, /syncPrimaryViewNavigation/);
  assert.match(app, /curriculum-tree-nav[\s\S]*?curriculum\.html/);
});

test('filter panel stays open for clicks inside the panel itself', () => {
  // パネルは .input-area の外にあるため、外側クリック判定から
  // パネル内・トグルボタンのクリックを除外しないと、select を
  // 触った瞬間にパネルが閉じてしまう（2026-12-14 バグ報告）。
  assert.match(app, /!event\.target\.closest\('#filter-options-panel'\)/);
  assert.match(app, /!event\.target\.closest\('#filter-options-toggle'\)/);
});

test('filter panel sticks below the header so it is usable from any scroll position', () => {
  const css = fs.readFileSync('src/styles/navigation.css', 'utf8');
  assert.match(css, /\.filter-options-panel \{[^}]*position: sticky;/s);
  assert.match(css, /\.filter-options-panel \{[^}]*top: calc\(var\(--sticky-controls-height/s);
});
