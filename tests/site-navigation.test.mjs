import test from 'node:test';
import assert from 'node:assert/strict';
import { siteGroups, tabFromQuery, tabHref, tabLabels } from '../lib/site-navigation.ts';
import { projectHref, workspaceSection } from '../lib/workspace-navigation.ts';

test('workflow groups preserve every previous tab and standalone page once', () => {
  const tabs = siteGroups.flatMap(group => group.tabs);
  assert.deepEqual(tabs.toSorted(), ['changwon', 'competitions', 'links', 'office', 'projects', 'refs', 'schedule', 'tasks']);
  assert.deepEqual(siteGroups.flatMap(group => group.routes.map(([href]) => href)).toSorted(),
    ['/attendance', '/bookmarklet', '/stats', '/work-register']);
  assert.deepEqual(Object.keys(tabLabels).toSorted(), tabs.toSorted());
  for (const tab of tabs) {
    const href = tabHref(tab);
    assert.equal(href, tab === 'office' ? '/' : '/?tab=' + tab);
    assert.equal(tabFromQuery(new URL(href, 'https://example.test').searchParams.get('tab')), tab);
  }
  for (const key of [null, '', 'unknown', 'bids', 'constructor']) assert.equal(tabFromQuery(key), 'office');
});

test('a competition goes directly to its own project submission section', () => {
  const id = '공모 A/B & 03';
  const query = new URL(projectHref(id, 'submission'), 'https://example.test').searchParams;
  const tab = tabFromQuery(query.get('tab'));
  assert.equal(tab, 'projects');
  assert.equal(query.get('project'), id);
  assert.equal(workspaceSection(tab, query), 'submission');
});
