// Full API UI modules — replaces page .content with live Swagger-backed screens
(function () {
  const $ = (sel, el = document) => el.querySelector(sel);
  let drawingQueuedFiles = [];
  let milestoneEvidenceQueuedFiles = [];
  let taskUpdateQueuedFiles = [];
  let taskUpdateUploadedPaths = [];
  let budgetFormQueuedFiles = [];
  let budgetRevisionQueuedFiles = [];
  let boqImportHeaders = [];
  let boqImportMappings = {};
  let boqImportAutoMapped = new Set();
  let boqImportUserLocked = new Set();
  let boqImportPreviewRequest = 0;
  let boqImportTotalRows = 0;
  const WT_TIME_ZONE = 'Indian/Maldives';
  function wtMaldivesParts(value = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: WT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
    return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  }
  function wtMaldivesDateInput(value = new Date()) {
    const p = wtMaldivesParts(value);
    return `${p.year}-${p.month}-${p.day}`;
  }
  function wtMaldivesDateTimeInput(value = new Date()) {
    const p = wtMaldivesParts(value);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }
  function wtMaldivesInputToIso(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value || '');
    if (!match) return null;
    const [, year, month, day, hour, minute] = match;
    return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour) - 5, Number(minute))).toISOString();
  }
  const detailValue = value => value == null || (typeof value === 'string' && !value.trim()) ? 'N/A' : esc(value);
  const costCenterDisplayName = value => String(value || '').replace(/^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+\s*(?:[—–-])\s*/, '');
  const withoutProjectCode = (value, code) => code ? String(value ?? '').replace(new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '').replace(/\s{2,}/g, ' ').replace(/^\s*[·|–—-]\s*/, '').trim() : String(value ?? '');

  function root() {
    let el = document.getElementById('apiPageRoot');
    if (!el) {
      el = document.querySelector('.content');
      if (el) el.id = 'apiPageRoot';
    }
    if (!el) {
      el = document.createElement('div');
      el.className = 'content';
      el.id = 'apiPageRoot';
      document.querySelector('.main')?.appendChild(el);
    }
    // Keep only topbar + content inside .main
    const main = document.querySelector('.main');
    if (main) {
      [...main.children].forEach(ch => {
        if (!ch.classList.contains('topbar') && ch.id !== 'apiPageRoot' && !ch.classList.contains('content')) {
          ch.remove();
        }
      });
    }
    return el;
  }

  function pageHead(title, sub, actionsHtml = '') {
    return `<div class="head">
      <div style="min-width:0;">
        
        <h1>${esc(title)}</h1>
        ${sub ? `<p>${esc(sub)}</p>` : ''}
      </div>
      <div class="head-actions" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${actionsHtml}</div>
    </div>`;
  }

  function tableWrap(headers, bodyId, wrapClass = '') {
    headers = headers.map(h => String(h).trim().toLowerCase() === 'id' ? 'SR No' : h);
    return `<div class="card"><div class="table-wrap${wrapClass ? ` ${wrapClass}` : ''}"><table class="table"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody id="${bodyId}"><tr><td colspan="${headers.length}">Loading...</td></tr></tbody></table></div></div>`;
  }

  function taskRowActionMenu(actions) {
    return `<div class="row-action-menu">
      <button type="button" class="btn sm row-action-trigger" aria-label="More row actions" title="More actions" aria-expanded="false" onclick="wtToggleRowActions(this)"><i class="fa-solid fa-ellipsis-vertical"></i></button>
      <div class="row-action-popover" hidden>${actions}</div>
    </div>`;
  }

  function errRow(colspan, err) {
    return `<tr><td colspan="${colspan}" style="color:#dc2626">${esc(err.message || err)}</td></tr>`;
  }

  function emptyRow(colspan, msg) {
    return `<tr><td colspan="${colspan}">${esc(msg)}</td></tr>`;
  }

  function formatBudgetValue(amount, currency = 'USD') {
    if (amount == null || !Number.isFinite(Number(amount))) return 'Not set';
    const value = Number(amount);
    const rawCode = String(currency || 'USD').toUpperCase();
    const code = ['MVR', 'USD', 'EUR'].includes(rawCode) ? rawCode : 'USD';
    return `${code} ${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }

  function projectBudgetLabel(project) {
    return formatBudgetValue(project.projectBudgetAmount, project.projectBudgetCurrency || project.currency || 'USD');
  }

  async function loadProjectsList() {
    const resortId = localStorage.getItem('WISETRACK_SELECTED_RESORT') || undefined;
    const apiProjects = await WisetrackAPI.getProjects(resortId || undefined).catch(() => []);
    if (typeof WisetrackAPI !== 'undefined' && WisetrackAPI.isLoggedIn() && Array.isArray(apiProjects) && apiProjects.length) {
      return apiProjects;
    }
    let localProjects = [];
    try {
      localProjects = typeof getProjects === 'function' ? getProjects() : [];
    } catch (_) {
      localProjects = [];
    }
    const seen = new Set();
    const all = [];
    [...(apiProjects || []), ...(localProjects || [])].forEach(p => {
      const id = String(p.id);
      if (!seen.has(id)) {
        seen.add(id);
        all.push(p);
      }
    });
    return all;
  }

  function pickDefaultProject(projects) {
    if (!projects?.length) return null;
    return projects.find(p => /MEP/i.test(p.code || '') || /MEP/i.test(p.name || ''))
      || projects.find(p => p.parentProjectId && String(p.status || '').toLowerCase() === 'active')
      || projects.find(p => String(p.status || '').toLowerCase() === 'active')
      || projects[0];
  }

  async function selectedProjectId(projects = null) {
    projects = projects || await loadProjectsList();
    if (!projects.length) {
      // Keep the selected project during temporary API/list failures so project tabs remain available.
      return localStorage.getItem('WISETRACK_SELECTED_PROJECT') || null;
    }
    const stored = localStorage.getItem('WISETRACK_SELECTED_PROJECT');
    if (stored && projects.some(p => String(p.id) === String(stored))) {
      return String(stored);
    }
    const prefer = pickDefaultProject(projects);
    const pid = String(prefer.id);
    localStorage.setItem('WISETRACK_SELECTED_PROJECT', pid);
    return pid;
  }

  const PROJECT_CONTEXT_TABS = [
    ['Overview', 'project-detail.html'], ['Budget', 'budget.html'],
    ['Drawing Upload', 'drawing-upload.html'], ['BOQ', 'boq.html'],
    ['Milestones', 'milestones.html'], ['Tasks', 'planning.html'],
    ['Costs', 'costs.html'], ['Risk/Issue', 'issues.html'], ['Daily Reports', 'daily-report.html'],
    ['Inventory', 'inventory.html'], ['Project Closure', 'closure.html']
  ];
  const PROJECT_CONTEXT_PAGES = new Set(PROJECT_CONTEXT_TABS.map(([, href]) => href));

  function boqVersionLabel(version, versions = []) {
    if (!version) return '—';
    const ordered = [...versions].sort((a, b) => Number(a.versionNo || a.VersionNo || 0) - Number(b.versionNo || b.VersionNo || 0));
    const versionId = Number(version.id || version.Id);
    let index = ordered.findIndex(item => Number(item.id || item.Id) === versionId);
    if (index < 0) index = ordered.findIndex(item => Number(item.versionNo || item.VersionNo) === Number(version.versionNo || version.VersionNo));
    if (index < 0) index = 0;
    return `v1.${index}`;
  }

  function sortBoqItems(items = []) {
    const orderValue = item => {
      const value = Number(item.displayLineNo ?? item.DisplayLineNo ?? item.lineNo ?? item.LineNo);
      return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
    };
    return [...items].sort((a, b) => orderValue(a) - orderValue(b)
      || Number(a.lineNo ?? a.LineNo ?? a.id ?? a.Id ?? 0) - Number(b.lineNo ?? b.LineNo ?? b.id ?? b.Id ?? 0));
  }

  // Lines whose line number did not exist in the previous version were added in this version.
  function boqNewLineNos(version, versions = []) {
    const versionNo = Number(version?.versionNo ?? version?.VersionNo ?? 0);
    const previous = [...versions]
      .filter(v => Number(v.versionNo ?? v.VersionNo ?? 0) < versionNo)
      .sort((a, b) => Number(b.versionNo ?? b.VersionNo ?? 0) - Number(a.versionNo ?? a.VersionNo ?? 0))[0];
    if (!previous) return new Set();
    const previousLines = new Set((previous.items || previous.Items || []).map(item => Number(item.lineNo ?? item.LineNo)));
    return new Set((version.items || version.Items || [])
      .map(item => Number(item.lineNo ?? item.LineNo))
      .filter(lineNo => Number.isFinite(lineNo) && !previousLines.has(lineNo)));
  }

  function boqItemTags(item, newLineNos) {
    const isNew = newLineNos?.has(Number(item.lineNo ?? item.LineNo));
    const isCustom = !(item.itemId ?? item.ItemId);
    return `${isNew ? '<span class="boq-tag new">NEW</span>' : ''}${isCustom ? '<span class="boq-tag custom" title="Custom item, not in Item Master">CUSTOM</span>' : ''}`;
  }

  const BOQ_LEGEND_HTML = '<div class="boq-legend"><span class="legend-new">New item in this version</span><span class="legend-additional">Additional consumption</span><span class="legend-custom">Custom item (not in Item Master)</span></div>';

  // Closes every stacked modal, e.g. a stale BOQ revision draft left underneath an "Add items" dialog.
  function closeAllModals() {
    for (let guard = 0; guard < 20 && document.getElementById('modal'); guard++) closeModal();
  }

  function renderProjectContextTabs(page, projectId) {
    const el = document.getElementById('apiPageRoot');
    if (!el || !PROJECT_CONTEXT_PAGES.has(page)) return;
    el.querySelector('.project-context-tabs')?.remove();
    const nav = `<nav class="project-context-tabs" aria-label="Project sections">${PROJECT_CONTEXT_TABS.map(([label, href]) => {
      const active = page === href;
      const projectQuery = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
      return `<a class="project-context-tab${active ? ' active' : ''}"${active ? ' aria-current="page"' : ''} href="${href}${projectQuery}">${label}</a>`;
    }).join('')}</nav>`;
    const head = el.querySelector('.head');
    if (head) head.insertAdjacentHTML('afterend', nav);
    else el.insertAdjacentHTML('afterbegin', nav);
    keepProjectContextTabs(el, page);
  }

  // Pages re-render themselves (el.innerHTML = ...) after a save/edit, which wipes the tabs.
  // Watch the page root and put the tabs back whenever they go missing, so no refresh is needed.
  let projectTabsObserver = null;
  function keepProjectContextTabs(el, page) {
    if (projectTabsObserver) return;
    projectTabsObserver = new MutationObserver(() => {
      const nav = el.querySelector('.project-context-tabs');
      const head = el.querySelector('.head');
      // Missing, or left above a page header that was rendered after it: render again in the right place.
      if (nav && !(head && nav.previousElementSibling !== head && head.parentElement === nav.parentElement)) return;
      renderProjectContextTabs(page, localStorage.getItem('WISETRACK_SELECTED_PROJECT'));
    });
    projectTabsObserver.observe(el, { childList: true });
  }

  /** Parent + descendant ids — used for BOQ / inventory roll-up only. Tasks use the selected project alone. */
  async function projectScopeIds(pid) {
    const projects = await loadProjectsList();
    const root = Number(pid);
    const ids = new Set([root]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of projects) {
        const id = Number(p.id);
        const parent = Number(p.parentProjectId || 0);
        if (parent && ids.has(parent) && !ids.has(id)) {
          ids.add(id);
          grew = true;
        }
      }
    }
    return [...ids];
  }

  function progressOf(row) {
    const v = row?.completionPercent ?? row?.percentComplete ?? row?.progressPercent ?? row?.progress;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function projectsAsTree(projects) {
    if (typeof wtProjectsAsTree === 'function') return wtProjectsAsTree(projects);
    return projects || [];
  }

  function filterRowsForProject(rows, pid) {
    const id = Number(pid);
    if (!Number.isFinite(id)) return [];
    return (rows || []).filter(r => Number(r.projectId || r.ProjectId || r._projectId) === id);
  }

  function wtRowBlocked(row) {
    return !!(row?.isBlocked || row?.IsBlocked);
  }
  function wtRowBlockReason(row) {
    return row?.blockedReason || row?.BlockedReason || '';
  }
  function wtDepLineHtml(row) {
    const label = row?.dependsOnLabel || row?.DependsOnLabel;
    if (!label && !wtRowBlocked(row)) return '';
    const blocked = wtRowBlocked(row);
    const text = blocked
      ? (wtRowBlockReason(row) || `Waiting on ${label}`)
      : `Depends on ${label}`;
    return `<small class="dep-line ${blocked ? 'blocked' : 'ready'}">${blocked ? '⏳ ' : '🔗 '}${esc(text)}</small>`;
  }
  function wtDepBtnHtml(kind, id, row) {
    if (typeof wtIsAdmin !== 'function' || !wtIsAdmin()) return '';
    const has = !!(row?.dependsOnTaskId || row?.DependsOnTaskId || row?.dependsOnSubTaskId || row?.DependsOnSubTaskId);
    const label = has ? 'Remove dependency' : 'Set dependency';
    return `<button class="btn sm icon-action" aria-label="${label}" onclick="event.stopPropagation(); WTPages.openDependencyModal('${kind}', ${id})"><i class="fa-solid ${has ? 'fa-link-slash' : 'fa-link'}"></i> ${label}</button>`;
  }
  function wtUpdateBtnHtml(taskId, subId, row, projectId) {
    if (wtRowBlocked(row)) {
      const reason = esc(wtRowBlockReason(row) || 'Waiting on dependency');
      return `<button class="btn sm icon-action" disabled aria-label="Waiting: ${reason}"><i class="fa-solid fa-hourglass-half"></i> Waiting</button>`;
    }
    const currentUserId = Number(localStorage.getItem('WISETRACK_USER_ID'));
    const rowOwnerId = Number(row?.assignedTo || row?.AssignedTo || 0);
    const canUpdate = typeof wtCan !== 'function' || wtCan('Tasks', 'update', Number(projectId || row?.projectId || row?.ProjectId));
    if (!canUpdate && rowOwnerId !== currentUserId) return '';
    const extra = subId ? `, ${subId}` : '';
    return `<button class="btn sm icon-action" aria-label="Update progress" onclick="event.stopPropagation(); WTPages.openTaskUpdateModal(${taskId}${extra})"><i class="fa-solid fa-comment-dots"></i> Update progress</button>`;
  }

  // ---------- ROLES & PERMISSIONS ----------
  async function pageRoles() {
    location.href = 'users.html';
  }

  async function refreshRoles() {
    const body = $('#rolesBody');
    if (!body) return;
    try {
      const roles = await WisetrackAPI.getRoles();
      body.innerHTML = roles.length ? roles.map(r => `
        <tr>
          <td>${r.id}</td>
          <td><strong>${esc(r.name)}</strong></td>
          <td>${esc(r.description || '—')}</td>
          <td>${(r.permissions || []).map(p => `<span class="badge blue">${esc(p.code)}</span>`).join(' ') || '—'}</td>
          <td class="table-actions">
            <button class="btn sm" onclick="WTPages.openRoleModal(${r.id})"><i class="fa-solid fa-pen"></i></button>
            <button class="btn sm danger" onclick="WTPages.deleteRole(${r.id})"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`).join('') : emptyRow(5, 'No roles yet');
    } catch (e) { body.innerHTML = errRow(5, e); }
  }

  async function refreshPermissions() {
    const body = $('#permsBody');
    if (!body) return;
    try {
      const perms = await WisetrackAPI.getPermissions();
      body.innerHTML = perms.length ? perms.map(p => `
        <tr>
          <td>${p.id}</td>
          <td><code>${esc(p.code)}</code></td>
          <td>${esc(p.name)}</td>
          <td>${esc(p.module)}</td>
          <td class="table-actions">
            <button class="btn sm" onclick="WTPages.openPermissionModal(${p.id})"><i class="fa-solid fa-pen"></i></button>
            <button class="btn sm danger" onclick="WTPages.deletePermission(${p.id})"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`).join('') : emptyRow(5, 'No permissions');
    } catch (e) { body.innerHTML = errRow(5, e); }
  }

  async function prepareAssignTab() {
    try {
      const [users, roles] = await Promise.all([WisetrackAPI.getUsers(), WisetrackAPI.getRoles()]);
      $('#assignUserId').innerHTML = users.map(u => `<option value="${u.id}">${esc(u.fullName)} (${esc(u.email)})</option>`).join('');
      $('#assignRoleChecks').innerHTML = roles.map(r =>
        `<label class="check-list-item"><input type="checkbox" class="assign-role" value="${r.id}"> <span class="perm-name">${esc(r.name)}</span></label>`
      ).join('');
      const wrap = $('#assignRoleChecks');
      if (wrap && !wrap.classList.contains('check-list')) wrap.classList.add('check-list');
    } catch (e) { showToast(e.message, 'danger'); }
  }

  function showRoleTab(which, link) {
    document.querySelectorAll('.tab-item').forEach(t => t.classList.remove('active'));
    link.classList.add('active');
    $('#rolesTab').style.display = which === 'roles' ? '' : 'none';
    $('#permTab').style.display = which === 'perms' ? '' : 'none';
    $('#assignTab').style.display = which === 'assign' ? '' : 'none';
  }

  async function openRoleModal(id) {
    let role = { name: '', description: '', permissions: [] };
    let perms = [];
    try {
      perms = await WisetrackAPI.getPermissions();
      if (id) role = await WisetrackAPI.getRole(id);
    } catch (e) { showToast(e.message, 'danger'); return; }
    const selected = new Set((role.permissions || []).map(p => p.id));
    const checks = perms.map(p =>
      `<label class="check-list-item">
        <input type="checkbox" class="role-perm" value="${p.id}" ${selected.has(p.id) ? 'checked' : ''}>
        <span class="perm-code">${esc(p.code)}</span>
        <span class="perm-name">${esc(p.name)}</span>
      </label>`
    ).join('') || '<em>No permissions in catalog</em>';
    openModal(id ? 'Edit Role' : 'Create Role', `
      <form onsubmit="WTPages.saveRole(event, ${id || 'null'})">
        <div class="form-grid">
          <div class="field"><label>Name *</label><input id="roleName" type="text" value="${esc(role.name)}" required></div>
          <div class="field"><label>Description</label><input id="roleDesc" type="text" value="${esc(role.description || '')}"></div>
          <div class="field full"><label>Permissions</label><div class="check-list">${checks}</div></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px">
          <button type="button" class="btn" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn primary">Save Role</button>
        </div>
      </form>`);
  }

  async function saveRole(e, id) {
    e.preventDefault();
    const payload = {
      name: $('#roleName').value.trim(),
      description: $('#roleDesc').value.trim(),
      permissionIds: [...document.querySelectorAll('.role-perm:checked')].map(x => Number(x.value))
    };
    try {
      if (id) await WisetrackAPI.updateRole(id, payload);
      else await WisetrackAPI.createRole(payload);
      closeModal();
      showToast('Role saved');
      await refreshRoles();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteRole(id) {
    if (!confirm('Delete this role?')) return;
    try {
      await WisetrackAPI.deleteRole(id);
      showToast('Role deleted', 'danger');
      await refreshRoles();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function openPermissionModal(id) {
    let p = { code: '', name: '', module: '' };
    try { if (id) p = await WisetrackAPI.get('/roles/permissions/' + id); } catch (e) { showToast(e.message, 'danger'); return; }
    openModal(id ? 'Edit Permission' : 'Create Permission', `
      <form onsubmit="WTPages.savePermission(event, ${id || 'null'})">
        <div class="form-grid">
          <div class="field"><label>Code *</label><input id="permCode" value="${esc(p.code)}" required placeholder="projects.edit"></div>
          <div class="field"><label>Name *</label><input id="permName" value="${esc(p.name)}" required></div>
          <div class="field full"><label>Module *</label><input id="permModule" value="${esc(p.module)}" required placeholder="Projects"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px">
          <button type="button" class="btn" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn primary">Save</button>
        </div>
      </form>`);
  }

  async function savePermission(e, id) {
    e.preventDefault();
    const payload = { code: $('#permCode').value.trim(), name: $('#permName').value.trim(), module: $('#permModule').value.trim() };
    try {
      if (id) await WisetrackAPI.updatePermission(id, payload);
      else await WisetrackAPI.createPermission(payload);
      closeModal();
      showToast('Permission saved');
      await refreshPermissions();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deletePermission(id) {
    if (!confirm('Delete permission?')) return;
    try {
      await WisetrackAPI.deletePermission(id);
      showToast('Deleted', 'danger');
      await refreshPermissions();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function saveUserRoles() {
    const userId = Number($('#assignUserId').value);
    const roleIds = [...document.querySelectorAll('.assign-role:checked')].map(x => Number(x.value));
    try {
      await WisetrackAPI.assignUserRoles(userId, roleIds);
      showToast('Roles assigned to user');
    } catch (e) { showToast(e.message, 'danger'); }
  }

  // ---------- USERS ----------
  const PERM_TABS = [
    { id: 'Dashboard', label: 'Dashboard', global: true, rows: [{ key: 'Dashboard', name: 'Dashboard' }] },
    { id: 'Resorts', label: 'Resort', global: true, rows: [{ key: 'Resorts', name: 'Resort master' }] },
    { id: 'Projects', label: 'Project', global: false },
    { id: 'Tasks', label: 'Tasks', global: false },
    { id: 'BOQ', label: 'BOQ', global: false },
    { id: 'Budgets', label: 'Budget', global: false },
    { id: 'Costs', label: 'Costs', global: false },
    { id: 'Issues', label: 'Issues', global: false },
    { id: 'Drawings', label: 'Drawings', global: false },
    { id: 'Inventory', label: 'Inventory', global: false },
    { id: 'Reports', label: 'Reports', global: false },
    { id: 'MasterReport', label: 'Master Report', global: true, rows: [{ key: 'MasterReport', name: 'Master report' }] },
    { id: 'Closure', label: 'Project Closure', global: false },
    { id: 'Audit', label: 'Audit', global: true, rows: [{ key: 'Audit', name: 'Audit logs' }] },
    { id: 'Module', label: 'Item Master', global: true, rows: [{ key: 'Module', name: 'Item master' }] },
    { id: 'Notifications', label: 'Notifications', global: true, rows: [{ key: 'Notifications', name: 'Notifications' }] },
    { id: 'WorkflowGuide', label: 'Workflow Guide', global: true, rows: [{ key: 'WorkflowGuide', name: 'Workflow Guide' }] }
  ];
  const GLOBAL_PERM_MODULES = PERM_TABS.filter(t => t.global).map(t => t.id);

  function canUseMasterReport() {
    if (typeof wtIsAdmin === 'function' && wtIsAdmin()) return true;
    return typeof wtCan === 'function' && wtCan('MasterReport', 'view');
  }
  const PERM_RIGHTS = [
    { id: 'view', label: 'View' },
    { id: 'edit', label: 'Create' },
    { id: 'update', label: 'Edit' },
    { id: 'delete', label: 'Delete' }
  ];
  const MODULE_ACTIONS = {
    Tasks: [{ id: 'import', label: 'Import' }, { id: 'export', label: 'Export', inherit: 'view' }],
    BOQ: [{ id: 'import', label: 'Import' }],
    Budgets: [{ id: 'import', label: 'Import' }, { id: 'allocate', label: 'Allocate', inherit: 'update' }, { id: 'revise', label: 'Revise', inherit: 'update' }],
    Costs: [{ id: 'import', label: 'Import' }],
    Reports: [{ id: 'export', label: 'Export', inherit: 'view' }],
    Closure: [{ id: 'export', label: 'Handover report', inherit: 'view' }],
    Notifications: [{ id: 'send', label: 'Send' }]
  };

  function moduleActions(module) {
    return MODULE_ACTIONS[module] || [];
  }

  function actionIsOn(rights, fields, action) {
    const stored = fields?.['action:' + action.id];
    if (stored === 'allow') return true;
    if (stored === 'deny') return false;
    return !!(rights && rights[action.inherit || 'edit']);
  }

  function issueStatusCounts(rows) {
    const order = ['Open', 'In Progress', 'Resolved', 'Closed'];
    const counts = new Map(order.map(name => [name, 0]));
    (rows || []).forEach(row => {
      const raw = String(row.status || row.Status || 'Open').trim() || 'Open';
      const known = order.find(name => name.toLowerCase() === raw.toLowerCase());
      const label = known || raw;
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    const extras = [...counts.keys()].filter(name => !order.includes(name));
    return [...order, ...extras].map(name => `${name} ${counts.get(name) || 0}`).join(' · ');
  }
  const PROJECT_FIELDS = [
    { key: 'clientName', label: 'Client name' }, { key: 'sponsor', label: 'Sponsor' },
    { key: 'currency', label: 'Currency' }, { key: 'ownerId', label: 'Project owner' },
    { key: 'description', label: 'Description' }, { key: 'profileNotes', label: 'Profile notes' },
    { key: 'startDate', label: 'Start date' }, { key: 'endDate', label: 'End date' }
  ];

  function permKey(projectId, module) {
    return `${Number(projectId) || 0}|${module}`;
  }

  function resortPermKey(resortId, module) {
    return `r${Number(resortId)}|${module}`;
  }

  function permFlag(row, right) {
    const map = {
      view: ['canView', 'CanView'],
      edit: ['canEdit', 'CanEdit'],
      update: ['canUpdate', 'CanUpdate'],
      delete: ['canDelete', 'CanDelete']
    };
    return (map[right] || []).some(k => row && row[k]);
  }

  function getPermState() {
    if (!window._wtPerm) {
      window._wtPerm = { tab: 'Projects', catalog: [], assigned: [], rights: {} };
    }
    return window._wtPerm;
  }

  function projectLabel(p) {
    return `${p.code || p.name}${p.code && p.name && p.code !== p.name ? ' — ' + p.name : ''}`;
  }

  async function pageUsers() {
    const el = root();
    if (typeof wtIsAdmin === 'function' && !wtIsAdmin()) {
      el.innerHTML = pageHead('Users & Access', 'Only Admin can manage users') +
        `<div class="card"><p>You do not have access to user management. Please ask an administrator to grant you access.</p></div>`;
      return;
    }
    el.innerHTML = pageHead('Users & Access', 'Admin = full access. Other users = selected projects + View / Create / Edit / Delete.',
      `<button class="btn primary" onclick="WTPages.openUserModal()"><i class="fa-solid fa-plus"></i> New User</button>`)
      + tableWrap(['ID', 'Name', 'Email', 'Access', 'Internal', 'Status', 'Actions'], 'usersBody');
    await refreshUsers();
  }

  async function refreshUsers() {
    const body = $('#usersBody');
    try {
      const users = await WisetrackAPI.getUsers();
      window._wtUserNames = Object.fromEntries(users.map(u => [u.id, u.fullName]));
      body.innerHTML = users.length ? users.map(u => {
        const admin = u.isAdmin || (u.roles || []).includes('Admin');
        return `
        <tr>
          <td>${u.id}</td>
          <td><strong>${esc(u.fullName)}</strong></td>
          <td>${esc(u.email)}</td>
          <td>${admin ? '<span class="badge blue">Admin</span>' : '<span class="badge gray">User</span>'}</td>
          <td>${u.isInternal ? 'Yes' : 'No'}</td>
          <td><span class="badge ${u.isActive ? 'green' : 'red'}">${u.isActive ? 'Active' : 'Inactive'}</span></td>
          <td><button class="btn sm" title="Edit user & permissions" onclick="WTPages.openUserModal(${u.id})"><i class="fa-solid fa-pen-to-square"></i> Edit</button>
            <button class="btn sm" title="Reset password" onclick="WTPages.resetUserPassword(${u.id})"><i class="fa-solid fa-lock"></i> Reset password</button>
            <button class="btn sm danger" title="Delete user" onclick="WTPages.deleteUser(${u.id})"><i class="fa-solid fa-trash"></i> Delete</button></td>
        </tr>`;
      }).join('') : emptyRow(7, 'No users');
    } catch (e) { body.innerHTML = errRow(7, e); }
  }

  async function deleteUser(userId) {
    const name = (window._wtUserNames || {})[userId];
    if (!confirm(`Delete user "${name || '#' + userId}"? This cannot be undone.`)) return;
    try {
      await WisetrackAPI.deleteUser(userId);
      showToast('User deleted.');
      await refreshUsers();
    } catch (e) { showToast(e.message || 'Could not delete user.', 'danger'); }
  }

  async function resetUserPassword(userId) {
    const password = window.prompt(`Enter a new password for user #${userId} (at least 8 characters):`);
    if (password === null) return;
    if (password.length < 8) { showToast('Password must be at least 8 characters long.', 'danger'); return; }
    const confirmation = window.prompt('Re-enter the new password to confirm:');
    if (confirmation === null) return;
    if (password !== confirmation) { showToast('Passwords do not match.', 'danger'); return; }
    try {
      await WisetrackAPI.resetUserPassword(userId, password);
      showToast(`Password reset for user #${userId}.`);
    } catch (e) { showToast(e.message || 'Could not reset password.', 'danger'); }
  }

  function collectUserPermissions() {
    const st = getPermState();
    return Object.entries(st.rights).map(([key, r]) => {
      if (!r || !(r.view || r.edit || r.update || r.delete)) return null;
      const sep = key.indexOf('|');
      const scope = key.slice(0, sep);
      const resortId = scope.startsWith('r') ? Number(scope.slice(1)) : null;
      const pid = resortId ? 0 : Number(scope);
      const module = key.slice(sep + 1);
      const global = !resortId && pid === 0 && GLOBAL_PERM_MODULES.includes(module);
      return {
        projectId: global ? null : (pid || null),
        resortId,
        module,
        canView: !!(r.view || r.edit || r.update || r.delete),
        canEdit: !!r.edit,
        canUpdate: !!r.update,
        canDelete: !!r.delete,
        fieldPermissions: r.fields || {}
      };
    }).filter(p => p && (GLOBAL_PERM_MODULES.includes(p.module) || p.projectId || p.resortId));
  }

  function renderPermChips() {
    const st = getPermState();
    const box = document.getElementById('permChips');
    if (!box) return;
    const query = (document.getElementById('permProjectSearch')?.value || '').trim().toLowerCase();
    const assigned = st.assigned.filter(id => {
      const p = st.catalog.find(x => Number(x.id) === Number(id));
      return !query || projectLabel(p || { name: `Project #${id}` }).toLowerCase().includes(query);
    });
    if (!assigned.length) {
      box.innerHTML = st.assigned.length && query
        ? '<span style="color:var(--text-muted);font-size:12px">No assigned projects match this search.</span>'
        : '<span style="color:var(--text-muted);font-size:12px">Choose projects from the selected resort using Add project.</span>';
      return;
    }
    box.innerHTML = assigned.map(id => {
      const p = st.catalog.find(x => Number(x.id) === Number(id));
      const label = p ? projectLabel(p) : `Project #${id}`;
      return `<span class="perm-chip">${esc(label)} <button type="button" onclick="WTPages.removeUserPermProject(${id})" title="Remove">×</button></span>`;
    }).join('');
  }

  function renderResortPermChips() {
    const st = getPermState();
    const chips = document.getElementById('permResortChips');
    const select = document.getElementById('permResortSelect');
    if (!chips || !select) return;
    const selected = st.assignedResorts || [];
    chips.innerHTML = selected.map(id => {
      const resort = (st.resortCatalog || []).find(r => Number(r.id) === Number(id));
      return `<span class="perm-chip">${esc(resort?.name || `Resort #${id}`)} <button type="button" onclick="WTPages.removeUserPermResort(${id})" title="Remove">&times;</button></span>`;
    }).join('') || '<span style="color:var(--text-muted);font-size:12px">No resorts assigned.</span>';
    const current = Number(st.selectedResortId || 0);
    select.innerHTML = `<option value="">Select resort to see its projects</option>` +
      (st.resortCatalog || []).map(r => `<option value="${r.id}" ${Number(r.id) === current ? 'selected' : ''}>${esc(r.name || `Resort ${r.id}`)}${selected.includes(Number(r.id)) ? ' · access assigned' : ''}</option>`).join('');
  }

  function setUserPermResort(resortId) {
    const st = getPermState();
    st.selectedResortId = Number(resortId || 0) || null;
    renderResortPermChips();
    renderPermTable();
    fillPermProjectSelect();
  }

  function addUserPermResort() {
    const st = getPermState();
    const id = Number(document.getElementById('permResortSelect')?.value || 0);
    if (id && !(st.assignedResorts || []).includes(id)) st.assignedResorts.push(id);
    renderResortPermChips();
  }

  function removeUserPermResort(id) {
    const st = getPermState();
    st.assignedResorts = (st.assignedResorts || []).filter(x => Number(x) !== Number(id));
    renderResortPermChips();
  }

  function renderPermTabs() {
    const st = getPermState();
    const box = document.getElementById('permTabs');
    if (!box) return;
    box.innerHTML = PERM_TABS.map(t =>
      `<button type="button" class="perm-tab${st.tab === t.id ? ' active' : ''}" onclick="WTPages.switchUserPermTab('${t.id}')">${esc(t.label)}</button>`
    ).join('');
  }

  function renderPermTable() {
    const st = getPermState();
    const box = document.getElementById('permTableWrap');
    if (!box) return;
    const tab = PERM_TABS.find(t => t.id === st.tab) || PERM_TABS[2];
    let rows = [];
    if (tab.global) {
      rows = tab.rows.map(r => ({ projectId: 0, module: r.key, name: r.name }));
    } else {
      const resortId = Number(st.selectedResortId || 0);
      if (resortId) {
        const resort = (st.resortCatalog || []).find(r => Number(r.id) === resortId);
        rows.push({ projectId: 0, resortId, module: tab.id, name: `${resort?.name || `Resort #${resortId}`} · all projects` });
        const query = (document.getElementById('permProjectSearch')?.value || '').trim().toLowerCase();
        rows.push(...st.assigned.filter(id => {
          const p = st.catalog.find(x => Number(x.id) === Number(id));
          return Number(p?.resortId ?? p?.ResortId) === resortId &&
            (!query || projectLabel(p).toLowerCase().includes(query));
        }).map(id => {
          const p = st.catalog.find(x => Number(x.id) === Number(id));
          return { projectId: Number(id), module: tab.id, name: p ? projectLabel(p) : `Project #${id}` };
        }));
      }
    }
    if (!rows.length) {
      box.innerHTML = `<div style="padding:24px;color:var(--text-muted);text-align:center">Select a resort above to configure module access.</div>`;
      return;
    }
    box.innerHTML = `
      <table class="perm-table">
        <thead>
          <tr>
            <th>Category</th>
            ${PERM_RIGHTS.map(r => `<th class="center">${esc(r.label)}</th>`).join('')}
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(row => {
            const key = row.resortId ? resortPermKey(row.resortId, row.module) : permKey(row.projectId, row.module);
            const cur = st.rights[key] || { view: false, edit: false, update: false, delete: false, fields: {} };
            const actions = moduleActions(row.module);
            const actionCell = actions.length ? `<div class="perm-actions">${actions.map(action => `<label class="perm-action"><input type="checkbox" data-pid="${row.projectId}" data-resortid="${row.resortId || ''}" data-module="${row.module}" data-action="${action.id}" ${actionIsOn(cur, cur.fields, action) ? 'checked' : ''} onchange="WTPages.onUserPermToggle(this)"> ${esc(action.label)}</label>`).join('')}</div>` : '<span style="color:var(--text-muted)">—</span>';
            return `<tr>
              <td>${esc(row.name)}</td>
              ${PERM_RIGHTS.map(r => `<td class="center">
                <input type="checkbox" class="perm-switch" data-pid="${row.projectId}" data-resortid="${row.resortId || ''}" data-module="${row.module}" data-right="${r.id}" ${cur[r.id] ? 'checked' : ''} onchange="WTPages.onUserPermToggle(this)">
              </td>`).join('')}
              <td>${actionCell}</td>
            </tr>${row.module === 'Projects' && row.projectId ? `<tr><td colspan="${PERM_RIGHTS.length + 2}"><strong>Project field access</strong><div class="project-field-rights">${PROJECT_FIELDS.map(f => {
              const value = cur.fields?.[f.key];
              const canView = value !== 'hidden';
              const canEdit = value === 'edit' || (!value && cur.update);
              return `<div class="project-field-card"><strong>${esc(f.label)}</strong><label><input type="checkbox" class="perm-switch" data-pid="${row.projectId}" data-field="${f.key}" data-field-right="view" ${canView ? 'checked' : ''} onchange="WTPages.onProjectFieldPermToggle(this)"> View</label><label><input type="checkbox" class="perm-switch" data-pid="${row.projectId}" data-field="${f.key}" data-field-right="edit" ${canEdit ? 'checked' : ''} onchange="WTPages.onProjectFieldPermToggle(this)"> Edit</label></div>`;
            }).join('')}</div></td></tr>` : ''}`;
          }).join('')}
        </tbody>
      </table>`;
  }

  function refreshPermPanel() {
    renderResortPermChips();
    renderPermChips();
    renderPermTabs();
    renderPermTable();
    fillPermProjectSelect();
  }

  function fillPermProjectSelect() {
    const st = getPermState();
    const sel = document.getElementById('permProjectSelect');
    const q = (document.getElementById('permProjectSearch')?.value || '').trim().toLowerCase();
    if (!sel) return;
    const resortId = Number(st.selectedResortId || 0);
    const available = resortId ? st.catalog.filter(p => Number(p.resortId ?? p.ResortId) === resortId) : [];
    const filtered = q ? available.filter(p => projectLabel(p).toLowerCase().includes(q)) : available;
    sel.innerHTML = `<option value="">${filtered.length ? 'Select project…' : 'No matching project'}</option>` +
      filtered.slice(0, 80).map(p => `<option value="${p.id}" ${st.assigned.includes(Number(p.id)) ? 'disabled' : ''}>${esc(projectLabel(p))}${st.assigned.includes(Number(p.id)) ? ' (already added)' : ''}</option>`).join('');
  }

  function searchUserProjects() {
    renderPermChips();
    renderPermTable();
    fillPermProjectSelect();
  }

  function switchUserPermTab(id) {
    getPermState().tab = id;
    renderPermTabs();
    renderPermTable();
  }

  function addUserPermProject() {
    const st = getPermState();
    const sel = document.getElementById('permProjectSelect');
    const id = Number(sel?.value || 0);
    if (!id || st.assigned.includes(id)) return;
    st.assigned.push(id);
    const project = st.catalog.find(p => Number(p.id) === id);
    const resortId = Number(project?.resortId ?? project?.ResortId ?? 0);
    if (resortId && !st.assignedResorts.includes(resortId)) st.assignedResorts.push(resortId);
    const key = permKey(id, 'Projects');
    if (!st.rights[key]) st.rights[key] = { view: true, edit: false, update: false, delete: false };
    else st.rights[key].view = true;
    const search = document.getElementById('permProjectSearch');
    if (search) search.value = '';
    refreshPermPanel();
  }

  function removeUserPermProject(id) {
    const st = getPermState();
    st.assigned = st.assigned.filter(x => Number(x) !== Number(id));
    Object.keys(st.rights).forEach(key => {
      if (key.startsWith(`${Number(id)}|`)) delete st.rights[key];
    });
    refreshPermPanel();
  }

  function onUserPermToggle(el) {
    const st = getPermState();
    const pid = Number(el.dataset.pid || 0);
    const resortId = Number(el.dataset.resortid || 0);
    const module = el.dataset.module;
    const right = el.dataset.right;
    const key = resortId ? resortPermKey(resortId, module) : permKey(pid, module);
    if (resortId && el.checked && !st.assignedResorts.includes(resortId)) {
      st.assignedResorts.push(resortId);
      renderResortPermChips();
    }
    if (!st.rights[key]) st.rights[key] = { view: false, edit: false, update: false, delete: false, fields: {} };
    if (!st.rights[key].fields) st.rights[key].fields = {};
    if (el.dataset.action) {
      st.rights[key].fields['action:' + el.dataset.action] = el.checked ? 'allow' : 'deny';
      if (el.checked) st.rights[key].view = true;
      renderPermTable();
      return;
    }
    st.rights[key][right] = !!el.checked;
    if (right !== 'view' && el.checked) st.rights[key].view = true;
    if (right === 'view' && !el.checked) {
      st.rights[key].edit = false;
      st.rights[key].update = false;
      st.rights[key].delete = false;
      Object.keys(st.rights[key].fields).forEach(name => {
        if (name.startsWith('action:')) st.rights[key].fields[name] = 'deny';
      });
    }
    renderPermTable();
  }

  function onProjectFieldPermToggle(el) {
    const key = permKey(Number(el.dataset.pid), 'Projects');
    const state = getPermState();
    if (!state.rights[key]) state.rights[key] = { view: true, edit: false, update: false, delete: false, fields: {} };
    if (!state.rights[key].fields) state.rights[key].fields = {};
    const card = el.closest('.project-field-card');
    const view = card?.querySelector('[data-field-right="view"]');
    const edit = card?.querySelector('[data-field-right="edit"]');
    if (el.dataset.fieldRight === 'view' && !el.checked && edit) edit.checked = false;
    if (el.dataset.fieldRight === 'edit' && el.checked && view) view.checked = true;
    state.rights[key].fields[el.dataset.field] = !view?.checked ? 'hidden' : edit?.checked ? 'edit' : 'view';
  }

  function toggleUserAdmin(on) {
    const box = document.getElementById('userPermMatrix');
    if (box) box.style.display = on ? 'none' : 'block';
  }

  async function openUserModal(id) {
    let u = { fullName: '', email: '', phone: '', isActive: true, isInternal: true, roles: [], isAdmin: false };
    try {
      if (id) u = await WisetrackAPI.getUser(id);
    } catch (e) { showToast(e.message, 'danger'); return; }
    const isAdmin = !!(u.isAdmin || (u.roles || []).includes('Admin'));
    let projects = [];
    let perms = [];
    try {
      projects = await WisetrackAPI.getProjects();
      if (id) perms = await WisetrackAPI.getUserProjectPermissions(id).catch(() => []);
    } catch (_) { /* optional */ }

    const rights = {};
    const assigned = [];
    let resortCatalog = [];
    let assignedResorts = [];
    if (id) {
      try {
        const access = await WisetrackAPI.getUserAccess(id);
        assignedResorts = (access.resortIds || access.ResortIds || []).map(Number);
      } catch (_) { /* optional for older API deployments */ }
    }
    try { resortCatalog = await WisetrackAPI.getResorts(); } catch (_) { /* optional */ }
    (perms || []).forEach(p => {
      const module = p.module || p.Module;
      const pid = Number(p.projectId ?? p.ProjectId ?? 0);
      const resortId = Number(p.resortId ?? p.ResortId ?? 0);
      const key = resortId ? resortPermKey(resortId, module) : permKey(GLOBAL_PERM_MODULES.includes(module) ? 0 : pid, module);
      rights[key] = {
        view: permFlag(p, 'view'),
        edit: permFlag(p, 'edit'),
        update: permFlag(p, 'update'),
        delete: permFlag(p, 'delete'),
        fields: p.fieldPermissions || p.FieldPermissions || {}
      };
      if (pid && !GLOBAL_PERM_MODULES.includes(module) && !assigned.includes(pid)) assigned.push(pid);
    });
    window._wtPerm = { tab: 'Projects', catalog: projects || [], assigned, rights, resortCatalog, assignedResorts,
      selectedResortId: assignedResorts[0] || null };

    openModal('User Permissions Manager', `
      <p class="perm-manager-intro">Easily review and modify each user’s detailed access permissions across key system modules. Ensure every team member has the appropriate rights.</p>
      <form onsubmit="WTPages.saveUser(event, ${id || 'null'})">
        <div class="form-grid">
          <div class="field"><label>Full Name *</label><input id="uName" type="text" value="${esc(u.fullName)}" required></div>
          <div class="field perm-account"><label>Email *</label><input id="uEmail" type="email" value="${esc(u.email)}" ${id ? 'readonly' : 'required'}></div>
          ${id ? '' : `<div class="field"><label>Password *</label><div class="auth-password-wrap"><input id="uPass" type="password" value="Welcome@123" minlength="8" autocomplete="new-password" required><button type="button" class="auth-password-toggle" onclick="WTPages.togglePasswordField(this, 'uPass')" aria-label="Show password" aria-pressed="false" title="Show password"><i class="fa-regular fa-eye" aria-hidden="true"></i></button></div></div>
          <div class="field"><label>Confirm Password *</label><div class="auth-password-wrap"><input id="uPassConfirm" type="password" minlength="8" autocomplete="new-password" required><button type="button" class="auth-password-toggle" onclick="WTPages.togglePasswordField(this, 'uPassConfirm')" aria-label="Show password" aria-pressed="false" title="Show password"><i class="fa-regular fa-eye" aria-hidden="true"></i></button></div></div>`}
          <div class="field"><label>Phone</label><input id="uPhone" type="text" value="${esc(u.phone || '')}"></div>
          <div class="field"><label>Internal</label><select id="uInternal"><option value="true" ${u.isInternal ? 'selected' : ''}>Yes</option><option value="false" ${!u.isInternal ? 'selected' : ''}>No</option></select></div>
          ${id ? `<div class="field"><label>Active</label><select id="uActive"><option value="true" ${u.isActive ? 'selected' : ''}>Active</option><option value="false" ${!u.isActive ? 'selected' : ''}>Inactive</option></select></div>` : ''}
          <div class="field full">
            <label class="check-list-item" style="display:flex;gap:8px;align-items:center">
              <input type="checkbox" id="uAdmin" ${isAdmin ? 'checked' : ''} onchange="WTPages.toggleUserAdmin(this.checked)">
              <span><strong>Admin</strong> — full access, no project picker needed</span>
            </label>
          </div>
        </div>
        <div id="userPermMatrix" style="${isAdmin ? 'display:none' : ''}">
          <div class="perm-project-bar">
            <strong>Resort access</strong>
            <select id="permResortSelect" onchange="WTPages.setUserPermResort(this.value)"></select>
            <button type="button" class="btn primary" onclick="WTPages.addUserPermResort()"><i class="fa-solid fa-plus"></i> Add resort</button>
          </div>
          <div id="permResortChips" class="perm-chips"></div>
          <div class="perm-project-bar">
            <input id="permProjectSearch" type="search" placeholder="Search selected resort projects" oninput="WTPages.searchUserProjects()">
            <select id="permProjectSelect"></select>
            <button type="button" class="btn primary" onclick="WTPages.addUserPermProject()"><i class="fa-solid fa-plus"></i> Add project</button>
          </div>
          <div id="permChips" class="perm-chips"></div>
          <div id="permTabs" class="perm-tabs"></div>
          <div id="permTableWrap" class="perm-table-wrap"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Apply</button></div>
      </form>`, '', 'perm-manager');
    refreshPermPanel();
  }

  function togglePasswordField(button, inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    button.setAttribute('aria-pressed', String(visible));
    button.title = visible ? 'Hide password' : 'Show password';
    button.innerHTML = `<i class="fa-regular fa-eye${visible ? '-slash' : ''}" aria-hidden="true"></i>`;
  }

  async function saveUser(e, id) {
    e.preventDefault();
    const isAdmin = !!(document.getElementById('uAdmin')?.checked);
    const permissions = isAdmin ? [] : collectUserPermissions();
    const resortIds = isAdmin ? [] : (getPermState().assignedResorts || []);
    if (!id) {
      if (!$('#uEmail').value.trim()) { showToast('Email is required.', 'danger'); return; }
      if ($('#uPass').value.length < 8) { showToast('Password must be at least 8 characters long.', 'danger'); return; }
      if ($('#uPass').value !== $('#uPassConfirm').value) { showToast('Passwords do not match.', 'danger'); return; }
    }
    try {
      let userId = id;
      if (id) {
        await WisetrackAPI.updateUser(id, {
          fullName: $('#uName').value.trim(),
          phone: $('#uPhone').value.trim(),
          isActive: $('#uActive').value === 'true',
          isInternal: $('#uInternal').value === 'true',
          isAdmin
        });
      } else {
        const created = await WisetrackAPI.createUser({
          fullName: $('#uName').value.trim(),
          email: $('#uEmail').value.trim(),
          password: $('#uPass').value,
          phone: $('#uPhone').value.trim(),
          isInternal: $('#uInternal').value === 'true',
          isAdmin,
          permissions
        });
        userId = created.id || created.Id;
      }
      if (userId) {
        await WisetrackAPI.replaceUserAccess(userId, { isAdmin, permissions, resortIds });
      }
      closeModal(); showToast(isAdmin ? 'Admin saved — full access' : 'User access saved'); await pageUsers();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function pagePermissions() {
    const el = root();
    if (typeof wtIsAdmin === 'function' && !wtIsAdmin()) {
      el.innerHTML = pageHead('Permissions', 'Only Admin can manage permissions.')
        + '<div class="card"><p>You do not have access to permission management.</p></div>';
      return;
    }
    el.innerHTML = pageHead('Permissions', 'Manage each user’s module rights. Master Report is a separate permission: turn on View for the people who should open it. Admin already has full access.')
      + `<div class="card" style="margin-bottom:16px"><div class="form-grid">
          <div class="field"><label>User *</label><select id="permissionPageUser" onchange="WTPages.loadPermissionPageMatrix()"></select></div>
          <div class="field"><label>Project *</label><select id="permissionPageProject" onchange="WTPages.loadPermissionPageMatrix()"></select></div>
        </div></div>
        <div id="permissionPageAdminNotice"></div>
        <div class="grid g2">
          <div class="card"><h3 class="card-title">Global modules</h3><p class="card-subtitle">These permissions apply across the system.</p><div class="table-wrap"><table class="table"><thead><tr><th>Module</th><th>View</th><th>Create</th><th>Edit</th><th>Delete</th><th>Actions</th></tr></thead><tbody id="permissionGlobalRows"></tbody></table></div></div>
          <div class="card"><h3 class="card-title">Project modules</h3><p class="card-subtitle">Set rights for the selected project. Action buttons stay with Create until you turn them off.</p><div class="table-wrap"><table class="table"><thead><tr><th>Module</th><th>View</th><th>Create</th><th>Edit</th><th>Delete</th><th>Actions</th></tr></thead><tbody id="permissionProjectRows"></tbody></table></div></div>
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:16px"><button id="permissionPageSave" class="btn primary" onclick="WTPages.savePermissionPageMatrix()">Save permissions</button></div>`;
    try {
      const [users, projects] = await Promise.all([WisetrackAPI.getUsers(), WisetrackAPI.getProjects()]);
      const state = window._wtPermissionPage = { users, projects };
      $('#permissionPageUser').innerHTML = users.map(u => `<option value="${u.id}">${esc(u.fullName || u.email)} (${esc(u.email)})</option>`).join('');
      $('#permissionPageProject').innerHTML = projects.map(p => `<option value="${p.id}">${esc(projectLabel(p))}</option>`).join('') || '<option value="">No projects available</option>';
      if (!users.length) {
        $('#permissionPageAdminNotice').innerHTML = '<div class="card">No users available.</div>';
        return;
      }
      await loadPermissionPageMatrix();
    } catch (error) {
      $('#permissionPageAdminNotice').innerHTML = `<div class="card" style="color:var(--danger)">${esc(error.message || error)}</div>`;
    }
  }

  function renderPermissionPageRows(target, tabs, scope, grants, projectId, disabled) {
    const body = document.getElementById(target);
    if (!body) return;
    const rows = tabs.flatMap(tab => (tab.global ? tab.rows : [{ key: tab.id, name: tab.label }]).map(module => ({
      module: module.key,
      name: module.name,
      grant: grants.find(p => String(p.module || p.Module) === module.key &&
        (scope === 'global' ? (p.projectId ?? p.ProjectId) == null : Number(p.projectId ?? p.ProjectId) === Number(projectId)))
    })));
    body.innerHTML = rows.map(row => `<tr><td><strong>${esc(row.name)}</strong></td>${PERM_RIGHTS.map(right => {
      const checked = right.id === 'view'
        ? permFlag(row.grant, 'view') || permFlag(row.grant, 'edit') || permFlag(row.grant, 'update') || permFlag(row.grant, 'delete')
        : permFlag(row.grant, right.id);
      return `<td class="center"><input type="checkbox" class="permission-page-right" data-scope="${scope}" data-module="${esc(row.module)}" data-right="${right.id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="WTPages.onPermissionPageToggle(this)"></td>`;
    }).join('')}<td>${(() => {
      const actions = moduleActions(row.module);
      if (!actions.length) return '<span style="color:var(--text-muted)">—</span>';
      const fields = row.grant?.fieldPermissions || row.grant?.FieldPermissions || {};
      const flags = {
        view: permFlag(row.grant, 'view'),
        edit: permFlag(row.grant, 'edit'),
        update: permFlag(row.grant, 'update')
      };
      return `<div class="perm-actions">${actions.map(action => `<label class="perm-action"><input type="checkbox" class="permission-page-action" data-scope="${scope}" data-module="${esc(row.module)}" data-action="${action.id}" ${actionIsOn(flags, fields, action) ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="WTPages.onPermissionPageToggle(this)"> ${esc(action.label)}</label>`).join('')}</div>`;
    })()}</td></tr>`).join('') || '<tr><td colspan="6">No modules available.</td></tr>';
  }

  async function loadPermissionPageMatrix() {
    const userId = Number($('#permissionPageUser')?.value || 0);
    const projectId = Number($('#permissionPageProject')?.value || 0);
    if (!userId) return;
    try {
      const access = await WisetrackAPI.getUserAccess(userId);
      const grants = access.permissions || access.Permissions || [];
      window._wtPermissionPage.access = access;
      const isAdmin = !!(access.isAdmin ?? access.IsAdmin);
      $('#permissionPageAdminNotice').innerHTML = isAdmin ? '<div class="card" style="margin-bottom:16px">This user is an Admin and already has full access.</div>' : '';
      renderPermissionPageRows('permissionGlobalRows', PERM_TABS.filter(t => t.global), 'global', grants, 0, isAdmin);
      renderPermissionPageRows('permissionProjectRows', PERM_TABS.filter(t => !t.global), 'project', grants, projectId, isAdmin || !projectId);
      $('#permissionPageSave').disabled = isAdmin;
    } catch (error) { showToast(error.message || 'Could not load user permissions.', 'danger'); }
  }

  async function savePermissionPageMatrix() {
    const state = window._wtPermissionPage;
    const userId = Number($('#permissionPageUser')?.value || 0);
    const projectId = Number($('#permissionPageProject')?.value || 0);
    const access = state?.access;
    if (!state || !access || !userId || (access.isAdmin ?? access.IsAdmin)) return;
    const globalModules = new Set(PERM_TABS.filter(t => t.global).map(t => t.id));
    const projectModules = new Set(PERM_TABS.filter(t => !t.global).map(t => t.id));
    const oldPermissions = access.permissions || access.Permissions || [];
    const permissions = oldPermissions.filter(p => {
      const module = p.module || p.Module;
      const pid = p.projectId ?? p.ProjectId;
      return !(pid == null && globalModules.has(module)) && !(Number(pid) === projectId && projectModules.has(module));
    });
    const grants = new Map();
    document.querySelectorAll('.permission-page-right').forEach(input => {
      const key = `${input.dataset.scope}|${input.dataset.module}`;
      if (!grants.has(key)) grants.set(key, { scope: input.dataset.scope, module: input.dataset.module, view: false, edit: false, update: false, delete: false, actions: {} });
      grants.get(key)[input.dataset.right] = input.checked;
    });
    document.querySelectorAll('.permission-page-action').forEach(input => {
      const key = `${input.dataset.scope}|${input.dataset.module}`;
      if (!grants.has(key)) grants.set(key, { scope: input.dataset.scope, module: input.dataset.module, view: false, edit: false, update: false, delete: false, actions: {} });
      const row = grants.get(key);
      row.actions['action:' + input.dataset.action] = input.checked ? 'allow' : 'deny';
      if (input.checked) row.view = true;
    });
    let projectHasGrant = false;
    grants.forEach(row => {
      const actionAllowed = Object.values(row.actions || {}).includes('allow');
      if (!(row.view || row.edit || row.update || row.delete || actionAllowed)) return;
      if (row.edit || row.update || row.delete) row.view = true;
      const previous = oldPermissions.find(p => String(p.module || p.Module) === row.module &&
        (row.scope === 'global' ? (p.projectId ?? p.ProjectId) == null : Number(p.projectId ?? p.ProjectId) === projectId));
      const fieldPermissions = { ...(previous?.fieldPermissions || previous?.FieldPermissions || {}) };
      if (row.actions && Object.keys(row.actions).length) {
        Object.keys(fieldPermissions).forEach(name => { if (name.startsWith('action:')) delete fieldPermissions[name]; });
        Object.assign(fieldPermissions, row.actions);
      }
      permissions.push({
        userId,
        projectId: row.scope === 'global' ? null : projectId,
        module: row.module,
        canView: row.view,
        canEdit: row.edit,
        canUpdate: row.update,
        canDelete: row.delete,
        fieldPermissions
      });
      if (row.scope === 'project') projectHasGrant = true;
    });
    const resortIds = (access.resortIds || access.ResortIds || []).map(Number);
    const selectedProject = state.projects.find(p => Number(p.id) === projectId);
    const resortId = Number(selectedProject?.resortId || selectedProject?.ResortId || 0);
    if (projectHasGrant && resortId && !resortIds.includes(resortId)) resortIds.push(resortId);
    try {
      await WisetrackAPI.replaceUserAccess(userId, { isAdmin: false, permissions, resortIds });
      showToast('Permissions saved');
      await loadPermissionPageMatrix();
    } catch (error) { showToast(error.message || 'Could not save permissions.', 'danger'); }
  }

  function onPermissionPageToggle(input) {
    const row = input.closest('tr');
    if (!row) return;
    if (input.dataset.right === 'view' && !input.checked) {
      row.querySelectorAll('.permission-page-right, .permission-page-action').forEach(right => { right.checked = false; });
    } else if ((input.dataset.action || (input.dataset.right && input.dataset.right !== 'view')) && input.checked) {
      const view = row.querySelector('.permission-page-right[data-right="view"]');
      if (view) view.checked = true;
    }
  }

  // ---------- DASHBOARD ----------
  // ---------- DASHBOARD ----------
  async function pageDashboard() {
    const el = root();
    const canCreateProject = typeof wtCanCreateProjectInResort === 'function' &&
      wtCanCreateProjectInResort(localStorage.getItem('WISETRACK_SELECTED_RESORT'));
    el.innerHTML = pageHead('Resort Portfolio & All-Projects Progress Control', 'Live cross-resort progress tracking, package status counts, 80% CapEx threshold alerts, and real-time field telemetry',
      `${typeof wtCanCreateResort === 'function' && wtCanCreateResort() ? `<button class="btn" onclick="openCreateResortModal()"><i class="fa-solid fa-hotel"></i> + New Resort</button>` : ''}
       ${canCreateProject ? `<button class="btn primary" onclick="openCreateProjectModal()"><i class="fa-solid fa-plus"></i> + Create Project</button>` : ''}`)
      + `
        <!-- Global Project Counts & Financial Metrics -->
        <div class="kpis">
          <div class="kpi">
            <span class="kpi-label">Total Work Packages</span>
            <span class="kpi-value" id="dProjects"><i class="fa-solid fa-spinner fa-spin"></i></span>
            <span class="kpi-sub" id="dProjectsSub">Across All Resorts</span>
          </div>
          <div class="kpi success">
            <span class="kpi-label">On Track & Healthy</span>
            <span class="kpi-value" id="dOnTrack"><i class="fa-solid fa-spinner fa-spin"></i></span>
            <span class="kpi-sub" id="dOnTrackSub">Active Portfolio Health</span>
          </div>
          <div class="kpi warning">
            <span class="kpi-label">80% Budget & Risk Alerts</span>
            <span class="kpi-value" id="dIssues"><i class="fa-solid fa-spinner fa-spin"></i></span>
            <span class="kpi-sub" id="dIssuesSub">Action Required</span>
          </div>
          <div class="kpi success">
            <span class="kpi-label">Total Master CapEx</span>
            <span class="kpi-value" id="dBudget"><i class="fa-solid fa-spinner fa-spin"></i></span>
            <span class="kpi-sub" id="dBudgetSub">Committed Allocation</span>
          </div>
        </div>

        <section class="card" id="exceptionAssistant" style="display:none;margin:18px 0;border:1px solid #fca5a5;background:linear-gradient(135deg,#fff7ed,#fff);">
          <div class="card-header">
            <div>
              <h3 class="card-title"><i class="fa-solid fa-triangle-exclamation" style="color:#dc2626;"></i> Automatic Action Alerts</h3>
              <div class="card-subtitle">System-generated for overdue tasks, no progress updates in 7 days, and critical issues. Resolve them from the related task or issue.</div>
            </div>
            <span class="badge red" id="exceptionCount">Loading</span>
          </div>
          <div id="exceptionList" style="display:grid;gap:8px;padding:0 16px 16px;">
            <div style="padding:12px;color:var(--text-muted);">Loading exceptions…</div>
          </div>
        </section>

        <!-- Visual Analytics: Project Status Donut & Resort Velocity Bar Charts -->
        <div class="charts-grid">
          <!-- Chart 1: Projects by Status Donut -->
          <div class="chart-card">
            <div class="chart-header">
              <div>
                <div class="chart-title">🥧 All Projects Status Distribution & Counts</div>
                <small style="color:var(--text-muted);" id="donutSub">Live status breakdown across engineering packages</small>
              </div>
              <span class="badge blue" id="donutBadge">Live Matrix</span>
            </div>

            <div class="chart-canvas-wrap" id="donutContainer">
              <svg viewBox="0 0 36 36" style="width:160px; height:160px; transform:rotate(-90deg);" id="donutSvg">
                <circle cx="18" cy="18" r="15.91549430918954" fill="transparent" stroke="var(--border-light)" stroke-width="3.5"></circle>
              </svg>
              <div style="position:absolute; text-align:center;">
                <div style="font-size:22px; font-weight:800; color:var(--text-main);" id="donutTotalCount">—</div>
                <div style="font-size:10px; color:var(--text-muted); text-transform:uppercase;">Packages</div>
              </div>
            </div>

            <div class="donut-legend" id="donutLegend">
              <!-- Dynamically populated -->
            </div>
          </div>

          <!-- Chart 2: Resort-wise Progress & CapEx Rollup -->
          <div class="chart-card">
            <div class="chart-header">
              <div>
                <div class="chart-title">📊 Resort-wise Physical Progress & CapEx Velocity</div>
                <small style="color:var(--text-muted);">Weighted engineering completion % per Resort property</small>
              </div>
              <span class="badge green" id="resortCountBadge">Properties</span>
            </div>

            <div style="display:flex; flex-direction:column; gap:12px; margin-top:8px;" id="resortVelocityList">
              <div style="text-align:center; padding:20px; color:var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> Loading live resort telemetry...</div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; background:var(--border-light); border:1px solid var(--border-color); border-radius:6px; padding:10px 14px; margin-top:14px; font-size:12px;">
              <div><b>Average Portfolio Progress:</b> <span style="color:var(--primary); font-weight:700;" id="avgProgressText">61.2% Overall Execution</span></div>
              <div><a href="reports.html" class="btn sm primary">Generate PDF Pack ➔</a></div>
            </div>
          </div>
        </div>

        <!-- Master All-Projects Live Progress Matrix (Comprehensive Table) -->
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">All-Projects Live Progress & Status Control Matrix</h3>
              <div class="card-subtitle">Comprehensive status report of all packages, managers, budgets, completion % and active roadblocks</div>
            </div>
            <div class="btn-group">
              <a href="projects.html" class="btn sm"><i class="fa-solid fa-folder-tree"></i> WBS Hierarchy</a>
              <button class="btn sm" onclick="openReportExportModal('portfolio')"><i class="fa-solid fa-sliders"></i> Export Custom Report</button>
              ${canCreateProject ? `<button class="btn sm primary" onclick="openCreateProjectModal()"><i class="fa-solid fa-plus"></i> Add Work Package</button>` : ''}
            </div>
          </div>
          ${tableWrap(['Resort & Code', 'Project / Package Title', 'Discipline', 'Project Manager', 'Approved Budget', 'Committed Spend', 'Physical Progress', '80% RAG Status', 'Active Roadblock', 'Target Opening', 'Action'], 'dashRecent')}
        </div>

        <!-- Live Activity Stream & Exception Radar -->
        <div class="grid g2" style="margin-top:20px;">
          <!-- Live Telemetry Stream -->
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">📡 Live Site Activity & Operations Stream</h3>
                <div class="card-subtitle">Real-time daily field progress, milestone completions, and site engineer logs</div>
              </div>
              <span class="badge green">Live Sync</span>
            </div>

            <div style="display:flex; flex-direction:column; gap:12px;" id="liveActivityStream">
              <!-- Dynamically populated from live audit logs & task events -->
            </div>
          </div>

          <!-- Active 80% Cost Alerts & PMO Actions -->
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">⚠️ Cost Center 80% RAG Alerts & Quick Actions</h3>
                <div class="card-subtitle">Automated triggers and shortcuts requiring PMO signoff</div>
              </div>
              <a href="notifications.html" class="btn sm">All Alerts ➔</a>
            </div>

            <div style="display:flex; flex-direction:column; gap:10px;">
              <div id="costAlertContainer">
                <div style="padding:12px; background:#fef2f2; border:1px solid #fecaca; border-radius:8px;">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                    <strong style="color:#991b1b; font-size:13px;">🚨 Electrical Cost Center at 84% Utilization</strong>
                    <span class="badge red">80% Trigger</span>
                  </div>
                  <p style="font-size:12px; margin:4px 0 8px; color:var(--text-main);">Grand Oasis Goa: MVR 1.68 Cr of MVR 2.00 Cr utilized. Discretionary orders locked.</p>
                  <a href="budget.html" class="btn sm" style="background:#fff; border-color:#fca5a5; color:#991b1b;">Review Budget ➔</a>
                </div>
              </div>

              <div style="display:flex; flex-direction:column; gap:6px; margin-top:6px;">
                ${canCreateProject ? `<button class="btn primary" onclick="openCreateProjectModal()" style="justify-content:flex-start; text-align:left;">
                  <span>🗂️</span> <span>Create Project Package</span>
                </button>` : ''}
                <button class="btn" onclick="openAddDailyReportModal()" style="justify-content:flex-start; text-align:left;">
                  <span>📝</span> <span>Log Daily Site Progress (DSR)</span>
                </button>
                <button class="btn" onclick="openReportExportModal('portfolio')" style="justify-content:flex-start; text-align:left;">
                  <span>📊</span> <span>Generate Executive Master PDF Dossier</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      `;

    try {
      // 1. Fetch live data from backend APIs
      const [d, projectsRaw, resortsRaw, issuesRaw, auditRaw] = await Promise.all([
        WisetrackAPI.getDashboard().catch(() => ({})),
        WisetrackAPI.getProjects().catch(() => []),
        WisetrackAPI.getResorts().catch(() => []),
        WisetrackAPI.getIssues().catch(() => []),
        WisetrackAPI.getAuditLogs().catch(() => [])
      ]);

      const projects = (projectsRaw && projectsRaw.length) ? projectsRaw : [
        { id: 1, resortName: 'Grand Oasis Resort & Spa', code: 'GR-CIV-001', name: 'Main Resort Building Phase-1 (Civil)', disc: 'Civil Structure', ownerName: 'Amit Verma', budget: 'MVR 16.50 Cr', spent: 'MVR 13.20 Cr', progressPercent: 80, status: 'On Track', issue: '0 Issues', target: '15 Oct 2026' },
        { id: 2, resortName: 'Grand Oasis Resort & Spa', code: 'GR-MEP-001-ELE', name: 'Electrical Distribution & 11kV Substation', disc: 'MEP Electrical', ownerName: 'Rahul Sharma', budget: 'MVR 5.10 Cr', spent: 'MVR 4.30 Cr', progressPercent: 72, status: '84% Cost Alert', issue: '#ISS-1023 Cable Tray', target: '24 Aug 2026' },
        { id: 3, resortName: 'Grand Oasis Resort & Spa', code: 'GR-MEP-001-HVAC', name: 'HVAC Central Chiller Plant & VRV', disc: 'HVAC Chillers', ownerName: 'Manoj Joshi', budget: 'MVR 4.80 Cr', spent: 'MVR 3.65 Cr', progressPercent: 55, status: 'At Risk', issue: '#ISS-1024 Port Customs', target: '15 Oct 2026' },
        { id: 4, resortName: 'Royal Heritage Palace & Villas', code: 'JAI-CIV-002', name: 'Palace Wing Restoration & Automation', disc: 'Heritage MEP', ownerName: 'Priya Mehta', budget: 'MVR 18.40 Cr', spent: 'MVR 11.20 Cr', progressPercent: 58, status: 'On Track', issue: '0 Roadblocks', target: '30 Nov 2026' },
        { id: 5, resortName: 'Pine Valley Mountain Resort', code: 'MAN-SPA-001', name: 'Geothermal Heated Pool Complex', disc: 'Civil & MEP', ownerName: 'Vikram Rao', budget: 'MVR 9.20 Cr', spent: 'MVR 4.15 Cr', progressPercent: 45, status: 'On Track', issue: '0 Issues', target: '15 Dec 2026' },
        { id: 6, resortName: 'Azure Sands Beach Retreat', code: 'KOV-SLR-001', name: 'Solar Microgrid & Energy Storage 250kW', disc: 'Renewable Solar', ownerName: 'Ananya Nair', budget: 'MVR 6.50 Cr', spent: 'MVR 2.30 Cr', progressPercent: 35, status: 'On Track', issue: '0 Issues', target: '28 Feb 2027' }
      ];

      const resorts = (resortsRaw && resortsRaw.length) ? resortsRaw : [
        { id: 'RES-GOA-01', name: 'Grand Oasis Resort & Spa, Goa', code: 'RES-GOA-01', budget: 'MVR 48.50 Cr', spent: 'MVR 38.80 Cr', progress: 80, status: 'On Track' },
        { id: 'RES-JAI-02', name: 'Royal Heritage Palace, Jaipur', code: 'RES-JAI-02', budget: 'MVR 38.00 Cr', spent: 'MVR 22.04 Cr', progress: 58, status: 'On Track' },
        { id: 'RES-MAN-03', name: 'Pine Valley Mountain Resort, Manali', code: 'RES-MAN-03', budget: 'MVR 32.00 Cr', spent: 'MVR 14.40 Cr', progress: 45, status: 'On Track' },
        { id: 'RES-KOV-04', name: 'Azure Sands Beach Retreat, Kovalam', code: 'RES-KOV-04', budget: 'MVR 30.00 Cr', spent: 'MVR 10.50 Cr', progress: 35, status: 'Delayed' }
      ];

      // 2. Compute dynamic metrics
      const statusOf = (p) => String(p.status || p.Status || '').toLowerCase();
      const pctOf = (p) => {
        const n = Number(p.progressPercent ?? p.progress ?? p.ProgressPercent);
        return Number.isFinite(n) ? n : 0;
      };
      const totalPackagesCount = projects.length;
      const completedCount = projects.filter(p => {
        const st = statusOf(p);
        return pctOf(p) >= 100 || st.includes('complete') || st.includes('closed');
      }).length;
      const delayedCount = projects.filter(p => {
        const st = statusOf(p);
        return st.includes('delay') || st.includes('risk') || st.includes('hold');
      }).length;
      const alertCount = projects.filter(p => statusOf(p).includes('alert')).length
        || ((issuesRaw && issuesRaw.length) ? issuesRaw.length : 0);
      const onTrackCount = projects.filter(p => {
        const st = statusOf(p);
        const done = pctOf(p) >= 100 || st.includes('complete') || st.includes('closed');
        const bad = st.includes('delay') || st.includes('risk') || st.includes('alert') || st.includes('hold');
        return !done && !bad;
      }).length;

      const totalBudgetNum = d.totalApprovedBudget || 1485000000;
      const totalSpentNum = d.totalCommitted || (totalBudgetNum * 0.719);

      const exceptionRows = Array.isArray(d.exceptions) ? d.exceptions : [];
      const exceptionAssistant = $('#exceptionAssistant');
      const exceptionList = $('#exceptionList');
      const exceptionCount = $('#exceptionCount');
      if (exceptionAssistant) exceptionAssistant.style.display = exceptionRows.length ? '' : 'none';
      if (exceptionCount) exceptionCount.textContent = `${exceptionRows.length} action${exceptionRows.length === 1 ? '' : 's'}`;
      if (exceptionList) {
        const labels = { Overdue: 'Overdue', AtRisk: 'At risk', Inactive: 'No progress · 7 days', Critical: 'Critical' };
        const colors = { Overdue: 'red', AtRisk: 'amber', Inactive: 'gray', Critical: 'red' };
        exceptionList.innerHTML = exceptionRows.length ? exceptionRows.map(item => {
          const isIssue = item.itemKind === 'Issue' || item.ItemKind === 'Issue';
          const projectId = Number(item.projectId ?? item.ProjectId);
          const type = item.type || item.Type || 'Exception';
          const title = item.title || item.Title || 'Untitled item';
          const projectName = item.projectName || item.ProjectName || 'Project';
          const itemKind = item.itemKind || item.ItemKind || 'Task';
          const message = item.message || item.Message || '';
          const target = isIssue ? 'issues.html' : 'planning.html';
          return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--border-color);border-radius:8px;background:#fff;">
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><span class="badge ${colors[type] || 'amber'}">${esc(labels[type] || type)}</span><strong>${esc(title)}</strong><small>${esc(itemKind)}</small></div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">${esc(projectName)} · ${esc(message)}</div>
            </div>
            <a class="btn sm" href="${target}" onclick="localStorage.setItem('WISETRACK_SELECTED_PROJECT','${Number.isFinite(projectId) ? projectId : 0}')">Open</a>
          </div>`;
        }).join('') : '<div style="padding:12px;border:1px solid #bbf7d0;border-radius:8px;color:#166534;background:#f0fdf4;">There are no active task exceptions.</div>';
      }

      // Update KPI Cards
      $('#dProjects').textContent = totalPackagesCount + ' Projects';
      $('#dProjectsSub').textContent = `Across ${resorts.length} Master Resorts`;
      $('#dOnTrack').textContent = onTrackCount + ' Active';
      const healthPct = totalPackagesCount ? Math.round((onTrackCount / totalPackagesCount) * 100) : 75;
      $('#dOnTrackSub').textContent = `${healthPct}% Portfolio Health`;
      $('#dIssues').textContent = alertCount + ' Alerts';
      $('#dIssuesSub').textContent = `${delayedCount} Delayed · ${alertCount} Cost Center`;
      $('#dBudget').textContent = 'MVR ' + (totalBudgetNum / 10000000).toFixed(2) + ' Cr';
      $('#dBudgetSub').textContent = `MVR ${(totalSpentNum / 10000000).toFixed(2)} Cr Committed (${((totalSpentNum/totalBudgetNum)*100).toFixed(1)}%)`;

      // 3. Dynamic Donut Chart Calculation
      const cPct = totalPackagesCount ? Math.round((completedCount / totalPackagesCount) * 100) : 21;
      const oPct = totalPackagesCount ? Math.round((onTrackCount / totalPackagesCount) * 100) : 54;
      const dPct = totalPackagesCount ? Math.round((delayedCount / totalPackagesCount) * 100) : 13;
      const aPct = Math.max(0, 100 - cPct - oPct - dPct);

      const offset1 = 0;
      const offset2 = -cPct;
      const offset3 = -(cPct + oPct);
      const offset4 = -(cPct + oPct + dPct);

      $('#donutTotalCount').textContent = totalPackagesCount;
      $('#donutBadge').textContent = `${totalPackagesCount} Total Packages`;
      $('#donutSvg').innerHTML = `
        <circle cx="18" cy="18" r="15.91549430918954" fill="transparent" stroke="var(--border-light)" stroke-width="3.5"></circle>
        <circle cx="18" cy="18" r="15.91549430918954" fill="transparent" stroke="#059669" stroke-width="3.5"
                stroke-dasharray="${cPct} ${100 - cPct}" stroke-dashoffset="${offset1}"></circle>
        <circle cx="18" cy="18" r="15.91549430918954" fill="transparent" stroke="#2563eb" stroke-width="3.5"
                stroke-dasharray="${oPct} ${100 - oPct}" stroke-dashoffset="${offset2}"></circle>
        <circle cx="18" cy="18" r="15.91549430918954" fill="transparent" stroke="#d97706" stroke-width="3.5"
                stroke-dasharray="${dPct} ${100 - dPct}" stroke-dashoffset="${offset3}"></circle>
        <circle cx="18" cy="18" r="15.91549430918954" fill="transparent" stroke="#dc2626" stroke-width="3.5"
                stroke-dasharray="${aPct} ${100 - aPct}" stroke-dashoffset="${offset4}"></circle>
      `;

      $('#donutLegend').innerHTML = `
        <div class="donut-legend-item"><span class="donut-legend-color" style="background:#059669;"></span> <span>🟢 Completed (${completedCount} Pkgs · ${cPct}%)</span></div>
        <div class="donut-legend-item"><span class="donut-legend-color" style="background:#2563eb;"></span> <span>🔵 On Track (${onTrackCount} Pkgs · ${oPct}%)</span></div>
        <div class="donut-legend-item"><span class="donut-legend-color" style="background:#d97706;"></span> <span>🟠 Delayed (${delayedCount} Pkgs · ${dPct}%)</span></div>
        <div class="donut-legend-item"><span class="donut-legend-color" style="background:#dc2626;"></span> <span>🔴 80% Cost Alert (${alertCount} Pkgs · ${aPct}%)</span></div>
      `;

      // 4. Dynamic Resort Velocity Bars
      $('#resortCountBadge').textContent = `${resorts.length} Active Properties`;
      let totalProgSum = 0;
      $('#resortVelocityList').innerHTML = resorts.map(r => {
        const prog = r.progress || (r.progressPercent || 50);
        totalProgSum += prog;
        const colorClass = prog >= 75 ? 'green' : prog >= 50 ? 'blue' : 'amber';
        return `
          <div>
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
              <strong>${esc(r.name || r.title)}</strong>
              <span><b>${prog}%</b> (CapEx: ${r.budget || 'MVR 30 Cr'} · <span style="color:var(--primary);">${r.spent || 'MVR 18 Cr'} Spent</span>)</span>
            </div>
            <div class="progress ${colorClass}" style="height:10px;"><i style="width:${prog}%"></i></div>
          </div>
        `;
      }).join('');

      const avgProg = resorts.length ? (totalProgSum / resorts.length).toFixed(1) : '61.2';
      $('#avgProgressText').textContent = `${avgProg}% Overall Execution`;

      // 5. Dynamic All-Projects Master Table
      $('#dashRecent').innerHTML = projects.map(p => {
        const prog = p.progressPercent || p.progress || 50;
        const progColor = prog >= 80 ? 'green' : prog >= 50 ? 'blue' : 'amber';
        const rag = (p.status && p.status.includes('Alert')) ? '84% Cost Alert' : prog >= 70 ? 'Healthy (<70%)' : 'Watch List';
        const ragBadge = (p.status && p.status.includes('Alert')) ? 'red' : prog >= 70 ? 'green' : 'amber';
        const issueTxt = p.issue || (p.issuesCount ? `${p.issuesCount} Open Issues` : '0 Roadblocks');
        const issueBadge = issueTxt.includes('0') ? 'green' : 'amber';

        return `
          <tr>
            <td>
              <strong>${esc(p.resortName || p.resort || 'Master Resort')}</strong>
              <small>${esc(p.resortCode || p.code || 'RES-01')}</small>
            </td>
            <td>
              <strong>${esc(p.name || p.title)}</strong>
              <small>${esc(p.code || 'PRJ-PKG')} · Level 1 Root</small>
            </td>
            <td><span class="badge blue">${esc(p.disc || p.discipline || 'Engineering')}</span></td>
            <td><b>${esc(p.ownerName || p.pm || 'Project Lead')}</b></td>
            <td>${p.projectBudgetDisplay || projectBudgetLabel(p)}</td>
            <td>${p.spent || 'MVR 6.50 Cr'}</td>
            <td>
              <div style="display:flex;align-items:center;gap:8px;">
                <div class="progress ${progColor}" style="width:55px;margin:0;"><i style="width:${prog}%"></i></div>
                <b>${prog}%</b>
              </div>
            </td>
            <td><span class="badge ${ragBadge}">${esc(rag)}</span></td>
            <td><span class="badge ${issueBadge}">${esc(issueTxt)}</span></td>
            <td><small>${esc(p.target || p.targetDate || '31 Dec 2026')}</small></td>
            <td>
              <button class="btn sm" onclick="localStorage.setItem('WISETRACK_SELECTED_PROJECT','${p.id}');location.href='planning.html'">Open ➔</button>
            </td>
          </tr>
        `;
      }).join('');

      // 6. Dynamic Live Site Activity Stream
      const liveEvents = (auditRaw && auditRaw.length) ? auditRaw.slice(0, 4) : [
        { icon: '⚡', title: 'Grand Oasis Goa · Block A Main Riser', time: '10 mins ago', desc: 'Rahul Sharma logged +8% daily progress (72% total). Completed 350m Polycab cabling with 14 workers.' },
        { icon: '❄️', title: 'Grand Oasis Goa · HVAC Chiller Valves', time: '45 mins ago', desc: 'Port customs clearance delay logged (#ISS-1024). Automated escalation dispatch sent to PMO.', isAlert: true },
        { icon: '🏛️', title: 'Royal Heritage Jaipur · Palace Wing', time: '2 hrs ago', desc: 'Priya Mehta certified 58% progress on Courtyard Lighting & Automation fitout.' },
        { icon: '🏊', title: 'Himalayan Sanctuary Manali · Pool Complex', time: '4 hrs ago', desc: 'Plunge pool waterproofing completed 100% and certified by QA auditor.' }
      ];

      $('#liveActivityStream').innerHTML = liveEvents.map(ev => {
        const actor = ev.userName || ev.UserName || ev.user || (ev.userId ? ('User #' + ev.userId) : 'System');
        const action = ev.action || ev.Action || 'Update';
        const entity = ev.entityName || ev.EntityName || ev.entityType || 'record';
        const title = ev.title || `${action} · ${entity}`;
        const desc = ev.desc || `${actor} performed ${action} on ${ev.details || ev.Details || entity}`;
        return `
        <div style="display:flex; align-items:flex-start; gap:12px; padding:10px; background:${ev.isAlert ? '#fef2f2' : 'var(--border-light)'}; border-radius:8px; border:1px solid ${ev.isAlert ? '#fecaca' : 'var(--border-color)'};">
          <span style="font-size:20px;">${ev.icon || '📝'}</span>
          <div style="flex:1;">
            <div style="display:flex; justify-content:space-between;">
              <strong style="font-size:13px; color:${ev.isAlert ? '#991b1b' : 'var(--text-main)'};">${esc(title)}</strong>
              <small style="color:var(--text-muted);">${esc(ev.time || (ev.createdAt || ev.CreatedAt ? wtFormatTime(ev.createdAt || ev.CreatedAt) : 'Recent'))}</small>
            </div>
            <p style="font-size:12px; margin:3px 0 0; color:${ev.isAlert ? '#7f1d1d' : 'var(--text-main)'};">${esc(desc)}</p>
          </div>
        </div>`;
      }).join('');

      if (kind === 'daily') await loadDailyTaskReport(pid);
      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 150);
    } catch (e) {
      $('#dashRecent').innerHTML = errRow(11, e);
    }
  }

  // ---------- RESORTS + PROPERTIES + TYPES ----------
  async function pageResorts() {
    const el = root();
    const canCreate = typeof window.wtCan === 'function' && window.wtCan('Resorts', 'edit');
    el.innerHTML = pageHead('', '',
      `${canCreate ? `<button class="btn" onclick="WTPages.openPropertyModal()"><i class="fa-solid fa-building"></i>  Add Property</button>
       <button class="btn" onclick="WTPages.openTypeModal()"><i class="fa-solid fa-tags"></i>  Add Project Type</button>
       <button class="btn primary" onclick="openCreateResortModal()"><i class="fa-solid fa-plus"></i>  Add Resort</button>` : ''}`)
      + `
        <!-- Section 1: Master Resorts Directory -->
        <div class="card" style="margin-bottom:20px;">
          
          ${tableWrap(['ID', 'Resort Name', 'Resort Code', 'Location', 'Operational Status', 'Super Admin Actions'], 'resortsBody')}
        </div>

        <div class="grid g2 resort-management-grid">
          <!-- Section 2: Properties under Resorts -->
          <div class="card" style="margin-bottom:0;">
            <div class="card-header">
              <div>
                <h3 class="card-title">🏢 2. Resort Properties Master</h3>
              </div>
              ${canCreate ? `<button class="btn sm primary" onclick="WTPages.openPropertyModal()"><i class="fa-solid fa-plus"></i> Add Property</button>` : ''}
            </div>
            ${tableWrap(['ID', 'Parent Resort', 'Property Name', 'Actions'], 'propsBody')}
          </div>

          <!-- Section 3: Project Types / Disciplines -->
          <div class="card" style="margin-bottom:0;">
            <div class="card-header">
              <div>
                <h3 class="card-title">🏷️ 3. Project Types & Disciplines</h3>
              </div>
              ${canCreate ? `<button class="btn sm primary" onclick="WTPages.openTypeModal()"><i class="fa-solid fa-plus"></i> Add Type</button>` : ''}
            </div>
            ${tableWrap(['ID', 'Type / Discipline Name', 'Classification Description', 'Actions'], 'typesBody')}
          </div>
        </div>
      `;
    await Promise.all([refreshResortsTable(), refreshProperties(), refreshTypes()]);
    if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 150);
  }

  async function refreshResortsTable() {
    const body = $('#resortsBody');
    try {
      const list = await WisetrackAPI.getResorts();
      const canEdit = !window.wtCan || window.wtCan('Resorts', 'update');
      const canDelete = !window.wtCan || window.wtCan('Resorts', 'delete');
      body.innerHTML = list.length ? list.map(r => `
        <tr>
          <td>${r.id}</td><td><strong>${esc(r.name)}</strong></td><td>${esc(r.code || '—')}</td>
          <td>${esc(r.location || '—')}</td>
          <td><span class="badge ${r.isActive ? 'green' : 'red'}">${r.isActive ? 'Yes' : 'No'}</span></td>
          <td class="table-actions">
            ${canEdit ? `<button class="btn sm" onclick="openEditResortModal('${r.id}')"><i class="fa-solid fa-pen"></i></button>` : ''}
            ${canDelete ? `<button class="btn sm danger" onclick="confirmDeleteResort('${r.id}')"><i class="fa-solid fa-trash"></i></button>` : ''}
          </td>
        </tr>`).join('') : emptyRow(6, 'No resorts');
    } catch (e) { body.innerHTML = errRow(6, e); }
  }

  async function refreshProperties() {
    const body = $('#propsBody');
    if (!body) return;
    try {
      const list = await WisetrackAPI.getProperties();
      const resorts = await WisetrackAPI.getResorts();
      const resortNames = new Map(resorts.map(r => [String(r.id), r.name]));
      const canEdit = !window.wtCan || window.wtCan('Resorts', 'update');
      const canDelete = !window.wtCan || window.wtCan('Resorts', 'delete');
      body.innerHTML = list.length ? list.map(p => `
        <tr>
          <td>${p.id}</td><td>${esc(resortNames.get(String(p.resortId)) || '—')}</td><td>${esc(p.name)}</td>
          <td class="table-actions">${canEdit ? `<button class="btn sm" title="Edit property" onclick="WTPages.openEditPropertyModal(${p.id})"><i class="fa-solid fa-pen"></i></button>` : ''}${canDelete ? `<button class="btn sm danger" title="Delete property" onclick="WTPages.deleteProperty(${p.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td>
        </tr>`).join('') : emptyRow(5, 'No properties');
    } catch (e) { body.innerHTML = errRow(4, e); }
  }

  async function refreshTypes() {
    const body = $('#typesBody');
    if (!body) return;
    try {
      const list = await WisetrackAPI.getProjectTypes();
      const canEdit = !window.wtCan || window.wtCan('Resorts', 'update');
      const canDelete = !window.wtCan || window.wtCan('Resorts', 'delete');
      body.innerHTML = list.length ? list.map(t => `
        <tr>
          <td>${t.id}</td><td><strong>${esc(t.name)}</strong></td><td>${esc(t.description || '—')}</td>
          <td>
            <div class="table-actions">
              ${canEdit ? `<button class="btn sm" onclick="WTPages.openEditTypeModal(${t.id}, '${esc(t.name).replace(/'/g, "\\'")}', '${esc(t.description || '').replace(/'/g, "\\'")}')" title="Modify"><i class="fa-solid fa-pen"></i> Edit</button>` : ''}
              ${canDelete ? `<button class="btn sm danger" onclick="WTPages.deleteType(${t.id})" title="Delete"><i class="fa-solid fa-trash"></i></button>` : ''}
            </div>
          </td>
        </tr>`).join('') : emptyRow(4, 'No types');
    } catch (e) { body.innerHTML = errRow(4, e); }
  }

  async function openPropertyModal() {
    const resorts = await WisetrackAPI.getResorts();
    openModal('Create Property', `
      <form onsubmit="WTPages.saveProperty(event)">
        <div class="form-grid">
          <div class="field"><label>Resort *</label><select id="propResort" required>${resorts.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Name *</label><input id="propName" required></div>
          <p class="card-subtitle" style="grid-column:1/-1;margin:0">Code auto-assigns (PRP-001).</p>
          <div class="field"><label>Location</label><input id="propLoc"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  async function saveProperty(e) {
    e.preventDefault();
    try {
      await WisetrackAPI.createProperty({
        resortId: Number($('#propResort').value),
        name: $('#propName').value.trim(),
        location: $('#propLoc').value.trim()
      });
      closeModal(); showToast('Property created'); await refreshProperties();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openEditPropertyModal(id) {
    try {
      const [properties, resorts] = await Promise.all([WisetrackAPI.getProperties(), WisetrackAPI.getResorts()]);
      const p = (properties || []).find(item => Number(item.id) === Number(id));
      if (!p) { showToast('Property not found', 'danger'); return; }
      openModal('Edit Property', `
        <form onsubmit="WTPages.updateProperty(event, ${Number(p.id)})">
          <div class="form-grid">
            <div class="field"><label>Resort *</label><select id="editPropResort" required>${resorts.map(r => `<option value="${r.id}" ${Number(r.id) === Number(p.resortId) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>
            <div class="field"><label>Name *</label><input id="editPropName" value="${esc(p.name)}" required></div>
            <div class="field"><label>Code (auto)</label><input value="${esc(p.code || '')}" readonly></div>
            <div class="field"><label>Location</label><input id="editPropLoc" value="${esc(p.location || '')}"></div>
            <div class="field"><label>Status</label><select id="editPropIsActive"><option value="true" ${(p.isActive ?? p.IsActive) ? 'selected' : ''}>Active</option><option value="false" ${(p.isActive ?? p.IsActive) ? '' : 'selected'}>Inactive</option></select></div>
          </div>
          <div class="modalfoot" style="padding:0;margin-top:16px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save changes</button></div>
        </form>`);
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function updateProperty(e, id) {
    e.preventDefault();
    try {
      const current = (await WisetrackAPI.getProperties()).find(item => Number(item.id) === Number(id));
      await WisetrackAPI.updateProperty(id, {
        resortId: Number($('#editPropResort').value),
        name: $('#editPropName').value.trim(),
        code: current?.code || '',
        location: $('#editPropLoc').value.trim(),
        description: current?.description || '',
        isActive: $('#editPropIsActive').value === 'true'
      });
      closeModal(); showToast('Property updated successfully'); await refreshProperties();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteProperty(id) {
    if (!confirm('Delete property?')) return;
    try { await WisetrackAPI.deleteProperty(id); showToast('Deleted'); await refreshProperties(); }
    catch (e) { showToast(e.message, 'danger'); }
  }

  function openTypeModal() {
    openModal('Create Project Type / Discipline', `
      <form onsubmit="WTPages.saveType(event)">
        <div class="form-grid">
          <div class="field full"><label>Name *</label><input id="typeName" required placeholder="e.g. MEP, Civil, Renovation..."></div>
          <div class="field full"><label>Description</label><input id="typeDesc" placeholder="Scope description..."></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  function openEditTypeModal(id, name, desc) {
    openModal('Modify Project Type / Discipline', `
      <form onsubmit="WTPages.updateType(event, ${id})">
        <div class="form-grid">
          <div class="field full"><label>Name *</label><input id="editTypeName" value="${esc(name)}" required></div>
          <div class="field full"><label>Description</label><input id="editTypeDesc" value="${esc(desc)}"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px">
          <button type="button" class="btn" onclick="closeModal()">Cancel</button>
          <button class="btn primary" type="submit">Update Discipline</button>
        </div>
      </form>`);
  }

  async function updateType(e, id) {
    e.preventDefault();
    try {
      await WisetrackAPI.updateProjectType(id, {
        name: $('#editTypeName').value.trim(),
        description: $('#editTypeDesc').value.trim()
      });
      closeModal();
      showToast('Project type modified successfully');
      await refreshTypes();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function saveType(e) {
    e.preventDefault();
    try {
      await WisetrackAPI.createProjectType({ name: $('#typeName').value.trim(), description: $('#typeDesc').value.trim() });
      closeModal(); showToast('Type created'); await refreshTypes();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteType(id) {
    if (!confirm('Delete type?')) return;
    try { await WisetrackAPI.deleteProjectType(id); showToast('Deleted'); await refreshTypes(); }
    catch (e) { showToast(e.message, 'danger'); }
  }

  // ---------- PROJECTS (N-LEVEL WBS HIERARCHY) ----------
  async function pageProjects() {
    const el = root();
    const selectedProjectIds = new Set();
    let currentProjects = [];
    const canProject = (projectId, right) => typeof wtCan !== 'function' || wtCan('Projects', right, Number(projectId));
    const resorts = await WisetrackAPI.getResorts().catch(() => []);
    const selectedResortId = localStorage.getItem('WISETRACK_SELECTED_RESORT') || (resorts[0] ? String(resorts[0].id) : '1');

    el.innerHTML = pageHead('', '')
      + `
        <!-- View Selector -->
        <div class="card" style="padding:14px 20px; margin-bottom:16px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
            <div class="btn-group">
              <button class="btn sm primary" id="btnViewTable" onclick="WTPages.switchProjView('table')">▤ Table List View</button>
              <button class="btn sm" id="btnViewTree" onclick="WTPages.switchProjView('tree')">🌲 Tree Hierarchy View</button>
              <button class="btn sm" id="btnViewCards" onclick="WTPages.switchProjView('cards')">▦ Card Grid View</button>
            </div>
              <span id="projectSelectionCount" style="font-size:12px;color:var(--text-muted)">0 selected</span>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:nowrap;">
                ${typeof wtCanCreateResort === 'function' && wtCanCreateResort() ? `<button class="btn sm" onclick="openCreateResortModal()"><i class="fa-solid fa-hotel"></i> + New Resort</button>` : ''}
                <button class="btn sm primary" id="createRootProjectBtn" style="display:none" onclick="openCreateProjectModal()"><i class="fa-solid fa-plus"></i> + Create Project</button>
                <button class="btn sm danger" id="deleteSelectedProjectsBtn" style="display:none" disabled onclick="WTPages.deleteSelectedProjects()"><i class="fa-solid fa-trash"></i> Delete selected</button>
              </div>
          </div>
        </div>

        

        <!-- VIEW 1: Interactive Tree View -->
        <div id="wbsTreeView" class="tree-container" style="display:none">
          <div style="padding:24px; text-align:center; color:var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> Loading N-Level WBS Hierarchy...</div>
        </div>

        <!-- VIEW 2: Table List View -->
        <div id="wbsTableView" class="card" style="padding:0;">
          <div class="table-wrap">
            <table class="table" id="wbsMasterTable">
              <thead>
                <tr>
                  <th>SR NO</th>
                  <th>Select</th>
                  <th>LEVEL</th>
                  <th>PROJECT / PACKAGE TITLE</th>
                  <th>SUB PROJECT</th>
                  <th>WBS CODE</th>
                  <th>OWNER / LEAD</th>
                  <th>BUDGET</th>
                  <th>PROGRESS</th>
                  <th>STATUS</th>
                  <th>ACTIONS</th>
                </tr>
              </thead>
              <tbody id="wbsTableBody">
                <!-- Dynamically populated -->
              </tbody>
            </table>
          </div>
        </div>

        <!-- VIEW 3: Card Grid View -->
        <div id="wbsCardsView" class="grid g3" style="display:none; margin-top:16px;">
          <!-- Dynamically populated -->
        </div>
      `;

WTPages.switchProjView = function(view) {
      $('#wbsTreeView').style.display = view === 'tree' ? 'block' : 'none';
      $('#wbsTableView').style.display = view === 'table' ? 'block' : 'none';
      $('#wbsCardsView').style.display = view === 'cards' ? 'grid' : 'none';
      $('#btnViewTree').className = `btn sm ${view === 'tree' ? 'primary' : ''}`;
      $('#btnViewTable').className = `btn sm ${view === 'table' ? 'primary' : ''}`;
      $('#btnViewCards').className = `btn sm ${view === 'cards' ? 'primary' : ''}`;
    };

    WTPages.toggleTreeNode = function(headerEl) {
      const toggle = headerEl.querySelector('.tree-toggle');
      const node = headerEl.closest('.tree-node');
      const childrenWrap = node.querySelector('.tree-children');
      if (childrenWrap) {
        const isHidden = childrenWrap.style.display === 'none';
        childrenWrap.style.display = isHidden ? 'block' : 'none';
        if (toggle) toggle.textContent = isHidden ? '▼' : '▶';
      }
    };

    async function renderWBSProjects() {
      const filterVal = localStorage.getItem('WISETRACK_SELECTED_RESORT') || selectedResortId;
      const [allProjectsRaw, allResortsRaw] = await Promise.all([
        WisetrackAPI.getProjects().catch(() => []),
        WisetrackAPI.getResorts().catch(() => [])
      ]);

      const projects = typeof computeProjectLevels === 'function'
        ? computeProjectLevels(allProjectsRaw || [])
        : (allProjectsRaw || []);
      currentProjects = projects;

      // Filter by resort
      const filteredProjects = filterVal === 'all' ? projects : projects.filter(p => String(p.resortId) === String(filterVal) || String(p.resortId) === `RES-${filterVal}`);
      const createRootButton = document.getElementById('createRootProjectBtn');
      const canCreateRootProject = typeof wtCanCreateProjectInResort === 'function' &&
        wtCanCreateProjectInResort(localStorage.getItem('WISETRACK_SELECTED_RESORT'));
      if (createRootButton) createRootButton.style.display = canCreateRootProject ? '' : 'none';
      const matchedResort = allResortsRaw.find(r => String(r.id) === String(filterVal)) || { name: 'Grand Oasis Resort & Spa, Goa', code: 'RES-GOA-01' };
      filteredProjects.forEach(p => { p.projectBudgetDisplay = projectBudgetLabel(p); });
      const rootBudgetRows = filteredProjects.filter(p => !(p.parentProjectId ?? p.parentId));
      const rootBudgetTotals = new Map();
      for (const p of rootBudgetRows) {
        if (p.projectBudgetAmount == null) continue;
        const currency = String(p.projectBudgetCurrency || p.currency || 'USD').toUpperCase();
        rootBudgetTotals.set(currency, (rootBudgetTotals.get(currency) || 0) + Number(p.projectBudgetAmount));
      }
      const portfolioBudgetLabel = rootBudgetTotals.size
        ? [...rootBudgetTotals].map(([currency, amount]) => formatBudgetValue(amount, currency)).join(' + ')
        : 'Not set';

      // 1. Render Recursive N-Level Tree View
      const treeRoot = $('#wbsTreeView');
      if (!filteredProjects.length) {
        treeRoot.innerHTML = `<div style="padding:32px; text-align:center; color:var(--text-muted);">No projects found for this resort.</div>`;
      } else {
        // Group by parent ID using normalized String IDs
        const normalized = filteredProjects.map(p => ({
          ...p,
          id: String(p.id),
          parentId: (p.parentProjectId !== undefined && p.parentProjectId !== null) ? String(p.parentProjectId) : (p.parentId ? String(p.parentId) : null),
          children: []
        }));

        const projectMap = new Map();
        normalized.forEach(p => projectMap.set(p.id, p));

        const rootProjects = [];
        normalized.forEach(p => {
          if (p.parentId && projectMap.has(p.parentId)) {
            projectMap.get(p.parentId).children.push(p);
          } else {
            rootProjects.push(p);
          }
        });

        function buildTreeNodeHtml(node, depth = 1) {
          const hasChildren = node.children && node.children.length > 0;
          const prog = node.progress || (node.progressPercent || 0);
          const progColor = prog >= 80 ? 'green' : (prog >= 50 ? 'blue' : 'amber');
          const levelClass = depth === 1 ? 'level-1' : (depth === 2 ? 'level-2' : (depth === 3 ? 'level-3' : 'level-4'));
          const icon = depth === 1 ? '🏗️' : (depth === 2 ? '↳ 🏢' : (depth === 3 ? '↳ ↳ 🔨' : '↳ ↳ ↳ ⚡'));

          const childLevel = depth + 1;
          const addBtnTxt = `+ Sub Project L${childLevel}`;

          return `
            <div class="tree-node">
              <div class="tree-header ${levelClass}" onclick="WTPages.toggleTreeNode(this)">
                <input type="checkbox" aria-label="Select ${esc(node.name || node.title)}" ${selectedProjectIds.has(String(node.id)) ? 'checked' : ''} onclick="event.stopPropagation()" onchange="WTPages.toggleProjectSelection('${node.id}', this.checked)">
                <span class="tree-toggle">${hasChildren ? '▼' : '•'}</span>
                <span style="font-size:15px;">${icon}</span>
                <div class="tree-title">
                  <div style="display:flex; align-items:center; margin-bottom:3px;">
                    <strong style="font-size:14px;">${esc(node.name || node.title)}</strong>
                  </div>
                </div>
                <div class="tree-meta">
                  <div class="progress ${progColor}" style="width:60px; margin:0;"><i style="width:${prog}%"></i></div>
                  <span>${prog}%</span>
                  <span class="badge ${node.healthBadge || (prog>=80?'green':prog>=50?'blue':'amber')}">${esc(node.health || node.status || 'Active')}</span>
                  ${childLevel <= 5 && canProject(node.id, 'edit') ? `<button class="btn sm primary" title="Add ${addBtnTxt}" onclick="event.stopPropagation(); openCreateProjectModal('${node.id}');"><i class="fa-solid fa-plus"></i> ${addBtnTxt}</button>` : ''}
                  ${canProject(node.id, 'update') ? `<button class="btn sm" title="Edit Package" onclick="event.stopPropagation(); openEditProjectModal('${node.id}');"><i class="fa-solid fa-pen"></i></button>` : ''}
                  ${canProject(node.id, 'delete') ? `<button class="btn sm danger" title="Delete Package" onclick="event.stopPropagation(); confirmDeleteProject('${node.id}');"><i class="fa-solid fa-trash"></i></button>` : ''}
                  <a href="project-detail.html" class="btn sm" title="Open project details" onclick="event.stopPropagation(); localStorage.setItem('WISETRACK_SELECTED_PROJECT','${node.id}');">Details</a>
                </div>
              </div>
              ${hasChildren ? `<div class="tree-children">${node.children.map(c => buildTreeNodeHtml(c, depth + 1)).join('')}</div>` : ''}
            </div>
          `;
        }

        treeRoot.innerHTML = `
          <div class="tree-node">
            
          </div>
          ${rootProjects.map(rp => buildTreeNodeHtml(rp)).join('')}
        `;
      }

      // 2. Render Table View
      $('#wbsTableBody').innerHTML = filteredProjects.map((p, sequenceIndex) => {
        const prog = p.progress || (p.progressPercent || 0);
        const progColor = prog >= 80 ? 'green' : (prog >= 50 ? 'blue' : 'amber');
        const lvl = Number(p.level) || 1;
        const parentObj = p.parentId ? projects.find(x => String(x.id) === String(p.parentId)) : null;
        return `
          <tr>
            <td>${sequenceIndex + 1}</td>
            <td><input type="checkbox" aria-label="Select ${esc(p.name || p.title)}" ${selectedProjectIds.has(String(p.id)) ? 'checked' : ''} onchange="WTPages.toggleProjectSelection('${p.id}', this.checked)"></td>
            <td>
              <span class="tree-level-pill lvl-${Math.min(4, lvl)}">
                ${lvl == 1 ? 'Level 1 · Project' : `Sub Project L${lvl}`}
              </span>
            </td>
            <td>
              <strong>${esc(p.name || p.title)}</strong>
              ${p.desc ? `<small style="color:var(--text-muted);">${esc(p.desc)}</small>` : ''}
            </td>
            <td>
              ${parentObj ? `<small style="font-weight:600; color:var(--text-main);">↳ Parent: <u>${esc(parentObj.name)}</u></small>` : `<span class="badge blue">None (Root Parent)</span>`}
            </td>
            <td><code>${esc(p.code || 'PRJ-01')}</code></td>
            <td><b>${esc(p.owner || p.ownerName || 'Lead PM')}</b></td>
            <td>${esc(p.projectBudgetDisplay || projectBudgetLabel(p))}</td>
            <td>
              <div style="display:flex; align-items:center; gap:6px;">
                <div class="progress ${progColor}" style="width:50px; margin:0;"><i style="width:${prog}%"></i></div>
                <b>${prog}%</b>
              </div>
            </td>
            <td>${canProject(p.id, 'update') ? `<button class="btn sm ${String(p.status || '').toLowerCase() === 'inactive' ? '' : 'primary'}" role="switch" aria-checked="${String(p.status || '').toLowerCase() !== 'inactive'}" title="Toggle project active state" onclick="WTPages.toggleProjectActive('${p.id}', this)">${esc(p.status || 'Draft')}</button>` : `<span class="badge ${String(p.status || '').toLowerCase() === 'inactive' ? 'gray' : 'green'}">${esc(p.status || 'Draft')}</span>`}</td>
            <td>
              <div class="btn-group">
                ${canProject(p.id, 'edit') ? `<button class="btn sm primary" title="Add Child Sub-Package" onclick="openCreateProjectModal('${p.id}')"><i class="fa-solid fa-plus"></i></button>` : ''}
                ${canProject(p.id, 'update') ? `<button class="btn sm" onclick="openEditProjectModal('${p.id}')"><i class="fa-solid fa-pen"></i></button>` : ''}
                ${canProject(p.id, 'delete') ? `<button class="btn sm danger" onclick="confirmDeleteProject('${p.id}')"><i class="fa-solid fa-trash"></i></button>` : ''}
                <button class="btn sm" onclick="localStorage.setItem('WISETRACK_SELECTED_PROJECT','${p.id}');location.href='project-detail.html'">Details</button>
              </div>
            </td>
          </tr>
        `;
      }).join('') || emptyRow(11, 'No projects found');

      // 3. Render Cards View
      $('#wbsCardsView').innerHTML = filteredProjects.map(p => {
        const prog = p.progress || (p.progressPercent || 0);
        const progColor = prog >= 80 ? 'green' : (prog >= 50 ? 'blue' : 'amber');
        const lvl = Number(p.level) || 1;
        const parentObj = p.parentId ? projects.find(x => String(x.id) === String(p.parentId)) : null;
        return `
          <div class="card" style="margin-bottom:0; border-top: 4px solid ${lvl == 1 ? '#2563eb' : (lvl == 2 ? '#7c3aed' : (lvl == 3 ? '#059669' : '#d97706'))};">
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
              <input type="checkbox" aria-label="Select ${esc(p.name || p.title)}" ${selectedProjectIds.has(String(p.id)) ? 'checked' : ''} onchange="WTPages.toggleProjectSelection('${p.id}', this.checked)">
              <span class="badge ${p.healthBadge || 'green'}">${esc(p.health || p.status || 'On Track')}</span>
              <span class="tree-level-pill lvl-${Math.min(4, lvl)}">
                ${lvl == 1 ? '🔵 Level 1 Parent' : (lvl == 2 ? '🟣 Level 2 Sub' : (lvl == 3 ? '🟢 Level 3 Package' : `🟠 Level ${lvl} Task`))}
              </span>
            </div>
            <h3 style="font-size:15px; font-weight:800; margin:10px 0 4px;">${esc(p.name || p.title)}</h3>
            ${parentObj ? `<div style="font-size:11px; color:#6b21a8; background:#faf5ff; padding:3px 6px; border-radius:4px; margin-bottom:6px;">↳ Parent: <b>${esc(parentObj.name)}</b></div>` : ''}
            <div class="progress ${progColor}"><i style="width:${prog}%"></i></div>
            <div style="display:flex; justify-content:space-between; font-size:11.5px; margin-bottom:12px;">
              <span><b>${prog}%</b> complete</span>
              <span>Budget: <b>${esc(p.projectBudgetDisplay || projectBudgetLabel(p))}</b></span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; border-top:1px solid var(--border-color); padding-top:10px;">
              <div class="btn-group">
                ${canProject(p.id, 'edit') ? `<button class="btn sm primary" title="Add Child Sub-Package" onclick="openCreateProjectModal('${p.id}')"><i class="fa-solid fa-plus"></i></button>` : ''}
                ${canProject(p.id, 'update') ? `<button class="btn sm" onclick="openEditProjectModal('${p.id}')"><i class="fa-solid fa-pen"></i></button>` : ''}
                ${canProject(p.id, 'delete') ? `<button class="btn sm danger" onclick="confirmDeleteProject('${p.id}')"><i class="fa-solid fa-trash"></i></button>` : ''}
              </div>
              <a href="project-detail.html" class="btn sm primary" onclick="localStorage.setItem('WISETRACK_SELECTED_PROJECT','${p.id}')">Details</a>
            </div>
          </div>
        `;
      }).join('') || `<div class="card full" style="grid-column:1/-1;text-align:center;padding:24px;color:var(--text-muted);">No projects found</div>`;

      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 150);
    }

    function updateProjectSelectionUI() {
      const count = document.getElementById('projectSelectionCount');
      const button = document.getElementById('deleteSelectedProjectsBtn');
      if (count) count.textContent = `${selectedProjectIds.size} selected`;
      const canDeleteSelected = [...selectedProjectIds].some(id => canProject(id, 'delete'));
      if (button) { button.disabled = !canDeleteSelected; button.style.display = canDeleteSelected ? '' : 'none'; }
    }

    WTPages.openProjectBudgetAllocation = async (projectId) => {
      try {
        const summary = await WisetrackAPI.getProjectBudgetAllocationSummary(projectId);
        const childProjects = summary.children || summary.Children || currentProjects.filter(p => Number(p.parentProjectId || p.parentId) === Number(projectId));
        const history = summary.history || summary.History || [];
        const total = summary.totalFunding ?? summary.TotalFunding ?? 0;
        const allocated = summary.allocatedToChildren ?? summary.AllocatedToChildren ?? 0;
        const available = summary.available ?? summary.Available ?? 0;
        const currency = summary.currency || summary.Currency || 'USD';
        const projectName = summary.projectName || summary.ProjectName || `Project #${projectId}`;
        const rows = history.map(item => {
          const from = item.fromProjectName || item.FromProjectName || 'Project';
          const to = item.toProjectName || item.ToProjectName || 'Project';
          const amount = item.amount ?? item.Amount ?? 0;
          const at = item.createdAt || item.CreatedAt;
          const actor = item.createdByName || item.CreatedByName || 'User';
          return `<tr><td>${esc(from)} to ${esc(to)}</td><td>${esc(formatBudgetValue(amount, item.currency || item.Currency || currency))}</td><td>${esc(item.remarks || item.Remarks || '-')}</td><td>${esc(actor)}</td><td>${at ? esc(wtFormatDateTime(at)) : '-'}</td></tr>`;
        }).join('');
        const childOptions = childProjects.map(child => `<option value="${Number(child.id)}">${esc(child.name || child.title)}${child.code ? ` (${esc(child.code)})` : ''}</option>`).join('');
        openModal(`Budget Allocation · ${projectName}`, `
          <div class="project-budget-summary">
            <div><small>Total funding</small><strong>${esc(formatBudgetValue(total, currency))}</strong></div>
            <div><small>Allocated to children</small><strong>${esc(formatBudgetValue(allocated, currency))}</strong></div>
            <div class="available"><small>Available balance</small><strong>${esc(formatBudgetValue(available, currency))}</strong></div>
          </div>
          ${childProjects.length ? `<form onsubmit="WTPages.saveProjectBudgetAllocation(event, ${Number(projectId)})">
            <div class="form-grid">
              <div class="field full"><label>Child project *</label><select id="projectBudgetTarget" required>${childOptions}</select></div>
              <div class="field"><label>Amount (${esc(currency)}) *</label><input id="projectBudgetAmount" type="number" min="0.01" max="${Number(available)}" step="0.01" required></div>
              <div class="field full"><label>Remarks</label><textarea id="projectBudgetRemarks" rows="2" placeholder="Reason or note for this allocation"></textarea></div>
            </div>
            <div class="modalfoot" style="padding:0;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Close</button><button type="submit" class="btn primary" ${Number(available) <= 0 ? 'disabled' : ''}>Allocate budget</button></div>
          </form>` : '<p class="project-budget-no-children">Create a child project first to allocate budget to it.</p>'}
          <h3 style="margin:18px 0 8px">Allocation history</h3>
          <div class="table-wrap project-budget-history"><table class="table"><thead><tr><th>Transfer</th><th>Amount</th><th>Remarks</th><th>By</th><th>Date & time</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No allocation history yet.</td></tr>'}</tbody></table></div>`);
      } catch (err) { showToast(err.message || 'Could not load allocation history.', 'danger'); }
    };

    WTPages.saveProjectBudgetAllocation = async (event, projectId) => {
      event.preventDefault();
      const amount = Number(document.getElementById('projectBudgetAmount')?.value);
      const toProjectId = Number(document.getElementById('projectBudgetTarget')?.value);
      if (!amount || amount <= 0 || !toProjectId) return;
      try {
        await WisetrackAPI.allocateProjectBudget(projectId, {
          toProjectId,
          amount,
          remarks: document.getElementById('projectBudgetRemarks')?.value.trim() || null
        });
        closeModal();
        showToast('Budget allocated and recorded in history.');
        await renderWBSProjects();
      } catch (err) { showToast(err.message || 'Budget allocation failed.', 'danger'); }
    };

    WTPages.toggleProjectSelection = (id, checked) => {
      if (checked) selectedProjectIds.add(String(id));
      else selectedProjectIds.delete(String(id));
      updateProjectSelectionUI();
    };

    WTPages.toggleProjectActive = async (id, toggleButton) => {
      const project = currentProjects.find(p => String(p.id) === String(id));
      if (!project || !canProject(id, 'update')) return;
      const nextStatus = String(project.status || '').toLowerCase() === 'inactive' ? 'Active' : 'Inactive';
      if (toggleButton) toggleButton.disabled = true;
      try {
        const saved = await WisetrackAPI.updateProject(id, {
          resortId: project.resortId,
          parentProjectId: project.parentProjectId ?? project.parentId ?? null,
          ownerId: project.ownerId ?? null,
          projectTypeId: project.projectTypeId ?? null,
          propertyId: project.propertyId ?? null,
          clientName: project.clientName ?? null,
          sponsor: project.sponsor ?? null,
          currency: project.currency || 'USD',
          allowExternalView: !!project.allowExternalView,
          name: project.name || project.title || '',
          code: project.code ?? null,
          description: project.description ?? project.desc ?? null,
          status: nextStatus,
          startDate: project.startDate || null,
          endDate: project.endDate || null,
          profileNotes: project.profileNotes ?? null
        });
        project.status = saved?.status || saved?.Status || nextStatus;
        if (toggleButton) {
          const isActive = String(project.status).toLowerCase() !== 'inactive';
          toggleButton.textContent = project.status || (isActive ? 'Active' : 'Inactive');
          toggleButton.setAttribute('aria-checked', String(isActive));
          toggleButton.classList.toggle('primary', isActive);
          toggleButton.disabled = false;
        }
        showToast(`Project ${nextStatus.toLowerCase()}.`);
      } catch (err) {
        if (toggleButton) toggleButton.disabled = false;
        showToast(err.message || 'Could not update project status.', 'danger');
      }
    };

    WTPages.deleteSelectedProjects = async () => {
      const ids = [...selectedProjectIds].filter(id => canProject(id, 'delete'));
      if (!ids.length) return;
      const selected = new Set(ids);
      const children = new Map();
      currentProjects.forEach(p => {
        const parentId = String(p.parentProjectId || p.parentId || '');
        if (!parentId) return;
        if (!children.has(parentId)) children.set(parentId, []);
        children.get(parentId).push(String(p.id));
      });
      const hasUnselectedDescendant = (id, seen = new Set()) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return (children.get(id) || []).some(child => !selected.has(child) || hasUnselectedDescendant(child, seen));
      };
      if (ids.some(id => hasUnselectedDescendant(id))) {
        showToast('Select all child projects under a selected parent before deleting.', 'danger');
        return;
      }
      if (!confirm(`Delete ${ids.length} selected project${ids.length === 1 ? '' : 's'}? Their linked reports will also be deleted.`)) return;
      const depth = id => {
        let project = currentProjects.find(p => String(p.id) === id);
        let level = 0;
        const seen = new Set();
        while (project && (project.parentProjectId || project.parentId) && !seen.has(String(project.id))) {
          seen.add(String(project.id));
          level++;
          project = currentProjects.find(p => String(p.id) === String(p.parentProjectId || p.parentId));
        }
        return level;
      };
      const ordered = ids.sort((a, b) => depth(b) - depth(a));
      const activeProject = localStorage.getItem('WISETRACK_SELECTED_PROJECT');
      let deleted = 0;
      const errors = [];
      for (const id of ordered) {
        try { await WisetrackAPI.deleteProject(id); deleted++; }
        catch (err) { errors.push(err.message); }
      }
      if (deleted && ids.includes(String(activeProject))) localStorage.removeItem('WISETRACK_SELECTED_PROJECT');
      selectedProjectIds.clear();
      await renderWBSProjects();
      updateProjectSelectionUI();
      if (deleted && ids.includes(String(activeProject)) && typeof fillProjectSelector === 'function') await fillProjectSelector();
      if (errors.length) showToast(`${deleted} deleted; ${errors.length} failed: ${errors[0]}`, 'warning');
      else showToast(`${deleted} project${deleted === 1 ? '' : 's'} deleted with linked reports.`, 'success');
    };

    WTPages.onResortCreated = async () => {
      await renderWBSProjects();
    };

    await renderWBSProjects();
  }

  // ---------- PROJECT DETAIL / TEAM ----------
  async function pageProjectDetail() {
    const el = root();
    let pid = await selectedProjectId();

    el.innerHTML = pageHead('Project Dashboard', '',
      `${canUseMasterReport() ? '<a class="btn primary" href="reports.html#master"><i class="fa-solid fa-file-lines"></i> Master Report</a>' : ''}`)
      + `<div class="grid g2">
          <div class="card" id="projDetailBox">Loading project workspace...</div>
          <div class="card">
            <h3 class="card-title">Add Team Member</h3>
            <div class="form-grid" style="margin-top:12px">
              <div class="field"><label>User</label><select id="teamUserId"></select></div>
            </div>
            <button class="btn primary" style="margin-top:12px" onclick="WTPages.addTeam()"><i class="fa-solid fa-user-plus"></i> Assign</button>
            <div id="teamList" style="margin-top:16px"></div>
          </div>
        </div>`;
    renderProjectContextTabs('project-detail.html', pid);
    el.insertAdjacentHTML('beforeend', `<section class="card" id="projectDashboard" style="margin-top:18px"><p style="color:var(--text-muted)">Loading project dashboard…</p></section>`);

    let apiProjects = [];
    try {
      apiProjects = await WisetrackAPI.getProjects().catch(() => []);
    } catch (e) {
      apiProjects = [];
    }

    if (!apiProjects.length) {
      $('#projDetailBox').innerHTML = `<div style="color:var(--text-muted);padding:24px;text-align:center;">No authorized project is available for this account.</div>`;
      $('#projectDashboard').innerHTML = '';
      return;
    }

    // 1. Try to find the project
    let p = null;
    if (pid) {
      if (typeof WisetrackAPI !== 'undefined' && WisetrackAPI.isLoggedIn() && !isNaN(parseInt(pid))) {
        try {
          p = await WisetrackAPI.getProject(parseInt(pid));
        } catch (err) {
          console.warn('API getProject fallback:', err);
        }
      }
      if (!p) {
        p = apiProjects.find(x => String(x.id) === String(pid) || x.code === pid || String(x.id) === String(pid).replace('PRJ-', ''));
      }
    }

    // 2. Fallback to first available project
    if (!p) {
      p = apiProjects[0];
      pid = String(p.id);
      localStorage.setItem('WISETRACK_SELECTED_PROJECT', pid);
    }

    // 3. Load Users for team dropdown
    let users = [];
    try {
      users = await WisetrackAPI.getUsers().catch(() => []);
    } catch (e) {
      users = [];
    }
    if (!users || !users.length) {
      users = typeof getUsers === 'function' ? getUsers() : [];
    }

    const numericPid = Number(p.id);
    let profileBudget = null;
    let profileVariance = null;
    let profileFiles = [];
    const canSeeBudgets = typeof wtCan !== 'function' || wtCan('Budgets', 'view', numericPid);
    const canSeeCosts = typeof wtCan !== 'function' || wtCan('Costs', 'view', numericPid);
    try {
      const [budgets, files, variance] = await Promise.all([
        canSeeBudgets ? WisetrackAPI.getBudgets(numericPid).catch(() => []) : Promise.resolve([]),
        WisetrackAPI.getProjectFiles(numericPid).catch(() => []),
        canSeeBudgets && canSeeCosts ? WisetrackAPI.getVariance(numericPid).catch(() => null) : Promise.resolve(null)
      ]);
      profileBudget = budgets?.[0] || null;
      profileFiles = files || [];
      profileVariance = variance;
    } catch (_) { /* optional profile resources */ }
    p.budget = p.projectBudgetAmount != null ? projectBudgetLabel(p)
      : profileBudget?.approvedAmount != null ? formatBudgetValue(profileBudget.approvedAmount, profileBudget.currency || p.currency || 'USD') : 'N/A';
    p.spent = profileVariance && (profileVariance.currentCommitment != null || profileVariance.purchaseTotal != null)
      ? formatBudgetValue(profileVariance.currentCommitment ?? profileVariance.purchaseTotal, profileVariance.currency || p.currency || 'USD') : 'N/A';
    p.startDate = p.startDate || 'N/A';
    p.endDate = p.endDate || 'N/A';
    const prog = p.progress !== undefined ? p.progress : (p.progressPercent || 0);
    const progColor = prog >= 80 ? 'green' : (prog >= 50 ? 'blue' : 'amber');
    const lvl = Number(p.level) || 1;
    const levelBadge = lvl === 1 
      ? '<span class="tree-level-pill lvl-1">🔵 Level 1 · Root Parent</span>'
      : lvl === 2 
      ? '<span class="tree-level-pill lvl-2">🟣 Level 2 · Sub-Project</span>'
      : lvl === 3 
      ? '<span class="tree-level-pill lvl-3">🟢 Level 3 · Child Package</span>'
      : `<span class="tree-level-pill lvl-4">🟠 Level ${lvl} · Task</span>`;

    $('#projDetailBox').innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px;">
        <div>
          <div style="margin-bottom:4px;">${levelBadge}</div>
          <h3 style="font-size:18px; font-weight:800; margin:0 0 4px;">${detailValue(p.name || p.title)}</h3>
          <p style="color:var(--text-muted); font-size:12px; margin:0;">Discipline: <b>${detailValue(p.discipline || p.disc)}</b></p>
        </div>
        <span class="badge ${p.healthBadge || (prog>=80?'green':prog>=50?'blue':'amber')}">${esc(p.health || p.status || 'Active')}</span>
      </div>

      <div style="margin:14px 0;">
        <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
          <span>Progress Completion</span>
          <span><b>${prog}%</b></span>
        </div>
        <div class="progress ${progColor}"><i style="width:${prog}%"></i></div>
      </div>

      <div class="grid g2" style="background:var(--bg-app); border:1px solid var(--border-color); border-radius:8px; padding:12px; margin-bottom:14px; font-size:12.5px;">
        ${canSeeBudgets ? `<div><b>Allocated Budget:</b> ${detailValue(p.projectBudgetDisplay || (p.projectBudgetAmount != null || profileBudget?.approvedAmount != null ? projectBudgetLabel(p) : null))}</div>` : ''}
        <div><b>Project Owner:</b> ${detailValue(p.ownerName || p.owner)}</div>
        <div><b>Client:</b> ${detailValue(p.clientName)}</div>
        <div><b>Sponsor:</b> ${detailValue(p.sponsor)}</div>
        <div><b>Currency:</b> ${detailValue(p.currency)}</div>
        <div><b>Status:</b> ${detailValue(p.status)}</div>
        <div><b>Schedule:</b> ${detailValue(p.startDate)} ➔ ${detailValue(p.endDate)}</div>
      </div>

      <div>
        <strong style="font-size:12px; color:var(--text-muted); text-transform:uppercase;">Scope & Deliverables:</strong>
        <p style="font-size:13px; margin:6px 0 0; line-height:1.5;">${detailValue(p.description)}</p>
      </div>
      <div style="margin-top:12px"><strong style="font-size:12px;color:var(--text-muted);text-transform:uppercase">Relevant Notes</strong><p style="white-space:pre-wrap">${detailValue(p.profileNotes)}</p></div>
      <div style="margin-top:12px"><strong style="font-size:12px;color:var(--text-muted);text-transform:uppercase">Attachments</strong>${profileFiles.length ? `<ul>${profileFiles.map(f => `<li>${detailValue(f.fileName)} <button class="btn sm" onclick="WisetrackAPI.downloadProjectFile(${f.id}).catch(e=>showToast(e.message,'danger'))">Download</button></li>`).join('')}</ul>` : '<p>N/A</p>'}</div>
      
      <div style="margin-top:16px; border-top:1px solid var(--border-color); padding-top:12px; display:flex; gap:8px; flex-wrap:wrap;">
        ${typeof wtCan !== 'function' || wtCan('Projects', 'edit', numericPid) ? `<button class="btn sm primary" onclick="openCreateProjectModal('${p.id}')"><i class="fa-solid fa-plus"></i> + Add Sub-Package</button>` : ''}
        ${typeof wtCan !== 'function' || wtCan('Projects', 'update', numericPid) ? `<button class="btn sm" onclick="openEditProjectModal('${p.id}')"><i class="fa-solid fa-pen"></i> Edit Profile</button>` : ''}
      </div>
      <div id="wsExtra" style="margin-top:16px;"></div>
    `;

    $('#teamUserId').innerHTML = users.map(u => `<option value="${u.id}">${esc(u.fullName || u.name)} (${esc(u.email)})</option>`).join('') || '<option>No users</option>';
    try {
      const [team, variance, exceptions, explanations] = await Promise.all([
        WisetrackAPI.getProjectTeam(numericPid).catch(() => []),
        canSeeBudgets && canSeeCosts ? WisetrackAPI.getVariance(numericPid).catch(() => null) : Promise.resolve(null),
        WisetrackAPI.getExceptions(numericPid).catch(() => []),
        WisetrackAPI.getVarianceExplanations(numericPid).catch(() => [])
      ]);
      const teamRows = Array.isArray(team) ? team : [];
      $('#teamList').innerHTML = teamRows.length
        ? `<div style="display:flex;flex-direction:column;gap:6px;">${teamRows.map(m => `
            <div style="font-size:13px;padding:8px;border:1px solid var(--border-color);border-radius:6px;">
              <strong>${esc(m.fullName || m.userName || m.name || ('User #' + (m.userId || m.id)))}</strong>
            </div>`).join('')}</div>`
        : '<small class="card-subtitle">No team assigned yet. Use the form to assign a member.</small>';
      const extra = [];
      if (variance) {
        const approvedFunding = Number(p.projectBudgetAmount ?? p.ProjectBudgetAmount ?? profileBudget?.approvedAmount ?? variance.approvedBudget ?? variance.budget ?? 0);
        extra.push(`<div class="card" style="margin-top:12px;padding:12px;">
          <strong>Budget</strong>
          <div class="grid g4" style="margin-top:8px;font-size:12.5px;">
            <div>Approved<br><b>${esc(p.projectBudgetCurrency || p.currency || variance.currency || 'USD')} ${approvedFunding.toLocaleString('en-US')}</b></div>
            <div>Purchase<br><b>${esc(variance.currency || 'USD')} ${Number(variance.purchaseTotal || 0).toLocaleString('en-US')}</b></div>
            <div>Actual<br><b>${esc(variance.currency || 'USD')} ${Number(variance.actualTotal || 0).toLocaleString('en-US')}</b></div>
            <div>Budget Status<br><span class="badge ${variance.ragStatus === 'Red' ? 'red' : variance.ragStatus === 'Amber' ? 'amber' : 'green'}">${esc(variance.ragStatus || 'Green')}</span></div>
          </div>
        </div>`);
      }
      if ((exceptions || []).length) extra.push(`<div class="card" style="margin-top:12px;padding:12px;">
        <strong>Automatic Task Alerts</strong>
        <small class="card-subtitle" style="display:block;margin-top:4px">Generated when a task is overdue or has no progress update for 7 days. Update or complete the task to clear its alert.</small>
        <div style="margin-top:8px;font-size:12.5px;"><ul>${exceptions.map(x => `<li>${esc(x.title || x.Title || x.message || x.Message || 'Task alert')} — ${esc(x.message || x.Message || x.type || x.Type || '')}</li>`).join('')}</ul></div>
      </div>`);
      extra.push(`<div class="card" style="margin-top:12px;padding:12px;">
        <strong>Variance Explanations </strong>
        <style>#wsVarList > p{display:none}</style>
        <div id="wsVarList" class="table-wrap" style="margin-top:8px;font-size:12.5px;"><table class="table"><thead><tr><th>Variance Type</th><th>Explanation</th><th>Updated By</th><th>Date and Time</th></tr></thead><tbody>${(explanations || []).map(v => `<tr><td>${esc(v.varianceType || v.VarianceType || '—')}</td><td>${esc(v.explanation || v.Explanation || '—')}</td><td>${esc(v.updatedBy || v.UpdatedBy || 'Unknown')}</td><td>${(v.createdAt || v.CreatedAt) ? esc(wtFormatDateTime(v.createdAt || v.CreatedAt)) : '—'}</td></tr>`).join('')}</tbody></table>${(explanations || []).length
          ? explanations.map(v => `<p><b>${esc(v.varianceType || v.VarianceType)}</b> — ${esc(v.explanation || v.Explanation)}</p>`).join('')
          : 'No explanations recorded.'}</div>
      </div>`);
      $('#wsExtra').innerHTML = extra.join('');
      addVarianceActionColumn('wsVarList', explanations, numericPid);
    } catch (_) {
      $('#teamList').innerHTML = '<small class="card-subtitle">Team list unavailable.</small>';
    }
    await renderProjectDashboard(p, numericPid);
  }

  async function renderProjectDashboard(project, projectId) {
    const box = $('#projectDashboard');
    if (!box) return;
    const can = module => typeof wtCan !== 'function' || wtCan(module, 'view', projectId);
    const [milestones, tasks, exceptions, issues, boq, variance] = await Promise.all([
      can('Milestones') ? WisetrackAPI.getMilestones(projectId).catch(() => []) : Promise.resolve([]),
      can('Tasks') ? WisetrackAPI.getTasks(projectId).catch(() => []) : Promise.resolve([]),
      can('Tasks') ? WisetrackAPI.getExceptions(projectId).catch(() => []) : Promise.resolve([]),
      can('Issues') ? WisetrackAPI.getIssues(projectId).catch(() => []) : Promise.resolve([]),
      can('BOQ') ? WisetrackAPI.getBoqs(projectId).catch(() => []) : Promise.resolve([]),
      can('Budgets') && can('Costs') ? WisetrackAPI.getVariance(projectId).catch(() => null) : Promise.resolve(null)
    ]);
    const rows = value => Array.isArray(value) ? value : value?.items || value?.data || [];
    const ms = rows(milestones), ts = rows(tasks), riskItems = rows(exceptions), issueRows = rows(issues), boqRows = rows(boq);
    const completed = item => /complete|closed|done/i.test(String(item.status || item.Status || '')) || Number(item.completionPercent ?? item.CompletionPercent ?? 0) >= 100;
    const date = value => value ? wtFormatDate(value) : '—';
    const approvedFunding = Number(project.projectBudgetAmount ?? project.ProjectBudgetAmount ?? variance?.approvedBudget ?? variance?.budget ?? 0);
    const currency = project.projectBudgetCurrency || project.currency || variance?.currency || 'USD';
    const money = value => `${esc(currency)} ${Number(value || 0).toLocaleString('en-US')}`;
    const openIssues = issueRows.filter(i => !/closed|resolved/i.test(String(i.status || i.Status || '')));
    const taskActions = ts.flatMap(t => [t, ...rows(t.subTasks || t.SubTasks)]);
    const pendingTasks = taskActions.filter(t => !completed(t));
    const activities = [
      ...ts.map(t => ({ label: `Task · ${t.title || t.Title || 'Task'} · ${t.status || t.Status || 'Updated'}`, at: t.updatedAt || t.UpdatedAt || t.createdAt || t.CreatedAt })),
      ...ms.map(m => ({ label: `Milestone · ${m.name || m.Name || 'Milestone'} · ${m.status || m.Status || 'Updated'}`, at: m.createdAt || m.CreatedAt })),
      ...issueRows.map(i => ({ label: `Issue · ${i.title || i.Title || 'Issue'} · ${i.status || i.Status || 'Updated'}`, at: i.updatedAt || i.UpdatedAt || i.createdAt || i.CreatedAt })),
      ...boqRows.map(b => ({ label: `BOQ · ${b.title || b.Title || 'BOQ'} · ${b.status || b.Status || 'Updated'}`, at: b.updatedAt || b.UpdatedAt || b.createdAt || b.CreatedAt }))
    ].filter(a => a.at).sort((a,b) => new Date(b.at) - new Date(a.at)).slice(0, 8);
    const card = (title, content) => `<div class="card" style="padding:14px"><h3 class="card-title">${title}</h3><div style="margin-top:10px">${content}</div></div>`;
    const listOrEmpty = (items, empty) => items.length ? `<ul style="margin:0;padding-left:20px">${items.join('')}</ul>` : `<span style="color:var(--text-muted)">${empty}</span>`;
    const milestonePct = ms.length ? Math.round(ms.reduce((sum,m) => sum + Number(m.completionPercent ?? m.CompletionPercent ?? (completed(m) ? 100 : 0)), 0) / ms.length) : 0;
    const purchaseTotal = Number(variance?.purchaseTotal ?? variance?.currentCommitment ?? 0);
    const actualTotal = Number(variance?.actualTotal ?? variance?.actualSpend ?? 0);
    const forecastTotal = Number(variance?.forecastTotal ?? purchaseTotal + actualTotal);
    const remainingForecast = approvedFunding - forecastTotal;
    const computedBudgetStatus = remainingForecast < 0 ? 'Over Budget' : remainingForecast > 0 ? 'Under Budget' : 'On Budget';
    const budgetPanel = variance ? `<div class="grid g4" style="font-size:13px">
      <div>Approved budget<br><strong>${money(approvedFunding)}</strong></div><div>Purchase commitment<br><strong>${money(purchaseTotal)}</strong></div>
      <div>Actual cost<br><strong>${money(actualTotal)}</strong></div><div>Forecast position<br><span class="badge ${remainingForecast < 0 ? 'red' : 'green'}">${esc(computedBudgetStatus)}</span><br>${money(remainingForecast)}</div>
      </div>` : `<span style="color:var(--text-muted)">${can('Budgets') && can('Costs') ? 'Budget data is unavailable.' : 'Budget and cost data are hidden for your permissions.'}</span>`;
    const centers = rows(variance?.costCenters);
    const costCenterLabel = c => costCenterDisplayName(c.costCenterName || c.name || `#${c.costCenterId}`);
    const costCenterPanel = variance ? (centers.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>CC Name</th><th>Status</th></tr></thead><tbody>${centers.map(c => { const status = c.budgetStatus || c.BudgetStatus || 'On Budget'; return `<tr><td>${esc(costCenterLabel(c))}</td><td><span class="badge ${status === 'Over Budget' ? 'red' : status === 'Under Budget' ? 'green' : 'amber'}">${esc(status)}</span></td></tr>`; }).join('')}</tbody></table></div>` : '<span style="color:var(--text-muted)">No cost center rollups.</span>') : budgetPanel;
    const boqPanel = boqRows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>BOQ</th><th>Status</th><th>Baseline</th><th>Lines</th></tr></thead><tbody>${boqRows.map(b => { const versions = rows(b.versions || b.Versions); const baseline = versions.find(v => v.isCurrentBaseline || v.IsCurrentBaseline); const lines = rows(baseline?.items || baseline?.Items); return `<tr><td>${esc(b.title || b.Title || `BOQ #${b.id || b.Id}`)}</td><td>${esc(b.status || b.Status || '—')}</td><td>${baseline ? `v${baseline.versionNo || baseline.VersionNo}` : 'Not set'}</td><td>${lines.length || (b.itemCount ?? b.ItemCount ?? '—')}</td></tr>`; }).join('')}</tbody></table></div>` : '<span style="color:var(--text-muted)">No BOQ records available or permission is restricted.</span>';
    box.innerHTML = `<div class="card-header"><div><h2 class="card-title">${esc(project.name || project.title || 'Project')} · Project Dashboard</h2><div class="card-subtitle">Project dates, delivery progress, financial position, risks and actions</div></div></div>
      <div class="grid g2" style="margin-top:12px">
        ${card('Project Dates', `<div class="grid g2"><div>Start date<br><strong>${date(project.startDate || project.StartDate)}</strong></div><div>Planned completion<br><strong>${date(project.endDate || project.EndDate)}</strong></div></div>`)}
        ${card('Milestone Progress', `<div style="display:flex;justify-content:space-between"><span>${ms.filter(completed).length} of ${ms.length} complete</span><strong>${milestonePct}%</strong></div><div class="progress ${milestonePct >= 80 ? 'green' : milestonePct >= 50 ? 'blue' : 'amber'}"><i style="width:${milestonePct}%"></i></div>${listOrEmpty(ms.slice().sort((a,b) => new Date(a.dueDate || a.DueDate || 0) - new Date(b.dueDate || b.DueDate || 0)).slice(0,5).map(m => `<li>${esc(m.name || m.Name)} · ${esc(m.status || m.Status || 'Not started')} · due ${date(m.dueDate || m.DueDate)}</li>`), 'No milestones available or permission is restricted.')}`)}
        ${card('Budget Position', budgetPanel)}
        ${card('CC Budget', costCenterPanel)}
        ${card('BOQ Status', boqPanel)}
        ${card('Recent Activity', listOrEmpty(activities.map(a => `<li>${esc(a.label)} <small style="color:var(--text-muted)">${date(a.at)}</small></li>`), 'No recent project activity is available.'))}
        ${riskItems.length ? card('Automatic Task Alerts', `<small class="card-subtitle">Generated for overdue tasks or no progress update in 7 days. Update or complete the task to clear an alert.</small>${listOrEmpty(riskItems.map(x => `<li><span class="badge ${/overdue/i.test(x.type || x.Type || '') ? 'red' : 'amber'}">${esc(x.type || x.Type || 'Task alert')}</span> ${esc(x.title || x.Title || x.message || x.Message || 'Task alert')}</li>`), '')}`) : ''}
        ${card('Risk / Issue', (() => { const logTypeOf = i => /risk/i.test(String(i.logType || i.LogType || '')) ? 'Risk' : 'Issue'; const riskRows = issueRows.filter(i => logTypeOf(i) === 'Risk'); const issueOnly = issueRows.filter(i => logTypeOf(i) !== 'Risk'); return `<div class="grid g2" style="margin-bottom:10px"><div><span class="kpi-label">Risk</span><div class="kpi-value">${riskRows.length}</div><div class="kpi-sub">${esc(issueStatusCounts(riskRows))}</div></div><div><span class="kpi-label">Issue</span><div class="kpi-value">${issueOnly.length}</div><div class="kpi-sub">${esc(issueStatusCounts(issueOnly))}</div></div></div>${listOrEmpty(openIssues.map(i => `<li><span class="badge ${logTypeOf(i) === 'Risk' ? 'red' : 'amber'}">${logTypeOf(i)}</span> ${esc(i.title || i.Title || 'Issue')}</li>`), 'No open risks or issues.')}`; })())}
        ${card('Outstanding Actions', listOrEmpty(pendingTasks.slice(0,12).map(t => `<li>${esc(t.title || t.Title || 'Task')} · ${esc(t.status || t.Status || 'Not started')} · due ${date(t.dueDate || t.DueDate)}</li>`), 'No outstanding tasks.'))}
      </div>`;
  }

  async function saveWorkspaceVariance(projectId) {
    const explanation = ($('#wsVarText')?.value || '').trim();
    if (!explanation) { showToast('Enter an explanation', 'danger'); return; }
    try {
      await WisetrackAPI.addVarianceExplanation({
        projectId,
        varianceType: $('#wsVarType')?.value || 'Cost',
        explanation
      });
      showToast('Variance explanation saved');
      await pageProjectDetail();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function addTeam() {
    const pid = await selectedProjectId();
    try {
      await WisetrackAPI.assignTeamMember(pid, { userId: Number($('#teamUserId').value), teamRole: 'Member' });
      showToast('Team member assigned');
      await pageProjectDetail();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  // ---------- ITEMS / BRANDS / UNITS / CATEGORIES ----------
  async function pageItems() {
    const el = root();
    const canCreate = !wtCan || wtCan('Module', 'edit');
    const canUpdate = !wtCan || wtCan('Module', 'update');
    const canDelete = !wtCan || wtCan('Module', 'delete');
    el.innerHTML = pageHead('Reusable Item / Price Master', 'Shared item database available to reuse across projects',
      `${canCreate ? `<button class="btn" onclick="WTPages.openBrandModal()">Brand</button>
       <button class="btn" onclick="WTPages.openUnitModal()">Unit</button>
       <button class="btn" onclick="WTPages.openCategoryModal()">Category</button>
       <button class="btn primary" onclick="WTPages.openItemModal()"><i class="fa-solid fa-plus"></i> Item</button>` : ''}`)
      + tableWrap(['ID', 'Code', 'Name', 'Purchase Price', 'Brand', 'Unit', 'Standard Price', 'Effective Date', 'Source', 'Image', 'Actions'], 'itemsBody')
      + `<div class="grid g3" style="margin-top:16px">
          ${tableWrap(['ID', 'Brand', 'Actions'], 'brandsBody')}
          ${tableWrap(['ID', 'Code', 'Name', 'Actions'], 'unitsBody')}
          ${tableWrap(['ID', 'Name', 'Actions'], 'catsBody')}
        </div>`;
    await refreshItemsAll();
  }

  async function refreshItemsAll() {
    const canUpdate = !wtCan || wtCan('Module', 'update');
    const canDelete = !wtCan || wtCan('Module', 'delete');
    try {
      const [items, brands, units, cats] = await Promise.all([
        WisetrackAPI.getItems(), WisetrackAPI.getBrands(), WisetrackAPI.getUnits(), WisetrackAPI.getCategories()
      ]);
      $('#itemsBody').innerHTML = items.length ? items.map(it => `
        <tr>
          <td>${it.id}</td><td><code>${esc(it.itemCode || it.code || '')}</code></td>
          <td>${esc(it.name)}</td><td>${esc(it.currency || it.Currency || 'USD')} ${Number(it.unitPrice || it.unitRate || 0).toLocaleString('en-US')}</td>
          <td>${esc(it.brand?.name || it.brandName || '—')}</td><td>${esc(it.unit?.name || it.unitName || it.unit?.code || '—')}</td>
          <td>${it.standardPrice == null ? '—' : `${esc(it.currency || it.Currency || 'USD')} ${Number(it.standardPrice).toLocaleString('en-US')}`}</td>
          <td>${esc(it.effectiveDate || '—')}</td><td>${esc(it.source || '—')}</td>
          <td>${it.imageUrl ? `<a href="${esc(it.imageUrl)}" target="_blank" rel="noopener">View</a>` : '—'}</td>
          <td class="table-actions">${canUpdate ? `<button class="btn sm" onclick="WTPages.openItemModal(${it.id})"><i class="fa-solid fa-pen"></i></button>` : ''}${canDelete ? ` <button class="btn sm danger" onclick="WTPages.deleteItem(${it.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td>
        </tr>`).join('') : emptyRow(11, 'No items');
      $('#brandsBody').innerHTML = brands.map(b => `<tr><td>${b.id}</td><td>${esc(b.name)}</td><td>${canDelete ? `<button class="btn sm danger" onclick="WTPages.deleteBrand(${b.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`).join('') || emptyRow(3, '—');
      $('#unitsBody').innerHTML = units.map(u => `<tr><td>${u.id}</td><td>${esc(u.code)}</td><td>${esc(u.name)}</td><td>${canDelete ? `<button class="btn sm danger" onclick="WTPages.deleteUnit(${u.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`).join('') || emptyRow(4, '—');
      $('#catsBody').innerHTML = cats.map(c => `<tr><td>${c.id}</td><td>${esc(c.name)}</td><td>${canDelete ? `<button class="btn sm danger" onclick="WTPages.deleteCategory(${c.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`).join('') || emptyRow(3, '—');
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function openItemModal(id) {
    const [brands, units, cats] = await Promise.all([WisetrackAPI.getBrands(), WisetrackAPI.getUnits(), WisetrackAPI.getCategories()]);
    let it = { itemCode: '', name: '', unitPrice: 0, currency: 'USD' };
    if (id) it = await WisetrackAPI.getItem(id);
    const itemCurrency = String(it.currency || it.Currency || 'USD').trim().toUpperCase();
    const itemCurrencies = ['MVR', 'USD', 'EUR'];
    openModal(id ? 'Edit Item' : 'Create Item', `
      <form onsubmit="WTPages.saveItem(event, ${id || 'null'})">
        <div class="form-grid">
          <div class="field"><label>Item Code</label><input id="itCode" value="${esc(it.itemCode || '')}" placeholder="Auto-generated if blank"></div>
          <div class="field"><label>Name *</label><input id="itName" value="${esc(it.name || '')}" required></div>
          <div class="field"><label>Purchase Price *</label><input id="itPrice" type="number" min="0" step="0.01" value="${it.unitPrice || 0}" required></div>
          <div class="field"><label>Standard Price</label><input id="itStandardPrice" type="number" min="0" step="0.01" value="${it.standardPrice ?? ''}"></div>
          <div class="field"><label>Currency *</label><select id="itCurrency" required>${itemCurrencies.map(currency => `<option value="${esc(currency)}" ${itemCurrency === currency ? 'selected' : ''}>${esc(currency)}</option>`).join('')}</select></div>
          <div class="field"><label>Unit</label><select id="itUnit"><option value="">—</option>${units.map(u => `<option value="${u.id}" ${it.unitId == u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Brand</label><select id="itBrand"><option value="">—</option>${brands.map(b => `<option value="${b.id}" ${it.brandId == b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Category</label><select id="itCat"><option value="">—</option>${cats.map(c => `<option value="${c.id}" ${it.categoryId == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field full"><label>Description</label><textarea id="itDesc">${esc(it.description || '')}</textarea></div>
          <div class="field full"><label>Image URL</label><input id="itImg" value="${esc(it.imageUrl || '')}" placeholder="/uploads/... or https://..."></div>
          <div class="field"><label>Effective Date</label><input id="itEffectiveDate" type="date" value="${esc(it.effectiveDate || '')}"></div>
          <div class="field"><label>Source</label><input id="itSource" value="${esc(it.source || '')}" placeholder="Vendor, quotation, catalog..."></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  async function saveItem(e, id) {
    e.preventDefault();
    const payload = {
      itemCode: $('#itCode')?.value.trim() || '',
      name: $('#itName').value.trim(),
      unitPrice: Number($('#itPrice').value),
      standardPrice: $('#itStandardPrice').value === '' ? null : Number($('#itStandardPrice').value),
      currency: $('#itCurrency').value,
      unitId: $('#itUnit').value ? Number($('#itUnit').value) : null,
      brandId: $('#itBrand').value ? Number($('#itBrand').value) : null,
      categoryId: $('#itCat').value ? Number($('#itCat').value) : null,
      description: $('#itDesc')?.value.trim() || null,
      imageUrl: $('#itImg')?.value.trim() || null,
      effectiveDate: $('#itEffectiveDate').value || null,
      source: $('#itSource').value.trim() || null
    };
    try {
      if (id) await WisetrackAPI.updateItem(id, payload);
      else await WisetrackAPI.createItem(payload);
      closeModal(); showToast('Item saved'); await refreshItemsAll();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteItem(id) { if (!confirm('Delete?')) return; try { await WisetrackAPI.deleteItem(id); await refreshItemsAll(); } catch (e) { showToast(e.message, 'danger'); } }
  function openBrandModal() {
    openModal('New Brand', `<form onsubmit="event.preventDefault();WisetrackAPI.createBrand(document.getElementById('bName').value).then(()=>{closeModal();showToast('Saved');WTPages.refreshItemsAll()}).catch(e=>showToast(e.message,'danger'))"><div class="field"><label>Name</label><input id="bName" required></div><div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div></form>`);
  }
  function openUnitModal() {
    openModal('New Unit', `<form onsubmit="event.preventDefault();WisetrackAPI.createUnit('',document.getElementById('uName').value).then(()=>{closeModal();showToast('Saved');WTPages.refreshItemsAll()}).catch(e=>showToast(e.message,'danger'))"><div class="field"><label>Name *</label><input id="uName" required></div><p class="card-subtitle">Code auto-assigns (UNT-001).</p><div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div></form>`);
  }
  function openCategoryModal() {
    openModal('New Category', `<form onsubmit="event.preventDefault();WisetrackAPI.createCategory(document.getElementById('cName').value,null).then(()=>{closeModal();showToast('Saved');WTPages.refreshItemsAll()}).catch(e=>showToast(e.message,'danger'))"><div class="field"><label>Name</label><input id="cName" required></div><div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div></form>`);
  }
  async function deleteBrand(id) { try { await WisetrackAPI.deleteBrand(id); await refreshItemsAll(); } catch (e) { showToast(e.message, 'danger'); } }
  async function deleteUnit(id) { try { await WisetrackAPI.deleteUnit(id); await refreshItemsAll(); } catch (e) { showToast(e.message, 'danger'); } }
  async function deleteCategory(id) { try { await WisetrackAPI.deleteCategory(id); await refreshItemsAll(); } catch (e) { showToast(e.message, 'danger'); } }

  // ---------- BUDGETS ----------
  async function pageBudget() {
    const el = root();
    const pid = await selectedProjectId();
    const canCreateBudget = !wtCan || wtCan('Budgets', 'edit', Number(pid));
    const canUpdateBudget = !wtCan || wtCan('Budgets', 'update', Number(pid));
    const canImportBudget = typeof wtCanAction !== 'function' || wtCanAction('Budgets', 'import', Number(pid));
    const canAllocateBudget = typeof wtCanAction !== 'function' || wtCanAction('Budgets', 'allocate', Number(pid));
    const canReviseBudget = typeof wtCanAction !== 'function' || wtCanAction('Budgets', 'revise', Number(pid));
    if (!WTPages.openProjectBudgetAllocation) {
      WTPages.openProjectBudgetAllocation = async (projectId) => {
        try {
          const summary = await WisetrackAPI.getProjectBudgetAllocationSummary(projectId);
          const children = summary.children || summary.Children || [];
          const history = summary.history || summary.History || [];
          const currency = summary.currency || summary.Currency || 'USD';
          const total = summary.totalFunding ?? summary.TotalFunding ?? 0;
          const allocated = summary.allocatedToChildren ?? summary.AllocatedToChildren ?? 0;
          const available = summary.available ?? summary.Available ?? 0;
          const rows = history.map(item => `<tr><td>${esc(item.fromProjectName || item.FromProjectName || 'Project')} → ${esc(item.toProjectName || item.ToProjectName || 'Project')}</td><td>${esc(formatBudgetValue(item.amount ?? item.Amount ?? 0, currency))}</td><td>${esc(item.remarks || item.Remarks || '—')}</td><td>${esc(item.createdByName || item.CreatedByName || 'User')}</td><td>${item.createdAt || item.CreatedAt ? esc(wtFormatDateTime(item.createdAt || item.CreatedAt)) : '—'}</td></tr>`).join('');
          const options = children.map(child => `<option value="${Number(child.id)}">${esc(child.name || child.title)}${child.code ? ` (${esc(child.code)})` : ''}</option>`).join('');
          openModal('Project Budget Distribution', `<div class="project-budget-summary"><div><small>Total funding</small><strong>${esc(formatBudgetValue(total, currency))}</strong></div><div><small>Allocated to children</small><strong>${esc(formatBudgetValue(allocated, currency))}</strong></div><div class="available"><small>Available balance</small><strong>${esc(formatBudgetValue(available, currency))}</strong></div></div>
            ${children.length ? `<form onsubmit="WTPages.saveProjectBudgetAllocation(event, ${Number(projectId)})"><div class="form-grid"><div class="field full"><label>Child project *</label><select id="projectBudgetTarget" required>${options}</select></div><div class="field"><label>Amount (${esc(currency)}) *</label><input id="projectBudgetAmount" type="number" min="0.01" max="${Number(available)}" step="0.01" required></div><div class="field full"><label>Remarks</label><textarea id="projectBudgetRemarks" rows="2"></textarea></div></div><div class="modalfoot" style="padding:0;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Close</button><button type="submit" class="btn primary" ${Number(available) <= 0 ? 'disabled' : ''}>Allocate budget</button></div></form>` : '<p>Create a child project first to allocate budget to it.</p>'}
            <h3 style="margin:18px 0 8px">Allocation history</h3><div class="table-wrap"><table class="table"><thead><tr><th>From → To</th><th>Amount</th><th>Remarks</th><th>By</th><th>Date & time</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No allocation history yet.</td></tr>'}</tbody></table></div>`);
        } catch (error) { showToast(error.message || 'Could not load budget allocation history.', 'danger'); }
      };
      WTPages.saveProjectBudgetAllocation = async (event, projectId) => {
        event.preventDefault();
        try {
          await WisetrackAPI.allocateProjectBudget(projectId, { toProjectId: Number($('#projectBudgetTarget').value), amount: Number($('#projectBudgetAmount').value), remarks: $('#projectBudgetRemarks').value.trim() || null });
          closeModal(); showToast('Budget allocated and recorded in history.'); await pageBudget();
        } catch (error) { showToast(error.message || 'Budget allocation failed.', 'danger'); }
      };
    }
    el.innerHTML = pageHead('Budgets', '/api/budgets',
      ` ${pid && canAllocateBudget ? `<button class="btn" onclick="WTPages.openProjectBudgetAllocation(${Number(pid)})"><i class="fa-solid fa-money-bill-transfer"></i> Allocate to Child Project</button>` : ''}
        ${canCreateBudget ? `<button class="btn primary" onclick="WTPages.openBudgetModal()">+ Budget</button>` : ''}`)
      + `<section class="card" style="margin-bottom:16px"><h3 class="card-title">Project Funding Position</h3><div id="projectFundingPosition" class="grid g4" style="margin-top:12px"><span class="card-subtitle">Loading project funding…</span></div></section>`
      + tableWrap(['ID', 'Name', 'Approved', 'Allocated', 'Remaining', 'Currency', 'Approved Version', 'Created At', 'Attachment', 'Actions'], 'budgetBody', 'budget-table-wrap')
      + `<h3 style="margin:22px 0 10px">Cost Centre Budgets</h3><div style="display:flex;gap:8px;margin:8px 0">${canCreateBudget ? '<button class="btn primary" onclick="WTPages.openCostCenterModal()">+ Add CC</button>' : ''}${canImportBudget ? '<button class="btn" onclick="WTPages.importCostCenters()">Import CC Details</button>' : ''}</div>`
      + tableWrap(['CC Name', 'Budget Amount', 'Amount Used', 'Balance', 'Budget Status', 'Actions'], 'ccBody', 'cost-center-table-wrap');
    if (!pid) {
      $('#budgetBody').innerHTML = emptyRow(10, 'No project available.');
      $('#ccBody').innerHTML = emptyRow(6, 'No project available.');
      return;
    }
    try {
      const [budgets, ccs] = await Promise.all([WisetrackAPI.getBudgets(pid), WisetrackAPI.getCostCenters(pid)]);
      const funding = await WisetrackAPI.getProjectBudgetAllocationSummary(pid).catch(() => null);
      const fundingCurrency = funding?.currency || funding?.Currency || budgets?.[0]?.currency || 'USD';
      const fundingValue = (camel, pascal) => Number(funding?.[camel] ?? funding?.[pascal] ?? 0);
      $('#projectFundingPosition').innerHTML = funding
        ? `<div>Total funding<br><strong>${esc(formatBudgetValue(fundingValue('totalFunding', 'TotalFunding'), fundingCurrency))}</strong></div><div>Allocated to child projects<br><strong>${esc(formatBudgetValue(fundingValue('allocatedToChildren', 'AllocatedToChildren'), fundingCurrency))}</strong></div><div>Available balance<br><strong>${esc(formatBudgetValue(fundingValue('available', 'Available'), fundingCurrency))}</strong></div><div>Currency<br><strong>${esc(fundingCurrency)}</strong></div>`
        : `<span class="card-subtitle">Project funding summary is unavailable.</span>`;
      const variance = await WisetrackAPI.getVariance(pid).catch(() => ({ costCenters: [] }));
      const ragByCenter = new Map((variance.costCenters || []).map(x => [x.costCenterId, x]));
      // Project transfers are recorded at project level, while legacy cost-center
      // allocations are attached to individual budget rows. Include transfers in
      // the budget table and distribute them across rows so the displayed totals
      // reconcile with the project funding summary.
      const budgetRows = budgets || [];
      const fundingHistory = funding?.history || funding?.History || [];
      const projectFunding = Number(funding?.projectFunding ?? funding?.ProjectFunding ?? 0);
      const visibleBudgetRows = [...budgetRows];
      if (!budgetRows.length && projectFunding > 0) visibleBudgetRows.push({
        id: null, name: 'Project funding received from parent', approvedAmount: projectFunding,
        currency: fundingCurrency, _projectFunding: true
      });
      let unassignedProjectTransfers = fundingHistory
        .filter(item => Number(item.fromProjectId ?? item.FromProjectId) === Number(pid))
        .reduce((sum, item) => sum + Number(item.amount ?? item.Amount ?? 0), 0);
      const rowAllocations = budgetRows.map(b => {
        const legacy = (b.allocations || b.Allocations || []).reduce((n, a) => n + Number(a.allocatedAmount ?? a.AllocatedAmount ?? 0), 0);
        const transfer = Math.min(unassignedProjectTransfers, Math.max(0, Number(b.approvedAmount ?? b.ApprovedAmount ?? 0) - legacy));
        unassignedProjectTransfers -= transfer;
        return legacy + transfer;
      });
      $('#budgetBody').innerHTML = visibleBudgetRows.map((b, index) => {
        const allocated = b._projectFunding
          ? Math.max(0, projectFunding - fundingValue('available', 'Available'))
          : rowAllocations[index];
        const remaining = Number(b.approvedAmount ?? b.ApprovedAmount ?? 0) - allocated;
        const versions = b.versions || b.Versions || [];
        const latestVersion = [...versions].sort((a, z) => Number(z.versionNo ?? z.VersionNo) - Number(a.versionNo ?? a.VersionNo))[0];
        const versionNo = latestVersion?.versionNo ?? latestVersion?.VersionNo;
        const versionLabel = latestVersion?.versionLabel ?? latestVersion?.VersionLabel ?? (versionNo ? `v${versionNo}` : '—');
        const createdAt = b.created_at ?? b.createdAt ?? b.CreatedAt;
        const createdAtLabel = createdAt && !Number.isNaN(Date.parse(createdAt)) ? new Date(createdAt).toLocaleString() : '—';
        const canUpdate = canUpdateBudget;
        const canDelete = !wtCan || wtCan('Budgets', 'delete', Number(pid));
        const actions = b._projectFunding
          ? '<span class="badge">Parent allocation</span>'
          : `<button class="btn sm" title="View history" aria-label="View history" onclick="WTPages.openBudgetHistory(${b.id})"><i class="fa-solid fa-clock-rotate-left"></i></button> ${canReviseBudget ? `<button class="btn sm" title="Revise budget" aria-label="Revise budget" onclick="WTPages.openBudgetRevision(${b.id})"><i class="fa-solid fa-arrows-rotate"></i></button>` : ''} ${canAllocateBudget ? `<button class="btn sm" title="Allocate budget" aria-label="Allocate budget" onclick="WTPages.openAllocationModal(${b.id})"><i class="fa-solid fa-diagram-project"></i></button>` : ''} ${canUpdate ? `<button class="btn sm" title="Edit budget" aria-label="Edit budget" onclick="WTPages.openBudgetModal(${b.id})"><i class="fa-solid fa-pen"></i></button>` : ''} ${canDelete ? `<button class="btn sm danger" title="Delete budget" aria-label="Delete budget" onclick="WTPages.deleteBudget(${b.id}, '${esc(b.name)}')"><i class="fa-solid fa-trash"></i></button>` : ''}`;
        return `<tr><td>${b.id || '—'}</td><td>${esc(b.name)}</td>
          <td>${esc(b.currency || 'USD')} ${Number(b.approvedAmount || 0).toLocaleString('en-US')}</td>
          <td>${esc(b.currency || 'USD')} ${allocated.toLocaleString('en-US')}</td><td>${esc(b.currency || 'USD')} ${remaining.toLocaleString('en-US')}</td>
          <td>${esc(b.currency || b.Currency || 'USD')}</td><td>${esc(versionLabel)}</td><td>${esc(createdAtLabel)}</td>
          <td><button class="btn sm" title="View attachment history" onclick="WTPages.openAttachmentHistory('budget', ${b.id}, ${canUpdate})"><i class="fa-solid fa-paperclip"></i> ${(b.attachments || b.Attachments || []).length}</button></td>
          <td class="table-actions">${taskRowActionMenu(actions)}</td></tr>`;
      }).join('') || emptyRow(10, 'No budgets');
      const allocationMap = new Map();
      const allocationSources = new Map();
      for (const b of budgets || []) for (const a of (b.allocations || b.Allocations || [])) {
        const centerId = Number(a.costCenterId ?? a.CostCenterId), amount = Number(a.allocatedAmount ?? a.AllocatedAmount ?? 0);
        allocationMap.set(centerId, (allocationMap.get(centerId) || 0) + amount);
        const source = `${b.name || b.Name}: ${b.currency || b.Currency || 'USD'} ${amount.toLocaleString('en-US')}${a.remarks || a.Remarks ? ` · ${a.remarks || a.Remarks}` : ''}`;
        allocationSources.set(centerId, [...(allocationSources.get(centerId) || []), source]);
      }
      const projectTransfers = await Promise.all((ccs || []).filter(c => Number(c.projectId) && Number(c.projectId) !== Number(pid)).map(async c => [Number(c.projectId), await WisetrackAPI.getProjectBudgetAllocationSummary(Number(c.projectId)).catch(() => null)]));
      const transferByProject = new Map(projectTransfers);
      const ownApprovedFunding = budgetRows.reduce((sum, b) => sum + Number(b.approvedAmount ?? b.ApprovedAmount ?? 0), 0);
      $('#ccBody').innerHTML = (ccs || []).map(c => {
        const rollup = ragByCenter.get(c.id) || {};
        const legacyAllocated = allocationMap.get(Number(c.id)) || 0;
        const childSummary = transferByProject.get(Number(c.projectId));
        const incomingTransfers = (childSummary?.history || childSummary?.History || []).filter(t => Number(t.toProjectId ?? t.ToProjectId) === Number(c.projectId));
        const transferred = incomingTransfers.reduce((sum, t) => sum + Number(t.amount ?? t.Amount ?? 0), 0);
        const allocated = legacyAllocated + transferred;
        const sourceTitle = [...(allocationSources.get(Number(c.id)) || []), ...incomingTransfers.map(t => `${t.fromProjectName || t.FromProjectName || 'Parent project'} → ${c.name}: ${t.currency || t.Currency || 'USD'} ${Number(t.amount ?? t.Amount ?? 0).toLocaleString('en-US')}${t.remarks || t.Remarks ? ` · ${t.remarks || t.Remarks}` : ''}`)].join('\n');
        const status = rollup.ragStatus || 'Green';
        const ccProjectId = Number(c.projectId || pid);
        const canEditCenter = !wtCan || wtCan('Budgets', 'update', ccProjectId);
        const canDeleteCenter = !wtCan || wtCan('Budgets', 'delete', ccProjectId);
        const rollupBudget = Number(rollup.budget ?? rollup.Budget ?? 0);
        // A project's approved budget is available to its own cost center even
        // when nobody has created an explicit BudgetAllocation record.
        // Rows represent each project's own funding. The parent summary can also
        // include deeper descendants, so using TotalFunding here would double count.
        const childFunding = Number(childSummary?.projectFunding ?? childSummary?.ProjectFunding
          ?? childSummary?.totalFunding ?? childSummary?.TotalFunding ?? 0);
        const centerBudget = ccProjectId === Number(pid)
          ? Math.max(rollupBudget, ownApprovedFunding)
          : Math.max(allocated, rollupBudget, childFunding);
        const childNameArg = esc(JSON.stringify(String(c.name || '')));
        const childHistoryButton = ccProjectId !== Number(pid)
          ? `<button class="btn sm" title="View project budget history" aria-label="View project budget history" onclick="WTPages.openChildBudgetHistory(${ccProjectId}, ${childNameArg})"><i class="fa-solid fa-clock-rotate-left"></i></button>`
          : '';
        const budgetAmount = Number(c.budgetAmount ?? c.BudgetAmount ?? centerBudget);
        const used = Number(rollup.actualSpend ?? rollup.ActualSpend ?? 0);
        const balance = budgetAmount - used;
        const budgetStatus = used > budgetAmount ? 'Over Budget' : used < budgetAmount ? 'Under Budget' : 'On Budget';
        const ccActions = `${canEditCenter ? `<button class="btn sm" type="button" onclick="WTPages.openCostCenterModal(${c.id})"><i class="fa-solid fa-pen"></i> Edit</button>` : ''}${canReviseBudget ? `<button class="btn sm" type="button" onclick="WTPages.openCostCenterBudgetRevision(${c.id})"><i class="fa-solid fa-arrows-rotate"></i> Revise budget</button>` : ''}<button class="btn sm" type="button" onclick="WTPages.openCostCenterBudgetHistory(${c.id})"><i class="fa-solid fa-clock-rotate-left"></i> History</button>${canDeleteCenter ? `<button class="btn sm danger" type="button" onclick="WTPages.deleteCC(${c.id})"><i class="fa-solid fa-trash"></i> Delete</button>` : ''}`;
        return `<tr><td>${esc(costCenterDisplayName(c.name))}</td><td>${esc(budgets?.[0]?.currency || fundingCurrency || 'USD')} ${budgetAmount.toLocaleString('en-US')}</td><td>${esc(budgets?.[0]?.currency || 'USD')} ${used.toLocaleString('en-US')}</td><td>${esc(budgets?.[0]?.currency || 'USD')} ${balance.toLocaleString('en-US')}</td><td><span class="badge ${budgetStatus === 'Over Budget' ? 'red' : budgetStatus === 'Under Budget' ? 'green' : 'amber'}">${esc(budgetStatus)}</span></td><td class="table-actions">${taskRowActionMenu(ccActions)}</td></tr>`;
      }).join('') || emptyRow(6, 'No cost centres. Add one to get started.');
    } catch (e) {
      $('#budgetBody').innerHTML = errRow(9, e);
      $('#ccBody').innerHTML = errRow(6, e);
      showToast(e.message, 'danger');
    }
  }

  async function openBudgetModal(id = null) {
    const pid = await selectedProjectId();
    const budget = id ? (await WisetrackAPI.getBudgets(pid)).find(b => Number(b.id) === Number(id)) : null;
    if (id && !budget) { showToast('Budget not found', 'danger'); return; }
    const project = await WisetrackAPI.getProject(pid);
    const currency = String(project.currency || project.Currency || budget?.currency || 'USD').toUpperCase();
    budgetFormQueuedFiles = [];
    openModal(budget ? 'Edit Budget' : 'Create Budget', `
      <form onsubmit="WTPages.saveBudget(event)">
        <input type="hidden" id="bProj" value="${pid}">
        <input type="hidden" id="bId" value="${budget?.id || ''}">
        <div class="form-grid">
          <div class="field full"><label>Name *</label><input id="bName" value="${esc(budget?.name || '')}" required></div>
          <div class="field"><label>Approved Amount *</label><input id="bAmt" type="number" step="0.01" value="${budget?.approvedAmount ?? ''}" required></div>
          <div class="field"><label>Currency</label><input id="bCur" value="${esc(currency)}" readonly><small class="card-subtitle">Budget currency follows the project currency.</small></div>
          ${budget ? '<div class="field full"><label>Reason for baseline change (required if amount/currency changes)</label><input id="bReason" maxlength="2000"></div>' : ''}
          <div class="field full"><label>Attachment ${budget ? '(optional; adds to file history)' : '*'} (multiple files, up to 25 MB each)</label>${budget ? `<small class="card-subtitle">${(budget.attachments || budget.Attachments || []).length} saved file(s). Existing files stay in history. Add files here only when needed.</small>` : '<small class="card-subtitle">Attach at least one file when creating a budget.</small>'}<input id="bAttachment" type="file" accept=".jpg,.jpeg,.webp,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" multiple onchange="WTPages.previewBudgetFiles(this)" ${budget ? '' : 'required'}><small class="card-subtitle">Select files one by one if needed. Allowed: JPG, JPEG, WEBP, PDF, DOC, DOCX, XLS, XLSX, CSV, TXT. Up to 10 files.</small><div id="budgetAttachmentPreview" style="display:grid;gap:8px;margin-top:8px"></div></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  function previewBudgetFiles(input) {
    const preview = $('#budgetAttachmentPreview');
    if (!preview || !input) return;
    const pickedFiles = Array.from(input.files || []);
    const seen = new Set(budgetFormQueuedFiles.map(file => `${file.name}\u0000${file.size}\u0000${file.lastModified}`));
    pickedFiles.forEach(file => {
      const key = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
      if (!seen.has(key)) { budgetFormQueuedFiles.push(file); seen.add(key); }
    });
    const transfer = new DataTransfer();
    budgetFormQueuedFiles.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    preview.innerHTML = budgetFormQueuedFiles.map((file, index) => `<div style="display:flex;align-items:center;gap:10px;padding:7px;border:1px solid var(--border-color);border-radius:6px"><i class="fa-regular fa-file" style="font-size:20px;width:32px;text-align:center"></i><span style="flex:1">${esc(file.name)} <small style="color:var(--text-muted)">(${(file.size / 1024 / 1024).toFixed(2)} MB)</small></span><button class="btn sm danger" type="button" title="Remove selected file" aria-label="Remove selected file" onclick="WTPages.removeBudgetFile(${index})"><i class="fa-solid fa-xmark"></i></button></div>`).join('');
  }

  function removeBudgetFile(index) {
    const input = $('#bAttachment');
    if (!input) return;
    budgetFormQueuedFiles = budgetFormQueuedFiles.filter((_, currentIndex) => currentIndex !== index);
    const transfer = new DataTransfer();
    budgetFormQueuedFiles.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    previewBudgetFiles(input);
  }

  async function saveBudget(e) {
    e.preventDefault();
    try {
      const id = Number($('#bId')?.value) || 0;
      const payload = new FormData();
      payload.append('projectId', $('#bProj').value);
      payload.append('name', $('#bName').value.trim());
      payload.append('approvedAmount', $('#bAmt').value);
      payload.append('currency', $('#bCur').value.trim() || 'USD');
      payload.append('remarks', $('#bReason')?.value.trim() || '');
      for (const file of $('#bAttachment').files) payload.append('attachments', file);
      if (id) await WisetrackAPI.updateBudget(id, payload);
      else await WisetrackAPI.createBudget(payload);
      closeModal(); showToast(id ? 'Budget updated' : 'Budget created'); await pageBudget();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteBudget(id, name) {
    if (!confirm(`Delete budget "${name || id}" and its allocations/version history?`)) return;
    try { await WisetrackAPI.deleteBudget(id); showToast('Budget deleted'); await pageBudget(); }
    catch (err) { showToast(err.message, 'danger'); }
  }

  async function reviseBudget(id) {
    await openBudgetRevision(id);
  }

  async function openBudgetRevision(id) {
    const pid = await selectedProjectId();
    try {
      const budgets = await WisetrackAPI.getBudgets(pid);
      const budget = (budgets || []).find(b => b.id === id);
      if (!budget) throw new Error('Budget not found');
      budgetRevisionQueuedFiles = [];
      openModal('Revise Approved Budget', `<form onsubmit="WTPages.saveBudgetRevision(event)">
        <input type="hidden" id="revisionBudgetId" value="${id}">
        <p class="card-subtitle">Current approved amount: ${esc(budget.currency || 'USD')} ${Number(budget.approvedAmount || 0).toLocaleString('en-US')}</p>
        <div class="field"><label>Revised Budget *</label><input id="revisionAmount" type="number" min="0.01" step="0.01" value="${Number(budget.approvedAmount || 0)}" required></div>
        <div class="field"><label>Revision Reason *</label><textarea id="revisionReason" rows="3" maxlength="2000" required></textarea></div>
        <div class="field"><label>Attachments (optional)</label><input id="revisionAttachments" type="file" multiple accept=".jpg,.jpeg,.webp,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" onchange="WTPages.previewBudgetRevisionFiles(this)"><small class="card-subtitle">Select multiple files: JPG, JPEG, WEBP, PDF, DOC, DOCX, XLS, XLSX, CSV, or TXT. Up to 10 files, 25 MB each.</small><div id="revisionAttachmentPreview" style="display:grid;gap:8px;margin-top:8px"></div></div>
        <p class="card-subtitle">Approver will be recorded as the signed-in user authorized to revise this budget.</p>
        <div id="revisionUploadStatus" role="status" aria-live="polite" style="display:none;margin-top:10px;color:var(--text-muted)"><i class="fa-solid fa-spinner fa-spin"></i> Uploading attachments and saving revision...</div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button id="revisionSaveButton" class="btn primary" type="submit">Approve Revision</button></div></form>`);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  function previewBudgetRevisionFiles(input) {
    const preview = $('#revisionAttachmentPreview');
    if (!preview || !input) return;
    const pickedFiles = Array.from(input.files || []);
    const seen = new Set(budgetRevisionQueuedFiles.map(file => `${file.name}\u0000${file.size}\u0000${file.lastModified}`));
    pickedFiles.forEach(file => {
      const key = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
      if (!seen.has(key)) { budgetRevisionQueuedFiles.push(file); seen.add(key); }
    });
    const transfer = new DataTransfer();
    budgetRevisionQueuedFiles.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    preview.innerHTML = budgetRevisionQueuedFiles.map((file, index) => `<div style="display:flex;align-items:center;gap:10px;padding:7px;border:1px solid var(--border-color);border-radius:6px"><i class="fa-regular fa-file" style="font-size:20px;width:32px;text-align:center"></i><span style="flex:1">${esc(file.name)} <small style="color:var(--text-muted)">(${(file.size / 1024 / 1024).toFixed(2)} MB)</small></span><button class="btn sm danger" type="button" title="Remove selected file" aria-label="Remove selected file" onclick="WTPages.removeBudgetRevisionFile(${index})"><i class="fa-solid fa-xmark"></i></button></div>`).join('');
  }

  function removeBudgetRevisionFile(index) {
    const input = $('#revisionAttachments');
    if (!input) return;
    budgetRevisionQueuedFiles = budgetRevisionQueuedFiles.filter((_, currentIndex) => currentIndex !== index);
    const transfer = new DataTransfer();
    budgetRevisionQueuedFiles.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    previewBudgetRevisionFiles(input);
  }

  async function saveBudgetRevision(e) {
    e.preventDefault();
    const saveButton = $('#revisionSaveButton');
    const uploadStatus = $('#revisionUploadStatus');
    if (saveButton?.disabled) return;
    if (saveButton) { saveButton.disabled = true; saveButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...'; }
    if (uploadStatus) uploadStatus.style.display = 'block';
    try {
      const payload = new FormData();
      payload.append('totalAmount', $('#revisionAmount').value);
      payload.append('remarks', $('#revisionReason').value.trim());
      for (const file of $('#revisionAttachments').files) payload.append('attachments', file);
      await WisetrackAPI.reviseBudget(Number($('#revisionBudgetId').value), payload);
      closeModal(); showToast('Approved budget revision saved'); await pageBudget();
    } catch (err) {
      if (saveButton) { saveButton.disabled = false; saveButton.textContent = 'Approve Revision'; }
      if (uploadStatus) uploadStatus.style.display = 'none';
      showToast(err.message, 'danger');
    }
  }

  async function openBudgetHistory(id) {
    const pid = await selectedProjectId();
    try {
      const budgets = await WisetrackAPI.getBudgets(pid);
      const budget = (budgets || []).find(b => b.id === id);
      if (!budget) throw new Error('Budget not found');
      const versions = [...(budget.versions || [])].sort((a, z) => Number(a.versionNo) - Number(z.versionNo));
      const latestNo = versions.reduce((n, v) => Math.max(n, Number(v.versionNo ?? v.VersionNo ?? 0)), 0);
      const rows = versions.map((v, index) => {
        const previous = index > 0 ? `${esc(versions[index - 1].currency || budget.currency || 'USD')} ${Number(versions[index - 1].totalAmount || 0).toLocaleString('en-US')}` : '—';
        const versionNo = Number(v.versionNo ?? v.VersionNo ?? 0);
        const versionLabel = v.versionLabel || v.VersionLabel || `v${versionNo}`;
        const isCurrent = versionNo === latestNo;
        return `<tr><td>${esc(versionLabel)}${isCurrent ? ' <span class="badge green">Current approved</span>' : ''}</td>
          <td>${previous}</td><td>${esc(v.currency || budget.currency || 'USD')} ${Number(v.totalAmount || 0).toLocaleString('en-US')}</td>
          <td>${esc(v.remarks || '—')}</td><td>${esc(v.createdAt ? wtFormatDateTime(v.createdAt) : '—')}</td>
          <td>${esc(v.approverName || (v.approverId ? `User #${v.approverId}` : '—'))}</td></tr>`;
      }).join('');
      const latestVersion = versions.find(v => Number(v.versionNo ?? v.VersionNo ?? 0) === latestNo);
      const latestLabel = latestVersion?.versionLabel || latestVersion?.VersionLabel || `v${latestNo || '—'}`;
      openModal(`Budget History · ${esc(budget.name)}`, `<div class="card-subtitle" style="margin-bottom:12px">Current approved version: ${esc(latestLabel)} · ${esc(budget.currency || 'USD')} ${Number(budget.approvedAmount || 0).toLocaleString('en-US')}</div>
        <div class="table-wrap"><table><thead><tr><th>Version</th><th>Previous Budget</th><th>Revised Budget</th><th>Revision Reason</th><th>Revision Date</th><th>Approver</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6">No version history found.</td></tr>'}</tbody></table></div>`);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function openChildBudgetHistory(projectId, projectName) {
    try {
      const budgets = await WisetrackAPI.getBudgets(projectId);
      const history = (budgets || []).flatMap(budget => {
        const versions = budget.versions || budget.Versions || [];
        const latestNo = Math.max(0, ...versions.map(v => Number(v.versionNo ?? v.VersionNo ?? 0)));
        return versions.map(version => ({ budget, version, current: Number(version.versionNo ?? version.VersionNo ?? 0) === latestNo }));
      }).sort((a, b) => new Date(a.version.createdAt || a.version.CreatedAt || 0) - new Date(b.version.createdAt || b.version.CreatedAt || 0));
      const rows = history.map(({ budget, version, current }) => {
        const versionNo = Number(version.versionNo ?? version.VersionNo ?? 0);
        const label = version.versionLabel || version.VersionLabel || `v${versionNo}`;
        const amount = Number(version.totalAmount ?? version.TotalAmount ?? 0);
        const currency = version.currency || version.Currency || budget.currency || budget.Currency || 'USD';
        const createdAt = version.createdAt || version.CreatedAt;
        const approver = version.approverName || version.ApproverName || (version.approverId || version.ApproverId ? `User #${version.approverId || version.ApproverId}` : '—');
        return `<tr><td>${esc(budget.name || budget.Name || 'Budget')}</td><td>${esc(label)}${current ? ' <span class="badge green">Current approved</span>' : ''}</td>
          <td>${esc(currency)} ${amount.toLocaleString('en-US')}</td><td>${esc(version.remarks || version.Remarks || '—')}</td>
          <td>${esc(createdAt ? wtFormatDateTime(createdAt) : '—')}</td><td>${esc(approver)}</td></tr>`;
      }).join('');
      openModal(`Budget History · ${esc(projectName || 'Sub-project')}`, `<div class="table-wrap"><table><thead><tr><th>Budget</th><th>Version</th><th>Approved amount</th><th>Remarks</th><th>Date</th><th>Approver</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No budget history found.</td></tr>'}</tbody></table></div>`);
    } catch (error) { showToast(error.message || 'Could not load project budget history.', 'danger'); }
  }

  async function openAllocationModal(budgetId) {
    const pid = await selectedProjectId();
    try {
      const [budgets, centers] = await Promise.all([WisetrackAPI.getBudgets(pid), WisetrackAPI.getCostCenters(pid)]);
      const budget = (budgets || []).find(b => b.id === budgetId);
      if (!budget) throw new Error('Budget not found');
      const allocated = (budget.allocations || []).reduce((n, a) => n + Number(a.allocatedAmount || 0), 0);
      const options = (centers || []).map(c => `<option value="${c.id}">${esc(costCenterDisplayName(c.name))}${c.projectId !== Number(pid) ? ' (Sub-project cost center)' : ''}</option>`).join('');
      openModal('Allocate Budget to Cost Center', `<form onsubmit="WTPages.saveAllocation(event)">
        <input type="hidden" id="allocBudgetId" value="${budgetId}">
        <p class="card-subtitle">${esc(budget.name)} · Approved ${esc(budget.currency || 'USD')} ${Number(budget.approvedAmount || 0).toLocaleString('en-US')} · Remaining ${esc(budget.currency || 'USD')} ${(Number(budget.approvedAmount || 0) - allocated).toLocaleString('en-US')}</p>
        <div class="field"><label>Cost Center *</label><select id="allocCenter" required>${options}</select></div>
        <div class="field"><label>Amount *</label><input id="allocAmount" type="number" min="0.01" step="0.01" max="${Math.max(0, Number(budget.approvedAmount || 0) - allocated)}" required></div>
        <div class="field"><label>Remarks</label><input id="allocRemarks"></div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Allocate</button></div></form>`);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function saveAllocation(e) {
    e.preventDefault();
    try {
      await WisetrackAPI.allocateBudget({ budgetId: Number($('#allocBudgetId').value), costCenterId: Number($('#allocCenter').value), allocatedAmount: Number($('#allocAmount').value), remarks: $('#allocRemarks').value.trim() || null });
      closeModal(); showToast('Budget allocated'); await pageBudget();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openCostCenterModal(id = null) {
    const pid = await selectedProjectId();
    const existing = id ? (await WisetrackAPI.getCostCenters(pid)).find(c => Number(c.id) === Number(id)) : null;
    if (id && !existing) { showToast('Cost center not found', 'danger'); return; }
    openModal(existing ? 'Edit Cost Center' : 'Cost Center', `
      <form onsubmit="WTPages.saveCC(event)">
        <input type="hidden" id="ccProj" value="${existing?.projectId || pid}">
        <input type="hidden" id="ccId" value="${existing?.id || ''}">
        <div class="form-grid">
          <div class="field"><label>Name *</label><input id="ccName" value="${esc(existing?.name || '')}" required></div>
          <div class="field"><label>Budget Amount *</label><input id="ccBudgetAmount" type="number" min="0" step="0.01" value="${Number(existing?.budgetAmount || 0)}" required></div>
          <div class="field full"><label>Attachment (optional; adds to file history)</label>${existing ? `<small class="card-subtitle">${(existing.attachments || existing.Attachments || []).length} saved file(s). Existing files stay in history. Add files here only when needed.</small>` : ''}<input id="ccAttachment" type="file" accept=".xlsx,.xls,.pdf,.csv,.doc,.docx,.txt" multiple></div>
        </div>
        <p class="card-subtitle" style="margin:8px 0 0">Code auto-assigns (CC-001).</p>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  async function importCostCenters() {
    const pid = await selectedProjectId();
    if (!pid) { showToast('Select a project first.', 'danger'); return; }
    openModal('Import CC Details', `<form onsubmit="WTPages.saveCostCenterImport(event, ${Number(pid)})"><div class="field"><label>CSV file *</label><input id="ccImportFile" type="file" accept=".csv" required></div><small>Required columns: CC Name, Budget Amount</small><div style="margin:10px 0"><button class="btn sm" type="button" onclick="wtDownloadText('cost-centre-import-template.csv','CC Name,Budget Amount\\nExample CC,10000\\n','text/csv;charset=utf-8')">Download CSV template</button></div><div class="modalfoot"><button class="btn primary" type="submit">Import CC Details</button></div></form>`);
  }

  async function saveCostCenterImport(event, projectId) {
    event.preventDefault();
    try {
      const form = new FormData();
      form.append('projectId', String(projectId));
      form.append('file', $('#ccImportFile').files[0]);
      const result = await WisetrackAPI.importCostCenters(projectId, form);
      closeModal(); showToast(`Imported ${result.imported} Cost Centre(s).`); await pageBudget();
    } catch (error) { showToast(error.message || 'CC import failed.', 'danger'); }
  }

  async function saveCC(e) {
    e.preventDefault();
    try {
      const id = Number($('#ccId')?.value) || 0;
      const data = new FormData();
      data.append('projectId', $('#ccProj').value);
      data.append('name', $('#ccName').value.trim());
      data.append('budgetAmount', $('#ccBudgetAmount').value);
      for (const file of $('#ccAttachment').files) data.append('attachments', file);
      if (id) await WisetrackAPI.updateCostCenter(id, data); else await WisetrackAPI.createCostCenter(data);
      closeModal(); showToast(id ? 'Cost center updated' : 'Created'); await pageBudget();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openCostCenterBudgetRevision(id) {
    const pid = await selectedProjectId();
    try {
      const center = (await WisetrackAPI.getCostCenters(pid)).find(item => Number(item.id || item.Id) === Number(id));
      if (!center) throw new Error('Cost Centre not found.');
      openModal('Revise Cost Centre Budget', `<form onsubmit="WTPages.saveCostCenterBudgetRevision(event, ${Number(id)})">
        <div class="form-grid">
          <div class="field"><label>Current Budget</label><input value="${Number(center.budgetAmount ?? center.BudgetAmount ?? 0)}" readonly></div>
          <div class="field"><label>Revised Budget Amount *</label><input id="ccRevisedBudgetAmount" type="number" min="0" step="0.01" value="${Number(center.budgetAmount ?? center.BudgetAmount ?? 0)}" required></div>
          <div class="field full"><label>Revision Reason *</label><textarea id="ccRevisedBudgetReason" rows="3" maxlength="2000" required></textarea></div>
        </div>
        <div class="modalfoot"><button class="btn primary" type="submit">Save revision</button></div>
      </form>`);
    } catch (error) { showToast(error.message || 'Could not load Cost Centre.', 'danger'); }
  }

  async function saveCostCenterBudgetRevision(event, id) {
    event.preventDefault();
    try {
      await WisetrackAPI.reviseCostCenterBudget(id, {
        budgetAmount: Number($('#ccRevisedBudgetAmount').value),
        remarks: $('#ccRevisedBudgetReason').value.trim()
      });
      closeModal(); showToast('Cost Centre budget revision saved.'); await pageBudget();
    } catch (error) { showToast(error.message || 'Could not revise Cost Centre budget.', 'danger'); }
  }

  async function openCostCenterBudgetHistory(id) {
    try {
      const history = await WisetrackAPI.getCostCenterBudgetHistory(id);
      const rows = (history || []).map(item => `<tr><td>${esc(item.createdAt ? wtFormatDateTime(item.createdAt) : '—')}</td><td>${esc(item.action || '—')}</td><td>${esc(item.details || '—')}</td><td>${esc(item.userName || 'System')}</td></tr>`).join('');
      openModal('Cost Centre Budget History', `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Action</th><th>Budget Change / Reason</th><th>Updated By</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No budget history found.</td></tr>'}</tbody></table></div>`);
    } catch (error) { showToast(error.message || 'Could not load budget history.', 'danger'); }
  }

  async function deleteCC(id) {
    if (!confirm('Delete this cost center? This may fail if it is linked to existing cost entries or allocations.')) return;
    try { await WisetrackAPI.deleteCostCenter(id); await pageBudget(); } catch (e) { showToast(e.message, 'danger'); }
  }

  async function openAttachmentHistory(kind, id, canDelete) {
    try {
      const pid = await selectedProjectId();
      const records = kind === 'budget' ? await WisetrackAPI.getBudgets(pid) : await WisetrackAPI.getCostCenters(pid);
      const owner = (records || []).find(row => Number(row.id ?? row.Id) === Number(id));
      if (!owner) throw new Error('Record not found.');
      const files = owner.attachments || owner.Attachments || [];
      const rows = files.map(file => {
        const fileId = Number(file.id ?? file.Id);
        const fileName = file.fileName || file.FileName || 'Attachment';
        const uploadedAt = file.uploadedAt || file.UploadedAt;
        return `<tr><td>${esc(fileName)}</td><td>${esc(uploadedAt ? wtFormatDateTime(uploadedAt) : '—')}</td><td><button class="btn sm" title="View" onclick="WTPages.openAttachmentFile('${kind}', ${id}, ${fileId}, false)"><i class="fa-solid fa-eye"></i></button> <button class="btn sm" title="Download" onclick="WTPages.openAttachmentFile('${kind}', ${id}, ${fileId}, true)"><i class="fa-solid fa-download"></i></button>${canDelete ? ` <button class="btn sm danger" title="Delete file" onclick="WTPages.deleteAttachment('${kind}', ${id}, ${fileId})"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`;
      }).join('');
      openModal(`Attachment History · ${esc(owner.name || owner.Name || 'Record')}`, `<div class="table-wrap"><table class="table attachment-history-table"><thead><tr><th>File name</th><th>Uploaded date & time</th><th>Options</th></tr></thead><tbody>${rows || '<tr><td colspan="3">No files uploaded.</td></tr>'}</tbody></table></div>`);
    } catch (e) { showToast(e.message || 'Could not load attachment history.', 'danger'); }
  }

  async function openAttachmentFile(kind, id, attachmentId, download) {
    const baseUrl = kind === 'drawing'
      ? (Number(attachmentId) ? `/drawings/${id}/files/${attachmentId}` : `/drawings/${id}/file`)
      : kind === 'budget' ? `/budgets/${id}/attachments/${attachmentId}/file` : `/budgets/cost-centers/${id}/attachments/${attachmentId}/file`;
    try {
      if (download) { await WisetrackAPI.openFile(`${baseUrl}?download=true`); return; }
      const file = await WisetrackAPI.fetchFile(`${baseUrl}?download=true`);
      const extension = file.fileName.split('.').pop().toLowerCase();
      if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(extension)) {
        const objectUrl = URL.createObjectURL(file.blob);
        openModal(`Preview · ${esc(file.fileName)}`, `<div style="display:flex;justify-content:center;align-items:center;min-height:65vh;background:#181818;border-radius:10px;padding:12px"><img src="${objectUrl}" alt="${esc(file.fileName)}" style="max-width:100%;max-height:78vh;object-fit:contain"></div><div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn" onclick="WTPages.openAttachmentFile('${esc(kind)}', ${Number(id)}, ${Number(attachmentId)}, true)"><i class="fa-solid fa-download"></i> Download</button></div>`, '', 'attachment-preview-modal');
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10 * 60 * 1000);
      } else if (extension === 'pdf') {
        const objectUrl = URL.createObjectURL(file.blob);
        openModal(`Preview · ${esc(file.fileName)}`, `<iframe class="attachment-preview-frame" src="${objectUrl}" title="${esc(file.fileName)}"></iframe>`, '', 'attachment-preview-modal');
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10 * 60 * 1000);
      } else if (extension === 'csv' || extension === 'txt') {
        const content = await file.blob.text();
        if (extension === 'txt') {
          openModal(`Preview · ${esc(file.fileName)}`, `<pre class="attachment-text-preview">${esc(content.slice(0, 1_000_000))}${content.length > 1_000_000 ? '\n\nPreview limited to first 1 MB.' : ''}</pre>`, '', 'attachment-preview-modal');
        } else if (content.length > 1_000_000) {
          openModal(`Preview · ${esc(file.fileName)}`, '<p>This CSV is larger than 1 MB. Download it to view the full file.</p>', '', 'attachment-preview-modal');
        } else {
          const records = parseAttachmentCsv(content).slice(0, 500);
          const columns = records[0] || [];
          const tableRows = records.slice(1).map(record => `<tr>${columns.map((_, index) => `<td>${esc(record[index] || '')}</td>`).join('')}</tr>`).join('');
          const truncation = records.length > 500 ? '<p class="card-subtitle">Preview limited to first 500 rows.</p>' : '';
          openModal(`Preview · ${esc(file.fileName)}`, `${truncation}<div class="table-wrap"><table class="table attachment-preview-table"><thead><tr>${columns.map(column => `<th>${esc(column)}</th>`).join('')}</tr></thead><tbody>${tableRows || `<tr><td colspan="${columns.length || 1}">No data rows.</td></tr>`}</tbody></table></div>`, '', 'attachment-preview-modal');
        }
      } else if (extension === 'xlsx' || extension === 'xls') {
        if (!window.XLSX) await loadMilestoneImportScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
        const workbook = XLSX.read(await file.blob.arrayBuffer(), { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const records = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false }).slice(0, 501);
        const columns = records[0] || [];
        const tableRows = records.slice(1, 501).map(record => `<tr>${columns.map((_, index) => `<td>${esc(record[index] ?? '')}</td>`).join('')}</tr>`).join('');
        const truncation = records.length > 500 ? '<p class="card-subtitle">Preview limited to first 500 rows.</p>' : '';
        openModal(`Preview · ${esc(file.fileName)}`, `${truncation}<div class="table-wrap"><table class="table attachment-preview-table"><thead><tr>${columns.map(column => `<th>${esc(column ?? '')}</th>`).join('')}</tr></thead><tbody>${tableRows || `<tr><td colspan="${columns.length || 1}">No data rows.</td></tr>`}</tbody></table></div>`, '', 'attachment-preview-modal');
      } else if (extension === 'docx') {
        if (!window.mammoth) await loadMilestoneImportScript('https://cdn.jsdelivr.net/npm/mammoth@1.13.0/mammoth.browser.min.js');
        const result = await mammoth.convertToHtml({ arrayBuffer: await file.blob.arrayBuffer() });
        openModal(`Preview · ${esc(file.fileName)}`, `<article class="attachment-document-preview">${sanitizeAttachmentPreviewHtml(result.value)}</article>`, '', 'attachment-preview-modal');
      } else if (extension === 'doc') {
        if (!window.docToText) await loadMilestoneImportScript('https://cdn.jsdelivr.net/gh/Alpaq92/JSDoc@main/src/docToText.js');
        const html = docToText.html(await file.blob.arrayBuffer());
        if (html == null) throw new Error('This legacy Word file cannot be previewed. Try downloading it.');
        openModal(`Preview · ${esc(file.fileName)}`, `<article class="attachment-document-preview">${sanitizeAttachmentPreviewHtml(html)}</article>`, '', 'attachment-preview-modal');
      } else if (extension === 'dwg' || extension === 'dxf') {
        await renderCadPreview(file, extension, kind, id, attachmentId);
      } else {
        openModal(`Preview · ${esc(file.fileName)}`, '<p>This file format cannot be previewed in the browser. Use Download to open it in the appropriate application.</p>', '', 'attachment-preview-modal');
      }
    }
    catch (e) { showToast(e.message || 'Could not open attachment.', 'danger'); }
  }

  // AutoCAD (DWG/DXF) preview. LibreDWG compiled to WebAssembly parses the file in the browser and
  // converts it to SVG; the drawing is never sent to a third-party service. The viewer (~8 MB) loads on first use.
  const LIBREDWG_BASE_URL = 'https://cdn.jsdelivr.net/npm/@mlightcad/libredwg-web@0.8.9';
  let libreDwgLoader = null;
  function loadLibreDwg() {
    if (!libreDwgLoader) {
      libreDwgLoader = import(`${LIBREDWG_BASE_URL}/dist/libredwg-web.js`)
        .then(async module => ({ module, libredwg: await module.LibreDwg.create(`${LIBREDWG_BASE_URL}/wasm`) }))
        .catch(error => {
          libreDwgLoader = null;
          console.error('AutoCAD viewer failed to load', error);
          throw new Error('The AutoCAD viewer could not load. Check your internet connection, or download the file to open it in AutoCAD / DWG TrueView.');
        });
    }
    return libreDwgLoader;
  }

  async function renderCadPreview(file, extension, kind, id, attachmentId) {
    const title = `Preview · ${esc(file.fileName)}`;
    const downloadButton = `<button class="btn" onclick="WTPages.openAttachmentFile('${esc(kind)}', ${Number(id)}, ${Number(attachmentId)}, true)"><i class="fa-solid fa-download"></i> Download</button>`;
    openModal(title, `<div class="cad-preview-status"><i class="fa-solid fa-spinner fa-spin"></i> Opening ${esc(extension.toUpperCase())} drawing… The first preview downloads the AutoCAD viewer and can take a few seconds.</div>`, '', 'attachment-preview-modal');
    let svg;
    try {
      const { module, libredwg } = await loadLibreDwg();
      const fileType = extension === 'dxf' ? module.Dwg_File_Type.DXF : module.Dwg_File_Type.DWG;
      const data = libredwg.dwg_read_data(await file.blob.arrayBuffer(), fileType);
      if (data == null) throw new Error('This drawing could not be read. It may use an unsupported AutoCAD version.');
      try { svg = libredwg.dwg_to_svg(libredwg.convert(data)); }
      finally { libredwg.dwg_free(data); }
      if (!svg || !svg.includes('<svg')) throw new Error('This drawing has no visible model-space entities to preview.');
    } catch (error) {
      openModal(title, `<p>${esc(error.message || 'This drawing could not be previewed.')}</p><p class="card-subtitle">Download the file to open it in AutoCAD or the free Autodesk DWG TrueView.</p><div style="display:flex;justify-content:flex-end;margin-top:12px">${downloadButton}</div>`, '', 'attachment-preview-modal');
      return;
    }
    // Render through <img> so text taken from the drawing can never run as script in the page.
    const objectUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    openModal(title, `
      <div class="cad-preview-toolbar">
        <button class="btn sm" type="button" data-cad-zoom="in" title="Zoom in" aria-label="Zoom in"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
        <button class="btn sm" type="button" data-cad-zoom="out" title="Zoom out" aria-label="Zoom out"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
        <button class="btn sm" type="button" data-cad-zoom="fit" title="Fit to screen" aria-label="Fit to screen"><i class="fa-solid fa-expand"></i> Fit</button>
        <small class="card-subtitle">Scroll to zoom, drag to pan. Shows model space; layouts, xrefs and some fonts may differ from AutoCAD.</small>
        <span style="flex:1"></span>${downloadButton}
      </div>
      <div class="cad-preview-stage" id="cadPreviewStage"><img id="cadPreviewImage" src="${objectUrl}" alt="${esc(file.fileName)}" draggable="false"></div>`, '', 'attachment-preview-modal');
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10 * 60 * 1000);
    initCadPanZoom($('#cadPreviewStage'), $('#cadPreviewImage'));
  }

  function initCadPanZoom(stage, image) {
    if (!stage || !image) return;
    let scale = 1, x = 0, y = 0, drag = null;
    const apply = () => { image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; };
    const fit = () => {
      const width = image.naturalWidth || 1, height = image.naturalHeight || 1;
      scale = Math.min(stage.clientWidth / width, stage.clientHeight / height) * 0.95;
      x = (stage.clientWidth - width * scale) / 2; y = (stage.clientHeight - height * scale) / 2; apply();
    };
    const zoomAt = (factor, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) => {
      const next = Math.min(Math.max(scale * factor, 0.001), 1000);
      x = cx - (cx - x) * (next / scale); y = cy - (cy - y) * (next / scale); scale = next; apply();
    };
    image.addEventListener('load', fit);
    image.addEventListener('error', () => { stage.innerHTML = '<p style="padding:16px;color:#1f2937">The converted drawing could not be displayed. Download the file to open it in AutoCAD.</p>'; });
    if (image.complete && image.naturalWidth) fit();
    stage.addEventListener('wheel', event => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      zoomAt(event.deltaY < 0 ? 1.2 : 1 / 1.2, event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
    stage.addEventListener('pointerdown', event => { drag = { px: event.clientX, py: event.clientY, x, y }; stage.setPointerCapture(event.pointerId); });
    stage.addEventListener('pointermove', event => { if (!drag) return; x = drag.x + event.clientX - drag.px; y = drag.y + event.clientY - drag.py; apply(); });
    stage.addEventListener('pointerup', () => { drag = null; });
    stage.addEventListener('pointercancel', () => { drag = null; });
    document.querySelectorAll('[data-cad-zoom]').forEach(button => button.addEventListener('click', () => {
      const action = button.dataset.cadZoom;
      if (action === 'fit') fit(); else zoomAt(action === 'in' ? 1.25 : 0.8);
    }));
  }

  function parseAttachmentCsv(text) {
    const rows = []; let row = []; let cell = ''; let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { row.push(cell); cell = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); if (row.some(value => value !== '')) rows.push(row);
        row = []; cell = '';
      } else cell += char;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    if (rows[0]?.[0]?.charCodeAt(0) === 0xFEFF) rows[0][0] = rows[0][0].slice(1);
    return rows;
  }

  function sanitizeAttachmentPreviewHtml(source) {
    const parsed = new DOMParser().parseFromString(source || '', 'text/html');
    const allowedTags = new Set(['P', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'A', 'IMG', 'SPAN', 'DIV', 'SUB', 'SUP']);
    const cleanNode = node => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        if (!allowedTags.has(child.tagName)) {
          child.replaceWith(document.createTextNode(child.textContent || ''));
          continue;
        }
        const tag = child.tagName;
        const src = tag === 'IMG' && /^data:image\/(png|jpeg|gif);base64,/i.test(child.getAttribute('src') || '') ? child.getAttribute('src') : null;
        const href = tag === 'A' && /^(https?:|mailto:)/i.test(child.getAttribute('href') || '') ? child.getAttribute('href') : null;
        for (const attribute of [...child.attributes]) child.removeAttribute(attribute.name);
        if (src) child.setAttribute('src', src);
        if (href) { child.setAttribute('href', href); child.setAttribute('target', '_blank'); child.setAttribute('rel', 'noopener noreferrer'); }
        cleanNode(child);
      }
    };
    cleanNode(parsed.body);
    return parsed.body.innerHTML;
  }

  async function deleteAttachment(kind, id, attachmentId) {
    if (!confirm('Delete this attachment permanently?')) return;
    try {
      if (kind === 'budget') await WisetrackAPI.deleteBudgetAttachment(id, attachmentId);
      else await WisetrackAPI.deleteCostCenterAttachment(id, attachmentId);
      await pageBudget();
      await openAttachmentHistory(kind, id, true);
      showToast('Attachment deleted.');
    } catch (e) { showToast(e.message || 'Could not delete attachment.', 'danger'); }
  }

  // ---------- COSTS ----------
  let pendingCostImportRows = [];
  let costImportBoqItemNames = new Map();
  let costImportCentersByName = new Map();
  let costImportRawRows = [];
  let costImportHeaders = [];
  let costImportMappings = {};
  let costImportLockedMappings = new Set();
  const COST_IMPORT_FIELDS = [
    { key: 'amount', label: 'Amount', required: true, aliases: ['amount', 'costamount', 'total'] },
    { key: 'date', label: 'Date', aliases: ['costdate', 'purchasedate', 'date'] },
    { key: 'boqItem', label: 'Item Name / BOQ Item', aliases: ['boqitemname', 'itemname', 'boqitem', 'item'] },
    { key: 'costCenter', label: 'Cost Centre', required: true, aliases: ['costcentre', 'costcenter', 'cc', 'ccname'] },
    { key: 'vendor', label: 'Vendor', aliases: ['vendor', 'supplier'] },
    { key: 'remark', label: 'Remark', aliases: ['remark', 'remarks', 'description', 'reference'] }
  ];

  async function openCostImportModal() {
    const projectId = await selectedProjectId();
    if (!projectId) { showToast('Select a project first.', 'danger'); return; }
    costImportBoqItemNames = new Map();
    costImportCentersByName = new Map((await WisetrackAPI.getCostCenters(projectId).catch(() => [])).map(c => [String(c.name || c.Name).trim().toLowerCase(), Number(c.id || c.Id)]));
    try {
      const boqs = await WisetrackAPI.getBoqs(projectId);
      (boqs || []).forEach(boq => (boq.versions || boq.Versions || []).forEach(version =>
        (version.items || version.Items || []).forEach(item => {
          const id = item.id ?? item.Id;
          const name = item.itemName || item.ItemName || item.item?.name || item.Item?.Name || item.description || item.Description;
          if (id != null && name) costImportBoqItemNames.set(String(name).trim().toLowerCase(), id);
        })
      ));
    } catch { /* BOQ item names remain optional if the project has no visible BOQ. */ }
    openModal('Import Purchase / Actual Cost CSV', `
      <form onsubmit="WTPages.saveCostImport(event)">
        <div class="form-grid">
          <div class="field"><label>Entry type</label><select id="ciType" disabled><option value="Actual" selected>Actual</option></select></div>
          <div class="field"><label>CSV file *</label><input id="ciFile" type="file" accept=".csv,.tsv,.txt" required onchange="WTPages.previewCostImport(this)"></div>
          <div class="field full"><small>Map your file columns below. Amount is required. Item Name is free text; it links to a BOQ line when the name matches, otherwise it is saved as the cost description. Dates may use YYYY-MM-DD or DD-MM-YYYY.</small></div>
        </div>
        <button class="btn sm" type="button" onclick="wtDownloadText('wisetrack-cost-import-template.csv','Amount,Date,BOQ Item Name,Cost Centre,Vendor,Remark\\n','text/csv;charset=utf-8')">Download CSV template</button>
        <div id="ciMapping" style="margin-top:12px"></div>
        <div id="ciPreview" style="margin-top:12px;color:var(--text-muted)">Choose a file to preview rows.</div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Import rows</button></div>
      </form>`);
  }

  async function previewCostImport(input) {
    pendingCostImportRows = [];
    costImportRawRows = [];
    costImportHeaders = [];
    costImportMappings = {};
    costImportLockedMappings = new Set();
    const file = input.files?.[0];
    if (!file) return;
    try {
      costImportRawRows = wtParseFlexibleTable(await file.text());
      costImportHeaders = costImportRawRows.length ? Object.keys(costImportRawRows[0]) : [];
      if (!costImportRawRows.length || !costImportHeaders.length) throw new Error('The selected file has no data rows or headers.');
      COST_IMPORT_FIELDS.forEach(field => {
        const match = costImportHeaders.find(header => field.aliases.includes(wtNormHeader(header)) && !Object.values(costImportMappings).includes(header));
        if (match) { costImportMappings[field.key] = match; costImportLockedMappings.add(field.key); }
      });
      renderCostImportMapping();
      rebuildCostImportRows();
    } catch (err) {
      $('#ciMapping').innerHTML = '';
      $('#ciPreview').innerHTML = `<span style="color:#dc2626">${esc(err.message)}</span>`;
    }
  }

  function renderCostImportMapping() {
    const target = $('#ciMapping');
    if (!target) return;
    target.innerHTML = `<div style="font-weight:700;margin-bottom:6px">Match file columns</div><div style="display:grid;grid-template-columns:minmax(130px,1fr) minmax(180px,1.4fr);gap:8px 12px;align-items:center">${COST_IMPORT_FIELDS.map(field => {
      const selected = costImportMappings[field.key] || '';
      const locked = costImportLockedMappings.has(field.key);
      return `<label for="ciMap_${field.key}">${esc(field.label)}${field.required ? ' *' : ''}</label><select id="ciMap_${field.key}" ${locked ? 'disabled' : ''} onchange="WTPages.changeCostImportMapping('${field.key}',this.value)"><option value="">Not mapped</option>${costImportHeaders.map(header => `<option value="${esc(header)}" ${selected === header ? 'selected' : ''}>${esc(header)}</option>`).join('')}</select>`;
    }).join('')}</div><small style="display:block;margin-top:6px;color:var(--text-muted)">Automatically matched columns are locked. Choose a source column for any field that is not mapped.</small>`;
  }

  function changeCostImportMapping(fieldKey, sourceHeader) {
    const field = COST_IMPORT_FIELDS.find(item => item.key === fieldKey);
    if (!field || costImportLockedMappings.has(fieldKey)) return;
    if (sourceHeader && Object.entries(costImportMappings).some(([key, value]) => key !== fieldKey && value === sourceHeader)) {
      showToast('That file column is already mapped to another field.', 'danger');
      renderCostImportMapping();
      return;
    }
    if (sourceHeader) { costImportMappings[fieldKey] = sourceHeader; costImportLockedMappings.add(fieldKey); }
    else delete costImportMappings[fieldKey];
    renderCostImportMapping();
    rebuildCostImportRows();
  }

  function rebuildCostImportRows() {
    if (!costImportRawRows.length) return;
    const getValue = (row, field) => costImportMappings[field] ? (row[costImportMappings[field]] ?? '') : '';
    pendingCostImportRows = costImportRawRows.map((r, index) => {
        const amountText = getValue(r, 'amount');
        const dateText = String(getValue(r, 'date') || '').trim();
        const boqName = String(getValue(r, 'boqItem') || '').trim();
        const ccName = String(getValue(r, 'costCenter') || '').trim();
        const costCenterId = costImportCentersByName.get(ccName.toLowerCase()) || null;
        const amount = Number(String(amountText).replace(/[,MVR $ ]/g, ''));
        const boqItemId = boqName ? (costImportBoqItemNames.get(boqName.toLowerCase()) ?? null) : null;
        const isoDate = /^\d{2}-\d{2}-\d{4}$/.test(dateText)
          ? `${dateText.slice(6, 10)}-${dateText.slice(3, 5)}-${dateText.slice(0, 2)}` : dateText;
        const parsedDate = isoDate ? new Date(`${isoDate}T00:00:00Z`) : null;
        const validDate = !dateText || (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)
          && !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === isoDate);
        const errors = [];
        if (!costImportMappings.amount) errors.push('Map the required Amount column');
        if (!costImportMappings.costCenter || !costCenterId) errors.push('Specify a valid Cost Centre for this row');
        if (!Number.isFinite(amount) || amount <= 0) errors.push('Amount must be greater than zero');
        if (!validDate) errors.push('Date must use YYYY-MM-DD or DD-MM-YYYY');
        const remark = String(getValue(r, 'remark') || '').trim();
        const description = [boqItemId == null ? boqName : '', remark].filter(Boolean).join(' — ') || null;
        return {
          rowNo: index + 2, amount, costDate: validDate && dateText ? isoDate : null, boqItemId, costCenterId,
          vendor: getValue(r, 'vendor') || null,
          description,
          errors
        };
      });
      const invalid = pendingCostImportRows.filter(r => r.errors.length).length;
      $('#ciPreview').innerHTML = `<b>${pendingCostImportRows.length} rows found</b> · ${invalid} need correction` +
        (pendingCostImportRows.length ? `<div style="max-height:160px;overflow:auto;margin-top:8px">${pendingCostImportRows.slice(0, 20).map(r => `<div>Row ${r.rowNo}: ${r.errors.length ? `<span style="color:#dc2626">${esc(r.errors.join('; '))}</span>` : 'Ready'}</div>`).join('')}</div>` : '');
  }

  async function saveCostImport(e) {
    e.preventDefault();
    if (!pendingCostImportRows.length) { showToast('Choose a CSV file with cost rows.', 'danger'); return; }
    const invalid = pendingCostImportRows.filter(r => r.errors.length);
    if (invalid.length) { showToast(`Fix invalid CSV rows first (${invalid.length}).`, 'danger'); return; }
    const projectId = await selectedProjectId();
    try {
      const result = await WisetrackAPI.importCosts({
        projectId: Number(projectId), type: 'Actual',
        rows: pendingCostImportRows.map(({ rowNo, errors, ...row }) => row)
      });
      pendingCostImportRows = [];
      closeModal();
      if (result.errors?.length) {
        openModal('Cost import results', `<p><b>${result.imported} imported</b>, ${result.skipped} skipped.</p><ul>${result.errors.map(error => `<li>${esc(error)}</li>`).join('')}</ul>`);
      } else showToast(`Imported ${result.imported} row(s).`, 'success');
      await pageCosts();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function pageCosts() {
    const el = root();
    const pid = await selectedProjectId();
    const canCreateCost = !wtCan || wtCan('Costs', 'edit', Number(pid));
    const canImportCost = typeof wtCanAction !== 'function' || wtCanAction('Costs', 'import', Number(pid));
    el.innerHTML = pageHead('Purchases, Actuals & Variance', '/api/costs',
      ` ${canImportCost ? `<button class="btn" onclick="WTPages.openCostImportModal()">Import CSV Template</button>` : ''}
        ${canCreateCost ? `<button class="btn primary" onclick="WTPages.openActualModal()">+ Actual</button>` : ''}`)
      + `<div class="card" id="varianceBox">Variance loading...</div>`
      + '<h3 style="margin:22px 0 10px">Actual Spent by CC</h3>'
      + tableWrap(['CC Name', 'Budget Amount', 'Actual Cost', 'Balance', 'Budget Status'], 'actualSpendByCcBody')
      + '<h3 style="margin:22px 0 10px">Actual Spend by Date</h3>'
      + tableWrap(['Date', 'Actual Spend', 'Balance (Remaining Budget - Actual)', 'Budget Status'], 'actualSpendByDateBody')
      + '<h3 style="margin:22px 0 10px">Actual Cost</h3>'
      + tableWrap(['ID', 'Vendor', 'Item Name', 'CC Name', 'Amount', 'Date', 'Notes', 'Actions'], 'costsBody');
    if (!pid) {
      $('#varianceBox').innerHTML = 'No project available.';
      $('#actualSpendByDateBody').innerHTML = emptyRow(4, 'No project available.');
      $('#actualSpendByCcBody').innerHTML = emptyRow(5, 'No project available.');
      $('#costsBody').innerHTML = emptyRow(8, 'No project available.');
      return;
    }
    try {
      const [purchases, actuals, variance, boqs, costCenters] = await Promise.all([
        WisetrackAPI.getPurchases(pid), WisetrackAPI.getActuals(pid), WisetrackAPI.getVariance(pid),
        WisetrackAPI.getBoqs(pid).catch(() => []), WisetrackAPI.getCostCenters(pid).catch(() => [])
      ]);
      const boqItemNames = new Map();
      (boqs || []).forEach(boq => (boq.versions || boq.Versions || []).forEach(version =>
        (version.items || version.Items || []).forEach(item => {
          const itemId = item.id ?? item.Id;
          const itemName = item.itemName || item.ItemName || item.item?.name || item.Item?.Name || item.description || item.Description;
          if (itemId != null && itemName) boqItemNames.set(String(itemId), itemName);
        })
      ));
      const explanations = await WisetrackAPI.getVarianceExplanations(pid).catch(() => []);
      const currency = esc(variance.currency || 'USD');
      const money = amount => `${currency} ${Number(amount || 0).toLocaleString('en-US')}`;
      const ccRollups = variance.costCenters || variance.CostCenters || [];
      const ccMap = new Map(ccRollups.map(cc => [Number(cc.costCenterId ?? cc.CostCenterId), cc]));
      const configuredCcBudgets = new Map((costCenters || []).map(cc => [
        Number(cc.id ?? cc.Id), Number(cc.budgetAmount ?? cc.BudgetAmount ?? 0)
      ]));
      $('#actualSpendByCcBody').innerHTML = ccRollups.length ? ccRollups.map(cc => {
        const ccId = Number(cc.costCenterId ?? cc.CostCenterId);
        const spent = Number(cc.actualSpend ?? cc.ActualSpend ?? 0);
        const rollupBudget = Number(cc.budget ?? cc.Budget ?? 0);
        const budgetAmount = configuredCcBudgets.has(ccId) ? configuredCcBudgets.get(ccId) : rollupBudget;
        const balance = budgetAmount - spent;
        const budgetStatus = spent > budgetAmount ? 'Over Budget' : spent < budgetAmount ? 'Under Budget' : 'On Budget';
        return `<tr><td><button class="btn sm" onclick="WTPages.showActualsForCc(${ccId})">${esc(cc.name || cc.Name)}</button></td><td>${money(budgetAmount)}</td><td>${money(spent)}</td><td>${money(balance)}</td><td><span class="badge ${budgetStatus === 'Over Budget' ? 'red' : budgetStatus === 'Under Budget' ? 'green' : 'amber'}">${esc(budgetStatus)}</span></td></tr>`;
      }).join('') : emptyRow(5, 'No Cost Centre actuals.');
      const budget = Number(variance.budget ?? variance.approvedBudget ?? 0);
      const forecast = Number(variance.forecastTotal ?? (Number(variance.purchaseTotal || 0) + Number(variance.actualSpend ?? variance.actualTotal ?? 0)));
      $('#varianceBox').innerHTML = `
        <div class="grid g4">
          <div><div class="kpi-label">Budget</div><strong>${money(variance.budget ?? variance.approvedBudget)}</strong></div>
          <div><div class="kpi-label">Actual Spend</div><strong>${money(variance.actualSpend ?? variance.actualTotal)}</strong></div>
          <div><div class="kpi-label">Variance (Budget - Actual)</div><strong>${money(variance.varianceAmount)}</strong></div>
          <div><div class="kpi-label">Budget Status</div><span class="badge ${variance.budgetStatus === 'Over Budget' ? 'red' : variance.budgetStatus === 'Under Budget' ? 'green' : 'amber'}">${esc(variance.budgetStatus || 'On Budget')}</span></div>
        </div>
        <div style="margin-top:14px;border-top:1px solid var(--border-color);padding-top:12px;">
          <strong>Variance Explanations</strong>
          <style>#varExplainList > p{display:none}</style>
          <div id="varExplainList" class="table-wrap" style="margin:8px 0;font-size:13px;"><table class="table"><thead><tr><th>Variance Type</th><th>Explanation</th><th>Updated By</th><th>Date and Time</th></tr></thead><tbody>${(explanations || []).map(v => `<tr><td>${esc(v.varianceType || v.VarianceType || '—')}</td><td>${esc(v.explanation || v.Explanation || '—')}</td><td>${esc(v.updatedBy || v.UpdatedBy || 'Unknown')}</td><td>${(v.createdAt || v.CreatedAt) ? esc(wtFormatDateTime(v.createdAt || v.CreatedAt)) : '—'}</td></tr>`).join('')}</tbody></table>${(explanations || []).length
            ? explanations.map(v => `<p style="margin:4px 0;"><b>${esc(v.varianceType || v.VarianceType)}</b> — ${esc(v.explanation || v.Explanation)}</p>`).join('')
            : '<p style="color:var(--text-muted);margin:4px 0;">No explanations yet. Record why cost or schedule moved.</p>'}</div>
          <div class="form-grid">
            <div class="field"><label>Type</label><select id="varType"><option>Cost</option><option>Schedule</option></select></div>
            <div class="field full"><label>Explanation *</label><textarea id="varText" rows="2" placeholder="e.g. MEP CC exceeded 80% after ducting redesign"></textarea></div>
          </div>
          ${(!wtCan || wtCan('Costs', 'update', Number(pid))) ? `<button class="btn sm primary" style="margin-top:8px" onclick="WTPages.saveVarianceExplanation()">Save explanation</button>` : ''}
        </div>`;
      addVarianceActionColumn('varExplainList', explanations, Number(pid));
      const actualsByDate = new Map();
      (actuals || []).forEach(item => {
        const date = String(item.costDate || item.CostDate || '').slice(0, 10);
        if (!date) return;
        if (!actualsByDate.has(date)) actualsByDate.set(date, []);
        actualsByDate.get(date).push(item);
      });
      let cumulativeSpend = 0;
      const actualDates = [...actualsByDate.keys()].sort();
      $('#actualSpendByDateBody').innerHTML = actualDates.length ? actualDates.map(date => {
        const daySpend = actualsByDate.get(date).reduce((sum, item) => sum + Number(item.amount ?? item.Amount ?? 0), 0);
        cumulativeSpend += daySpend;
        const remaining = budget - cumulativeSpend;
        const status = cumulativeSpend > budget ? 'Over Budget' : cumulativeSpend < budget ? 'Under Budget' : 'On Budget';
        return `<tr data-actual-date="${esc(date)}"><td><button class="btn sm" onclick="WTPages.showActualsForDate('${esc(date)}')">${esc(date)}</button></td>
          <td>${money(daySpend)}</td><td>${money(remaining)}</td><td><span class="badge ${status === 'Over Budget' ? 'red' : status === 'Under Budget' ? 'green' : 'amber'}">${esc(status)}</span></td></tr>`;
      }).join('') : emptyRow(4, 'No dated actual spend recorded.');
      const rows = [
        ...(purchases || []).map(x => ({ ...x, _t: 'Purchase' })),
        ...(actuals || []).map(x => ({ ...x, _t: 'Actual' }))
      ];
      $('#costsBody').innerHTML = rows.length ? rows.map(r => {
        const canUpdate = !wtCan || wtCan('Costs', 'update', Number(pid));
        const canDelete = !wtCan || wtCan('Costs', 'delete', Number(pid));
        const vendor = r.vendor || r.Vendor || '—';
        let boqItemIds = [];
        try { boqItemIds = JSON.parse(r.boqItemIdsJson || r.BoqItemIdsJson || '[]'); } catch { boqItemIds = []; }
        if (!boqItemIds.length && r.boqItemId) boqItemIds = [r.boqItemId];
        const itemNames = boqItemIds.map(itemId => boqItemNames.get(String(itemId)) || `BOQ Line #${itemId}`);
        if (r.includesOther || r.IncludesOther) itemNames.push('Other');
        const itemName = itemNames.join(', ') || 'Other';
        const costCenterId = Number(r.costCenterId || r.CostCenterId || 0);
        const costCenterName = ccMap.get(costCenterId)?.name || ccMap.get(costCenterId)?.Name || '—';
        return `<tr data-cost-type="${esc(r._t)}" data-cost-center-id="${costCenterId}"><td>${r.id}</td><td>${esc(vendor)}</td><td>${esc(itemName)}</td><td>${esc(costCenterName)}</td><td>${money(r.amount || r.totalAmount || 0)}</td>
          <td>${esc(r.costDate || r.purchaseDate || r.createdAt || 'N/A')}</td><td>${esc(r.remarks || r.description || r.notes || 'N/A')}</td><td class="table-actions">${canUpdate ? `<button class="btn sm" title="Edit ${r._t.toLowerCase()}" aria-label="Edit ${r._t.toLowerCase()}" onclick="WTPages.open${r._t}Modal(${r.id})"><i class="fa-solid fa-pen"></i></button>` : ''}${canDelete ? `<button class="btn sm danger" title="Delete ${r._t.toLowerCase()}" aria-label="Delete ${r._t.toLowerCase()}" onclick="WTPages.deleteCost('${r._t}', ${r.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`;
      }).join('') : emptyRow(8, 'No cost entries');
    } catch (e) { showToast(e.message, 'danger'); }
  }

  function showActualsForDate(date) {
    const row = [...document.querySelectorAll('#actualSpendByDateBody tr[data-actual-date]')]
      .find(item => item.dataset.actualDate === date);
    if (row) {
      row.style.backgroundColor = 'var(--surface-hover, #fff3cd)';
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const matching = [...document.querySelectorAll('#costsBody tr[data-cost-type="Actual"]')].filter(item =>
      item.cells?.[5]?.textContent.trim().slice(0, 10) === date);
    const body = matching.length ? matching.map(item => `<tr>${item.innerHTML}</tr>`).join('')
      : '<tr><td colspan="8">No actual cost details found for this date.</td></tr>';
    openModal(`Actual spend on ${esc(date)}`, `<div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Vendor</th><th>Item Name</th><th>CC Name</th><th>Amount</th><th>Date</th><th>Notes</th><th>Actions</th></tr></thead><tbody>${body}</tbody></table></div>`);
  }

  function showActualsForCc(costCenterId) {
    const matching = [...document.querySelectorAll('#costsBody tr[data-cost-type="Actual"]')]
      .filter(item => Number(item.dataset.costCenterId) === Number(costCenterId));
    const body = matching.length ? matching.map(item => `<tr>${item.innerHTML}</tr>`).join('')
      : '<tr><td colspan="8">No actual cost details found for this Cost Centre.</td></tr>';
    const name = document.querySelector(`#actualSpendByCcBody button[onclick="WTPages.showActualsForCc(${Number(costCenterId)})"]`)?.textContent || 'Cost Centre';
    openModal(`Actual costs: ${esc(name)}`, `<div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Vendor</th><th>Item Name</th><th>CC Name</th><th>Amount</th><th>Date</th><th>Notes</th><th>Actions</th></tr></thead><tbody>${body}</tbody></table></div>`);
  }

  async function pageDrawings() {
    const el = root();
    const pid = await selectedProjectId();
    const canCreate = !wtCan || wtCan('Drawings', 'edit', Number(pid));
    const canUpdate = !wtCan || wtCan('Drawings', 'update', Number(pid));
    const canDelete = !wtCan || wtCan('Drawings', 'delete', Number(pid));
    el.innerHTML = pageHead('Drawing Upload', 'Upload and manage project drawings and supporting documents.',
      ` ${canCreate ? '<button class="btn primary" onclick="WTPages.openDrawingModal()">+ Upload drawing</button>' : ''}`) +
      tableWrap(['Name', 'Description', 'File', 'Uploaded', 'Actions'], 'drawingsBody');
    if (!pid) { $('#drawingsBody').innerHTML = emptyRow(5, 'No project available.'); return; }
    try {
      const projectDrawings = await WisetrackAPI.getDrawings(pid);
      const drawings = (projectDrawings || []).filter(d => Number(d.projectId ?? d.ProjectId) === Number(pid));
      $('#drawingsBody').innerHTML = drawings.length ? drawings.map(d => `<tr>
        <td>${esc(d.name || d.Name)}</td><td>${esc(d.description || d.Description || '—')}</td>
        <td>${(d.files || d.Files || [{ id: 0, fileName: d.fileName || d.FileName }]).map(f => `<button class="btn sm" onclick="WTPages.viewDrawingAttachment(${Number(d.id || d.Id)},${Number(f.id || f.Id || 0)})">${esc(f.fileName || f.FileName || 'File')}</button>`).join(' ')}</td><td>${esc(String(d.createdAt || d.CreatedAt || '').slice(0, 10) || '—')}</td>
        <td class="table-actions"><button class="btn sm" onclick="WTPages.viewDrawingFile(${Number(d.id || d.Id)})">View</button>
          <button class="btn sm" onclick="WTPages.downloadDrawingFile(${Number(d.id || d.Id)})">Download</button>
          ${canUpdate ? `<button class="btn sm" onclick="WTPages.openDrawingModal(${Number(d.id || d.Id)})">Edit</button>` : ''}
          ${canDelete ? `<button class="btn sm danger" onclick="WTPages.deleteDrawing(${Number(d.id || d.Id)})">Delete</button>` : ''}</td></tr>`).join('') : emptyRow(5, 'No drawings uploaded for this project yet.');
    } catch (error) { $('#drawingsBody').innerHTML = errRow(5, error); }
  }

  async function openDrawingModal(id = null) {
    drawingQueuedFiles = [];
    const projectId = await selectedProjectId();
    const existing = id ? (await WisetrackAPI.getDrawings(projectId)).find(d => Number(d.id || d.Id) === Number(id)) : null;
    if (id && !existing) { showToast('Drawing not found.', 'danger'); return; }
    openModal(existing ? 'Edit Drawing' : 'Upload Drawing', `
      <form onsubmit="WTPages.saveDrawing(event)">
        <input type="hidden" id="drawingId" value="${existing?.id || existing?.Id || ''}">
        <input type="hidden" id="drawingProjectId" value="${projectId}">
        <div class="form-grid">
          <div class="field full"><label>Name *</label><input id="drawingName" maxlength="200" value="${esc(existing?.name || existing?.Name || '')}" required></div>
          <div class="field full"><label>Description</label><textarea id="drawingDescription" maxlength="2000" rows="3">${esc(existing?.description || existing?.Description || '')}</textarea></div>
          <div class="field full"><label>Files ${existing ? '(optional)' : '*'}</label><input id="drawingFile" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.dwg,.dxf" onchange="WTPages.previewDrawingFiles(this)">
            <small>${existing ? 'Select replacement files to update this entry. Allowed: JPG, JPEG, PNG, WEBP, PDF, DOC, DOCX, XLS, XLSX, DWG, DXF.' : 'Select one or more files; they will be saved in a single entry. Allowed: JPG, JPEG, PNG, WEBP, PDF, DOC, DOCX, XLS, XLSX, DWG (AutoCAD), DXF.'} Maximum 25 MB per request.</small>
            <div id="drawingFilePreview" style="display:grid;gap:8px;margin-top:10px"></div>
            ${existing && (existing.fileName || existing.FileName) ? `<div id="drawingCurrentFile" style="display:flex;align-items:center;justify-content:space-between;padding:8px;border:1px solid var(--border-color);border-radius:6px;margin-top:10px"><span>Current file: ${esc(existing.fileName || existing.FileName)}</span><button class="btn sm danger" type="button" title="Remove uploaded file" aria-label="Remove uploaded file" onclick="WTPages.removeDrawingCurrentFile()"><i class="fa-solid fa-xmark"></i></button></div><div id="drawingCurrentPreview" style="margin-top:8px"></div><input id="drawingRemoveFile" type="hidden" value="false">` : ''}
          </div>
        </div>
        <div id="drawingUploadStatus" role="status" aria-live="polite" style="display:none;margin-top:12px;color:var(--text-muted)"><i class="fa-solid fa-spinner fa-spin"></i> Uploading files, please wait...</div>
        <div class="modalfoot" style="padding:0;margin-top:14px"><button class="btn" type="button" onclick="closeModal()">Cancel</button><button id="drawingSaveButton" class="btn primary" type="submit">Save</button></div>
      </form>`);
    previewDrawingFiles($('#drawingFile'));
    if (existing && (existing.fileName || existing.FileName)) loadDrawingCurrentPreview(existing);
  }

  async function loadDrawingCurrentPreview(drawing) {
    const target = $('#drawingCurrentPreview');
    if (!target) return;
    try {
      const { blob, contentType } = await WisetrackAPI.fetchFile(`/drawings/${Number(drawing.id || drawing.Id)}/file`);
      const url = URL.createObjectURL(blob);
      target.dataset.blobUrl = url;
      if ((contentType || '').startsWith('image/')) target.innerHTML = `<img src="${url}" alt="Current drawing preview" style="max-width:100%;max-height:220px;object-fit:contain;border:1px solid var(--border-color);border-radius:6px">`;
      else if (contentType === 'application/pdf') target.innerHTML = `<iframe src="${url}" title="Current drawing preview" style="width:100%;height:240px;border:1px solid var(--border-color);border-radius:6px"></iframe>`;
      else target.innerHTML = `<small>${esc(drawing.fileName || drawing.FileName)} is attached.</small>`;
    } catch (error) { target.innerHTML = `<small style="color:var(--danger)">${esc(error.message || 'Could not load file preview.')}</small>`; }
  }

  function previewDrawingFiles(input) {
    const preview = $('#drawingFilePreview');
    if (!preview || !input) return;
    const isEditing = Number($('#drawingId')?.value || 0) > 0;
    const pickedFiles = Array.from(input.files || []);
    if (isEditing) {
      drawingQueuedFiles = pickedFiles;
    } else {
      const seen = new Set(drawingQueuedFiles.map(file => `${file.name}\u0000${file.size}\u0000${file.lastModified}`));
      pickedFiles.forEach(file => {
        const key = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
        if (!seen.has(key)) { drawingQueuedFiles.push(file); seen.add(key); }
      });
      const transfer = new DataTransfer();
      drawingQueuedFiles.forEach(file => transfer.items.add(file));
      input.files = transfer.files;
    }
    renderDrawingFileQueue(preview, drawingQueuedFiles);
  }

  function renderDrawingFileQueue(preview, files) {
    preview.innerHTML = files.map((file, index) => {
      const imagePreview = /^image\//i.test(file.type) ? `<img src="${URL.createObjectURL(file)}" alt="${esc(file.name)} preview" style="width:48px;height:48px;object-fit:cover;border-radius:4px">` : `<i class="fa-regular fa-file" style="font-size:24px;width:48px;text-align:center"></i>`;
      return `<div style="display:flex;align-items:center;gap:10px;padding:7px;border:1px solid var(--border-color);border-radius:6px">${imagePreview}<span style="flex:1">${esc(file.name)} <small style="color:var(--text-muted)">(${(file.size / 1024 / 1024).toFixed(2)} MB)</small></span><button class="btn sm danger" type="button" title="Remove selected file" aria-label="Remove selected file" onclick="WTPages.removeDrawingSelectedFile(${index})"><i class="fa-solid fa-xmark"></i></button></div>`;
    }).join('');
  }

  function removeDrawingSelectedFile(index) {
    const input = $('#drawingFile');
    if (!input) return;
    const isEditing = Number($('#drawingId')?.value || 0) > 0;
    const files = isEditing ? Array.from(input.files || []) : drawingQueuedFiles;
    const transfer = new DataTransfer();
    files.forEach((file, currentIndex) => { if (currentIndex !== index) transfer.items.add(file); });
    input.files = transfer.files;
    drawingQueuedFiles = Array.from(transfer.files);
    const preview = $('#drawingFilePreview');
    if (preview) renderDrawingFileQueue(preview, drawingQueuedFiles);
  }

  function removeDrawingCurrentFile() {
    const preview = $('#drawingCurrentPreview');
    if (preview?.dataset.blobUrl) URL.revokeObjectURL(preview.dataset.blobUrl);
    const row = $('#drawingCurrentFile');
    const removeFlag = $('#drawingRemoveFile');
    if (row) row.remove();
    if (preview) preview.remove();
    if (removeFlag) removeFlag.value = 'true';
  }

  async function saveDrawing(event) {
    event.preventDefault();
    const saveButton = $('#drawingSaveButton');
    const uploadStatus = $('#drawingUploadStatus');
    if (saveButton?.disabled) return;
    if (saveButton) { saveButton.disabled = true; saveButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading...'; }
    if (uploadStatus) uploadStatus.style.display = 'block';
    try {
      const data = new FormData();
      data.append('ProjectId', $('#drawingProjectId').value);
      data.append('Name', $('#drawingName').value.trim());
      data.append('Description', $('#drawingDescription').value.trim());
      const files = Array.from($('#drawingFile').files || []);
      const id = Number($('#drawingId').value) || 0;
      if (!id && !files.length) { showToast('Choose at least one drawing file.', 'danger'); return; }
      if (id) {
        data.append('RemoveFile', $('#drawingRemoveFile')?.value === 'true' ? 'true' : 'false');
        files.forEach(file => data.append('Files', file));
        await WisetrackAPI.updateDrawing(id, data);
      } else {
        files.forEach(file => data.append('Files', file));
        await WisetrackAPI.createDrawing(data);
      }
      closeModal(); drawingQueuedFiles = []; showToast(id ? 'Drawing updated.' : 'Drawing uploaded.'); await pageDrawings();
    } catch (error) { showToast(error.message || 'Could not save drawing.', 'danger'); }
    finally {
      if (saveButton?.isConnected) { saveButton.disabled = false; saveButton.textContent = 'Save'; }
      if (uploadStatus?.isConnected) uploadStatus.style.display = 'none';
    }
  }

  async function deleteDrawing(id) {
    if (!confirm('Delete this drawing and its uploaded file?')) return;
    try { await WisetrackAPI.deleteDrawing(id); showToast('Drawing deleted.'); await pageDrawings(); }
    catch (error) { showToast(error.message || 'Could not delete drawing.', 'danger'); }
  }

  async function viewDrawingFile(id) {
    try {
      const pid = await selectedProjectId();
      const records = await WisetrackAPI.getDrawings(pid);
      const drawing = (records || []).find(row => Number(row.id || row.Id) === Number(id));
      if (!drawing) throw new Error('Drawing entry not found.');
      const files = drawing.files || drawing.Files || [{ id: 0, fileName: drawing.fileName || drawing.FileName }];
      const cards = files.map(file => {
        const fileId = Number(file.id || file.Id || 0);
        const fileName = file.fileName || file.FileName || 'Attachment';
        const ext = fileName.split('.').pop().toUpperCase();
        const icon = /^(JPG|JPEG|PNG|WEBP|GIF)$/.test(ext) ? 'fa-image' : ext === 'PDF' ? 'fa-file-pdf' : /^(XLS|XLSX)$/.test(ext) ? 'fa-file-excel' : /^(DOC|DOCX)$/.test(ext) ? 'fa-file-word' : /^(DWG|DXF)$/.test(ext) ? 'fa-compass-drafting' : 'fa-file';
        return `<article style="border:1px solid var(--border-color);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:12px;min-width:0"><div style="display:flex;align-items:center;gap:10px;min-width:0"><i class="fa-solid ${icon}" style="font-size:25px;color:var(--primary)"></i><div style="min-width:0"><strong style="display:block;overflow-wrap:anywhere">${esc(fileName)}</strong><small>${esc(ext || 'FILE')}</small></div></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm primary" onclick="WTPages.openAttachmentFile('drawing',${Number(id)},${fileId},false)"><i class="fa-solid fa-eye"></i> View full</button><button class="btn sm" onclick="WTPages.openAttachmentFile('drawing',${Number(id)},${fileId},true)"><i class="fa-solid fa-download"></i> Download</button></div></article>`;
      }).join('');
      openModal(`Files · ${esc(drawing.name || drawing.Name || 'Drawing')}`, `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;max-height:65vh;overflow:auto">${cards || '<p>No files attached.</p>'}</div>`);
    } catch (error) { showToast(error.message || 'Could not load drawing files.', 'danger'); }
  }

  async function downloadDrawingFile(id) {
    try { await WisetrackAPI.downloadFile(`/drawings/${id}/file?download=true`); }
    catch (error) { showToast(error.message || 'Could not download drawing.', 'danger'); }
  }
  async function viewDrawingAttachment(id, fileId) {
    try { await openAttachmentFile('drawing', id, fileId, false); }
    catch (error) { showToast(error.message || 'Could not open drawing file.', 'danger'); }
  }
  async function saveVarianceExplanation() {
    const pid = await selectedProjectId();
    const explanation = ($('#varText')?.value || '').trim();
    if (!pid || !explanation) { showToast('Enter an explanation', 'danger'); return; }
    try {
      await WisetrackAPI.addVarianceExplanation({
        projectId: Number(pid),
        varianceType: $('#varType')?.value || 'Cost',
        explanation
      });
      showToast('Variance explanation saved');
      await pageCosts();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  function addVarianceActionColumn(containerId, explanations, projectId) {
    if (typeof wtIsAdmin !== 'function' || !wtIsAdmin()) return;
    const table = document.getElementById(containerId)?.querySelector('table');
    if (!table) return;
    const header = document.createElement('th');
    header.textContent = 'Action';
    table.tHead?.rows[0]?.appendChild(header);
    table.querySelectorAll('tbody tr').forEach((row, index) => {
      const item = explanations[index];
      if (!item) return;
      const id = item.id || item.Id;
      const cell = document.createElement('td');
      cell.innerHTML = `<button class="btn sm" onclick="WTPages.editVarianceExplanation(${Number(id)}, ${Number(projectId)})">Edit</button> <button class="btn sm danger" onclick="WTPages.deleteVarianceExplanation(${Number(id)}, ${Number(projectId)})">Delete</button>`;
      row.appendChild(cell);
    });
  }

  async function editVarianceExplanation(id, projectId) {
    if (typeof wtIsAdmin !== 'function' || !wtIsAdmin()) { showToast('Only Admin can edit variance explanations.', 'danger'); return; }
    try {
      const rows = await WisetrackAPI.getVarianceExplanations(projectId);
      const row = rows.find(v => Number(v.id || v.Id) === Number(id));
      if (!row) return;
      const type = row.varianceType || row.VarianceType || 'Cost';
      const explanation = row.explanation || row.Explanation || '';
      openModal('Edit Variance Explanation', `<form onsubmit="WTPages.saveVarianceExplanationEdit(event, ${Number(id)}, ${Number(projectId)})">
        <div class="form-grid">
          <div class="field full"><label for="editVarianceType">Variance Type *</label><select id="editVarianceType" required><option value="Cost" ${type === 'Cost' ? 'selected' : ''}>Cost</option><option value="Schedule" ${type === 'Schedule' ? 'selected' : ''}>Schedule</option></select></div>
          <div class="field full"><label for="editVarianceExplanation">Explanation *</label><textarea id="editVarianceExplanation" rows="4" required>${esc(explanation)}</textarea></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:16px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button type="submit" class="btn primary">Save changes</button></div>
      </form>`);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function saveVarianceExplanationEdit(event, id, projectId) {
    event.preventDefault();
    if (typeof wtIsAdmin !== 'function' || !wtIsAdmin()) { showToast('Only Admin can edit variance explanations.', 'danger'); return; }
    const explanation = ($('#editVarianceExplanation')?.value || '').trim();
    if (!explanation) { showToast('Enter an explanation', 'danger'); return; }
    const fromWorkspace = Boolean($('#wsExtra'));
    try {
      await WisetrackAPI.updateVarianceExplanation(id, { projectId: Number(projectId), varianceType: $('#editVarianceType')?.value || 'Cost', explanation });
      closeModal();
      showToast('Variance explanation updated');
      if (fromWorkspace) await pageProjectDetail(); else await pageCosts();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function deleteVarianceExplanation(id, projectId) {
    if (typeof wtIsAdmin !== 'function' || !wtIsAdmin()) { showToast('Only Admin can delete variance explanations.', 'danger'); return; }
    const fromWorkspace = Boolean($('#wsExtra'));
    if (!confirm('Delete this variance explanation?')) return;
    try {
      await WisetrackAPI.deleteVarianceExplanation(id);
      showToast('Variance explanation deleted');
      if (fromWorkspace) await pageProjectDetail(); else await pageCosts();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function openPurchaseModal(id = null) {
    const pid = await selectedProjectId();
    if (typeof wtCan === 'function' && !wtCan('Costs', id ? 'update' : 'edit', Number(pid))) { showToast('You do not have permission for this action.', 'danger'); return; }
    const existing = id ? (await WisetrackAPI.getPurchases(pid)).find(x => Number(x.id) === Number(id)) : null;
    if (id && !existing) { showToast('Purchase not found', 'danger'); return; }
    const boqs = await WisetrackAPI.getBoqs(pid).catch(() => []);
    const boqLines = (boqs || []).flatMap(b => {
      const versions = b.versions || [];
      const version = versions.find(v => v.isCurrentBaseline) || [...versions].sort((a, z) => (z.versionNo || 0) - (a.versionNo || 0))[0];
      return (version?.items || []).map(i => ({ ...i, boqTitle: b.title }));
    });
    const lineOptions = boqLines.map(i => `<option value="${i.id}">${esc(i.itemName || i.ItemName || i.item?.name || i.Item?.name || i.description || i.Description || i.itemCode || i.ItemCode || 'BOQ line')}</option>`).join('');
    openModal(existing ? 'Edit Purchase' : 'Add Purchase', `
      <form onsubmit="WTPages.savePurchase(event)">
        <input type="hidden" id="pProj" value="${pid}">
        <input type="hidden" id="pId" value="${existing?.id || ''}">
        <div class="form-grid">
          <div class="field"><label>Amount *</label><input id="pAmt" type="number" min="0.01" step="0.01" value="${existing?.amount ?? ''}" required></div>
          <div class="field"><label>Date</label><input id="pDate" type="date" value="${existing?.purchaseDate || ''}"></div>
          <div class="field full"><label>BOQ Line (optional)</label><select id="pBoq"><option value="">Project-level purchase</option>${lineOptions}</select></div>
          <div class="field full"><label>Cost Center</label><select id="pCC"><option value="">-- None --</option>${ccOptions}</select></div>
          <div class="field"><label>Vendor</label><input id="pVendor" value="${esc(existing?.vendor || '')}"></div>
          <div class="field"><label>Description / Reference</label><input id="pRem" value="${esc(existing?.description || '')}"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
    if (existing) { $('#pBoq').value = existing.boqItemId || ''; $('#pCC').value = existing.costCenterId || ''; }
  }

  async function savePurchase(e) {
    e.preventDefault();
    try {
      const id = Number($('#pId')?.value) || 0;
      const data = {
        projectId: Number($('#pProj').value),
        boqItemId: Number($('#pBoq').value) || null,
        amount: Number($('#pAmt').value),
        purchaseDate: $('#pDate').value || null,
        costCenterId: Number($('#pCC').value) || null,
        vendor: $('#pVendor').value.trim() || null,
        description: $('#pRem').value.trim()
      };
      if (id) await WisetrackAPI.updatePurchase(id, data); else await WisetrackAPI.addPurchase(data);
      closeModal(); showToast(id ? 'Purchase updated' : 'Purchase saved'); await pageCosts();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openActualModal(id = null) {
    const pid = await selectedProjectId();
    if (typeof wtCan === 'function' && !wtCan('Costs', id ? 'update' : 'edit', Number(pid))) { showToast('You do not have permission for this action.', 'danger'); return; }
    const existing = id ? (await WisetrackAPI.getActuals(pid)).find(x => Number(x.id) === Number(id)) : null;
    if (id && !existing) { showToast('Actual cost not found', 'danger'); return; }
    const boqs = await WisetrackAPI.getBoqs(pid).catch(() => []);
    const costCenters = await WisetrackAPI.getCostCenters(pid).catch(() => []);
    const boqLines = (boqs || []).flatMap(b => {
      const versions = b.versions || b.Versions || [];
      const version = [...versions].sort((a, z) => Number(z.versionNo ?? z.VersionNo ?? 0) - Number(a.versionNo ?? a.VersionNo ?? 0))[0];
      return (version?.items || version?.Items || []).map(i => ({ ...i, boqTitle: b.title || b.Title }));
    });
    const lineOptions = boqLines.map(i => {
      const itemName = i.itemName || i.ItemName || i.item?.name || i.Item?.name || i.description || i.Description || i.itemCode || i.ItemCode || 'BOQ line';
      // Amount = BOQ "All Total" (line amount + additional consumption amount), same as the BOQ table.
      const unitPrice = Number(i.unitPrice ?? i.UnitPrice ?? 0);
      const quantity = Number(i.quantity ?? i.Quantity ?? 0);
      const regularAmount = Number(i.amount ?? i.Amount ?? 0) || unitPrice * quantity;
      const additionalQty = Number(i.additionalConsumption ?? i.AdditionalConsumption ?? 0);
      const additionalPrice = Number(i.additionalConsumptionUnitPrice ?? i.AdditionalConsumptionUnitPrice ?? 0);
      const additionalAmount = Number(i.additionalConsumptionAmount ?? i.AdditionalConsumptionAmount ?? 0) || additionalQty * additionalPrice;
      const price = Number(i.allTotal ?? i.AllTotal ?? 0) || regularAmount + additionalAmount;
      const label = itemName;
      return `<option value="${i.id || i.Id}" data-price="${Number(price) || 0}" data-cc="${i.costCenterId || i.CostCenterId || ''}">${esc(label)}</option>`;
    }).join('');
    const ccOptions = costCenters.map((c, index) => `<option value="${c.id || c.Id}" ${Number(c.id || c.Id) === Number(existing?.costCenterId || existing?.CostCenterId) || (!existing && (String(c.name || c.Name).trim().toLowerCase() === 'other' || (index === 0 && !costCenters.some(center => String(center.name || center.Name).trim().toLowerCase() === 'other')))) ? 'selected' : ''}>${esc(c.name || c.Name)}</option>`).join('')
      + (!costCenters.some(c => String(c.name || c.Name || '').trim().toLowerCase() === 'other') ? '<option value="__other__">Other</option>' : '');
    const today = new Date();
    const todayLocal = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const canChangeActualDate = typeof wtIsAdmin === 'function' && wtIsAdmin();
    openModal(existing ? 'Edit Actual Cost' : 'Add Actual Cost', `
      <form onsubmit="WTPages.saveActual(event)">
        <input type="hidden" id="aProj" value="${pid}">
        <input type="hidden" id="aId" value="${existing?.id || ''}">
        <div class="form-grid">
          <div class="field"><label>Amount *</label><input id="aAmt" type="number" min="0.01" step="0.01" value="${existing?.amount ?? ''}" required></div>
          <div class="field"><label>Date</label><input id="aDate" type="date" value="${existing?.costDate?.slice(0, 10) || todayLocal}" ${canChangeActualDate ? '' : 'disabled'}>${canChangeActualDate ? '' : '<small>Only an Admin can change this date.</small>'}</div>
          <div class="field full"><label>BOQ Line *</label><select id="aBoq" multiple size="5" required style="min-height:130px">${lineOptions}<option value="other">Other</option></select><small>Use Ctrl (Windows) or Command (Mac) to select multiple BOQ lines.</small></div>
          <div class="field full"><label id="aRemLabel">Remarks</label><input id="aRem" value="${esc(existing?.description || '')}"></div>
          <div class="field full"><label>Cost Centre *</label><select id="aCC" required disabled title="Cost Centre is set from the selected BOQ line(s).">${ccOptions}</select></div>
          <div class="field"><label>Vendor</label><input id="aVendor" value="${esc(existing?.vendor || '')}"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
    if (existing) {
      let existingBoqIds = [];
      try { existingBoqIds = JSON.parse(existing.boqItemIdsJson || existing.BoqItemIdsJson || '[]'); } catch { existingBoqIds = []; }
      if (!existingBoqIds.length && (existing.boqItemId || existing.BoqItemId)) existingBoqIds = [existing.boqItemId || existing.BoqItemId];
      if (existing.includesOther || existing.IncludesOther) existingBoqIds.push('other');
      if (!existingBoqIds.length) existingBoqIds = ['other'];
      const selectedIds = new Set(existingBoqIds.map(String));
      [...$('#aBoq').options].forEach(option => { option.selected = selectedIds.has(option.value); });
    }
    const updateActualRemarksRequired = () => {
      const isOther = [...$('#aBoq').selectedOptions].some(option => option.value === 'other');
      $('#aRem').required = isOther;
      $('#aRemLabel').textContent = isOther ? 'Remarks *' : 'Remarks';
    };
    $('#aBoq').addEventListener('change', updateActualRemarksRequired);
    updateActualRemarksRequired();
    const syncActualCostCenter = () => {
      const selected = [...$('#aBoq').selectedOptions];
      const otherOption = [...$('#aCC').options].find(option => option.textContent.trim().toLowerCase() === 'other');
      const centers = [...new Set(selected.map(option => {
        if (option.value === 'other' || !option.dataset.cc) return otherOption?.value || '__other__';
        const exists = [...$('#aCC').options].some(ccOption => ccOption.value === option.dataset.cc);
        return exists ? option.dataset.cc : (otherOption?.value || '__other__');
      }))];
      const matchedCenter = centers.length === 1
        ? [...$('#aCC').options].find(option => option.value === String(centers[0]))
        : null;
      if (matchedCenter) {
        $('#aCC').value = matchedCenter.value;
      } else if (centers.length === 1 && centers[0] === '__other__' && otherOption) {
        $('#aCC').value = otherOption.value;
      }
    };
    $('#aBoq').addEventListener('change', () => {
      const selected = [...$('#aBoq').selectedOptions];
      const totalPrice = selected.reduce((sum, option) => sum + Number(option.dataset.price || 0), 0);
      if (totalPrice > 0) $('#aAmt').value = totalPrice.toFixed(2);
      else if (selected.some(option => option.value === 'other')) $('#aAmt').value = '';
      syncActualCostCenter();
    });
    syncActualCostCenter();
  }

  async function saveActual(e) {
    e.preventDefault();
    try {
      const id = Number($('#aId')?.value) || 0;
      const selectedValues = [...$('#aBoq').selectedOptions].map(option => option.value).filter(Boolean);
      const selectedBoqIds = selectedValues.filter(value => value !== 'other').map(Number).filter(Number.isInteger);
      const isOther = selectedValues.includes('other');
      const data = {
        projectId: Number($('#aProj').value),
        boqItemId: selectedBoqIds[0] || null,
        boqItemIds: selectedBoqIds,
        includesOther: isOther,
        amount: Number($('#aAmt').value),
        costDate: $('#aDate').value || null,
        costCenterId: $('#aCC').value === '__other__' ? null : (Number($('#aCC').value) || null),
        vendor: $('#aVendor').value.trim() || null,
        description: $('#aRem').value.trim()
      };
      if (!selectedValues.length) { showToast('Select one or more BOQ lines or Other.', 'danger'); return; }
      if (isOther && !data.description) { showToast('Remarks are required when Other is selected.', 'danger'); return; }
      if (id) await WisetrackAPI.updateActual(id, data); else await WisetrackAPI.addActual(data);
      closeModal(); showToast(id ? 'Actual updated' : 'Actual saved'); await pageCosts();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteCost(type, id) {
    if (!confirm(`Delete this ${type.toLowerCase()} cost record?`)) return;
    try {
      if (type === 'Purchase') await WisetrackAPI.deletePurchase(id);
      else await WisetrackAPI.deleteActual(id);
      showToast(`${type} deleted`);
      await pageCosts();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  // ---------- BOQ ----------
  // ---------- BOQ currency (project currency + USD multiplier) ----------
  async function boqCurrencyInfo(projectId) {
    try {
      const info = await WisetrackAPI.getBoqCurrency(projectId);
      const rate = info.usdExchangeRate ?? info.UsdExchangeRate;
      return {
        currency: String(info.currency || info.Currency || 'USD').toUpperCase(),
        rate: rate == null ? null : Number(rate),
        own: info.ownUsdExchangeRate ?? info.OwnUsdExchangeRate ?? null,
        inheritedFrom: info.rateInheritedFromProjectId ?? info.RateInheritedFromProjectId ?? null
      };
    } catch (_) { return { currency: 'USD', rate: null, own: null, inheritedFrom: null }; }
  }

  function boqMoney(value, currency) {
    return `${currency} ${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }

  // Multiplier that turns a price in `sourceCurrency` into project currency; null when it cannot be converted.
  function boqRateFor(sourceCurrency, info) {
    const source = String(sourceCurrency || info.currency).toUpperCase();
    if (source === info.currency) return 1;
    if (source === 'USD' && info.rate) return info.rate;
    return null;
  }

  function boqPriceCell(item, currency) {
    const price = Number(item.unitPrice ?? item.UnitPrice ?? 0);
    const sourceCurrency = item.sourceCurrency || item.SourceCurrency;
    const sourcePrice = item.sourceUnitPrice ?? item.SourceUnitPrice;
    const rate = item.exchangeRate ?? item.ExchangeRate;
    const note = sourceCurrency && sourcePrice != null && rate
      ? `<small style="display:block;color:var(--text-muted);white-space:nowrap">${esc(sourceCurrency)} ${Number(sourcePrice).toLocaleString('en-US', { maximumFractionDigits: 4 })} × ${Number(rate).toLocaleString('en-US', { maximumFractionDigits: 6 })}</small>`
      : '';
    return `${esc(boqMoney(price, currency))}${note}`;
  }

  async function renderBoqCurrencyBar(projectId) {
    const bar = $('#boqCurrencyBar');
    if (!bar) return;
    const info = await boqCurrencyInfo(projectId);
    const canUpdate = !wtCan || wtCan('BOQ', 'update', Number(projectId));
    if (info.currency === 'USD') {
      bar.innerHTML = `<i class="fa-solid fa-coins"></i> All BOQ prices are shown in the project currency: <b>USD</b>.`;
      return;
    }
    const rateText = info.rate
      ? `<b>1 USD = ${info.rate.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${esc(info.currency)}</b>${info.inheritedFrom ? ' <small>(from the parent project)</small>' : ''}`
      : '<b class="text-danger" style="color:var(--danger,#b91c1c)">not set</b>';
    bar.innerHTML = `<i class="fa-solid fa-coins"></i> All BOQ prices are shown in the project currency: <b>${esc(info.currency)}</b>. USD → ${esc(info.currency)} multiplier: ${rateText}. USD purchase prices are converted as <i>Purchase Price in USD × Multiplier</i>.
      ${canUpdate ? `<button class="btn sm" type="button" style="margin-left:8px" onclick="WTPages.editBoqUsdRate(${Number(projectId)})"><i class="fa-solid fa-pen"></i> ${info.own ? 'Change' : 'Set'} multiplier</button>` : ''}`;
  }

  async function editBoqUsdRate(projectId) {
    const info = await boqCurrencyInfo(projectId);
    openModal(`USD → ${esc(info.currency)} multiplier`, `
      <form onsubmit="WTPages.saveBoqUsdRate(event, ${Number(projectId)})">
        <p class="card-subtitle">Used when a purchase price is in USD (Item Master items priced in USD, or custom/imported items entered in USD). Price in ${esc(info.currency)} = Price in USD × multiplier. Lines already in a BOQ keep the multiplier they were saved with.</p>
        <div class="field"><label>1 USD = ? ${esc(info.currency)} *</label><input id="boqUsdRate" type="number" min="0.000001" step="0.000001" value="${info.own ?? ''}" placeholder="e.g. 15.42" required></div>
        ${info.inheritedFrom && !info.own ? `<small class="card-subtitle">Currently using ${info.rate} from the parent project.</small>` : ''}
        <div class="modalfoot" style="padding:0;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save multiplier</button></div>
      </form>`);
  }

  async function saveBoqUsdRate(event, projectId) {
    event.preventDefault();
    const rate = Number($('#boqUsdRate')?.value);
    if (!(rate > 0)) { showToast('Enter a multiplier greater than zero.', 'danger'); return; }
    try {
      await WisetrackAPI.setBoqUsdRate(projectId, rate);
      closeModal();
      showToast('USD multiplier saved.');
      if (document.getElementById('boqCurrencyBar')) await renderBoqCurrencyBar(projectId);
    } catch (e) { showToast(e.message || 'Could not save the multiplier.', 'danger'); }
  }

  async function pageBoq() {
    const el = root();
    const pid = await selectedProjectId();
    const canCreateBoq = !wtCan || wtCan('BOQ', 'edit', Number(pid));
    const canImportBoq = typeof wtCanAction !== 'function' || wtCanAction('BOQ', 'import', Number(pid));
    const canUpdateBoq = !wtCan || wtCan('BOQ', 'update', Number(pid));
    const canDeleteBoq = !wtCan || wtCan('BOQ', 'delete', Number(pid));
    const isAdmin = typeof wtIsAdmin === 'function' && wtIsAdmin();
    el.innerHTML = pageHead('Bill of Quantities', '/api/boq',
      ` ${canCreateBoq ? `<button class="btn" id="boqFromMasterButton" disabled onclick="WTPages.boqFromMaster()">From Master Items</button>` : ''}
        ${canCreateBoq ? `<button class="btn" id="boqCustomItemButton" disabled onclick="WTPages.boqCustomItems()">Custom Items</button>` : ''}
        ${canImportBoq ? `<button class="btn primary" id="boqImportButton" disabled onclick="WTPages.boqImport()">Import vendor file (CSV)</button>` : ''}`)
      + '<div id="boqCurrencyBar" class="boq-currency-bar"></div>'
      + tableWrap(['SR NO', 'Title', 'Status', 'BOQ Version (First / Baseline)', 'Created', 'Actions'], 'boqBody')
      + '<h3 style="margin:22px 0 10px">BOQ Version History</h3>'
      + tableWrap(['BOQ', 'Version', 'Created', 'Revision Notes', 'Baseline', 'Actions'], 'boqVersionsBody');
    if (!pid) {
      $('#boqBody').innerHTML = emptyRow(6, 'No project available.');
      $('#boqVersionsBody').innerHTML = emptyRow(6, 'No project available.');
      return;
    }
    renderBoqCurrencyBar(pid);
    try {
      const scopeIds = await projectScopeIds(pid);
      const batches = await Promise.all(scopeIds.map(id => WisetrackAPI.getBoqs(id)));
      const list = batches.flat();
      const versionRows = list.flatMap(b => (b.versions || b.Versions || []).map(v => ({ boq: b, version: v })))
        .sort((a, b) => Number(a.boq.id || a.boq.Id) - Number(b.boq.id || b.boq.Id)
          || Number(a.version.versionNo || a.version.VersionNo) - Number(b.version.versionNo || b.version.VersionNo));
      const canCreateFirstBoq = list.length === 0;
      ['boqFromMasterButton', 'boqCustomItemButton', 'boqImportButton'].forEach(id => { const button = document.getElementById(id); if (button) button.disabled = !canCreateFirstBoq; });
      $('#boqBody').innerHTML = list.length ? list.map(b => {
        const boqVersions = b.versions || b.Versions || [];
        const hasBaseline = boqVersions.some(v => v.isCurrentBaseline || v.IsCurrentBaseline);
        const displayStatus = hasBaseline ? 'Baseline' : (b.status || b.Status || '—');
        return `
        <tr><td>${b.id}</td><td>${esc(b.title || b.name || 'BOQ')}</td><td>${esc(displayStatus)}</td>
        <td>${(() => { const vs = b.versions || b.Versions || []; const first = vs.slice().sort((a, c) => Number(a.versionNo || a.VersionNo || 0) - Number(c.versionNo || c.VersionNo || 0))[0]; const base = vs.find(v => v.isCurrentBaseline || v.IsCurrentBaseline); return `First ${boqVersionLabel(first, vs)} / Baseline ${boqVersionLabel(base, vs)}`; })()}</td>
        <td>${esc((b.createdAt || b.CreatedAt || '').toString().slice(0, 10) || '-')}</td>
        <td><button class="btn sm" onclick="WTPages.viewBoq(${b.id})">View</button>
        ${canUpdateBoq ? (() => { const isBaseline = hasBaseline || String(b.status || b.Status || '').trim().toLowerCase() === 'baseline'; return isBaseline ? '<button class="btn sm primary" disabled title="Status updates are disabled for baseline BOQs">Status Update</button>' : `<button class="btn sm primary" onclick="WTPages.editBoq(${b.id})">Status Update</button>`; })() : ''}
        ${isAdmin && hasBaseline ? `<button class="btn sm danger" title="Delete baseline BOQ" onclick="WTPages.deleteBoq(${b.id})"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`;
      }).join('') : emptyRow(6, 'No BOQ - import or create from master');
      $('#boqVersionsBody').innerHTML = versionRows.length ? versionRows.map(({ boq: b, version: v }) => {
        const versionId = v.id || v.Id;
        const versions = b.versions || b.Versions || [];
        const isBaseline = v.isCurrentBaseline || v.IsCurrentBaseline;
        const versionLabel = boqVersionLabel(v, versions);
        const latestVersion = versions.slice().sort((a, c) => Number(c.versionNo || c.VersionNo || 0) - Number(a.versionNo || a.VersionNo || 0))[0];
        const isLatestVersion = Number(latestVersion?.id || latestVersion?.Id) === Number(versionId);
        return `<tr><td>${esc(b.title || b.Title || 'BOQ')}</td><td>${esc(versionLabel)}</td>
          <td>${esc((v.createdAt || v.CreatedAt || '').toString().slice(0, 10) || '-')}</td>
          <td>${esc(v.remarks || v.Remarks || '-')}</td>
          <td>${isBaseline ? '<span class="badge green">Current Baseline</span>' : '-'}</td>
          <td><button class="btn sm" onclick="WTPages.viewBoqVersion(${b.id || b.Id},${versionId})">View</button>
          ${canUpdateBoq && isLatestVersion ? `<button class="btn sm" onclick="WTPages.editBoqVersionRemarks(${b.id || b.Id},${versionId})">Edit remark</button>` : ''}
          ${canDeleteBoq && isLatestVersion ? `<button class="btn sm danger" title="${isBaseline ? 'Set another version as baseline before deleting' : 'Delete version'}" aria-label="Delete version" ${isBaseline ? 'disabled' : `onclick="WTPages.deleteBoqVersion(${b.id || b.Id},${versionId})"`}><i class="fa-solid fa-trash"></i></button>` : ''}
          ${canCreateBoq && isLatestVersion ? `<button class="btn sm" onclick="WTPages.createBoqRevision(${b.id || b.Id},${versionId})">Add additional item</button>` : ''}</td></tr>`;
      }).join('') : emptyRow(6, 'No BOQ versions found.');
    } catch (e) { $('#boqBody').innerHTML = errRow(6, e); $('#boqVersionsBody').innerHTML = errRow(6, e); }
  }

  async function editBoq(id) {
    try {
      const boq = await WisetrackAPI.getBoq(id);
      const statuses = ['Draft', 'Imported', 'Under Review', 'Submitted', 'Approved', 'Rejected', 'Completed', 'Cancelled', 'Baseline'];
      const currentStatus = boq.status || boq.Status || 'Draft';
      if (!statuses.some(status => status.toLowerCase() === currentStatus.toLowerCase())) statuses.unshift(currentStatus);
      const options = statuses.map(status => `<option value="${esc(status)}" ${status.toLowerCase() === currentStatus.toLowerCase() ? 'selected' : ''}>${esc(status)}</option>`).join('');
      const history = await WisetrackAPI.getBoqStatusHistory(id);
      openModal('BOQ Status Update', `<form onsubmit="WTPages.saveBoqEdit(event, ${id})"><div class="form-grid">
        <div class="field full"><label>Title *</label><input id="boqEditTitle" value="${esc(boq.title || boq.Title || '')}" required></div>
        <div class="field full"><label>Status *</label><select id="boqEditStatus" required>${options}</select></div>
        </div><div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Update status</button></div></form>
        <div class="card" style="padding:12px;margin-top:16px"><strong>Status history</strong><div class="table-wrap" style="margin-top:8px"><table class="table"><thead><tr><th>Previous status</th><th>New status</th><th>Updated by</th><th>Email</th><th>Date &amp; time</th></tr></thead><tbody>
        ${history.length ? history.map(h => `<tr><td>${esc(h.previousStatus || '—')}</td><td>${esc(h.newStatus || '—')}</td><td>${esc(h.userName || 'Unknown')}</td><td>${esc(h.userEmail || '—')}</td><td>${esc(wtFormatDateTime(h.createdAt))}</td></tr>`).join('') : '<tr><td colspan="5">No status changes recorded yet.</td></tr>'}
        </tbody></table></div></div>`);
    } catch (error) { showToast(error.message || 'Could not load BOQ.', 'danger'); }
  }

  async function editBoqVersionRemarks(boqId, versionId) {
    try {
      const boq = await WisetrackAPI.getBoq(boqId);
      const version = (boq.versions || boq.Versions || []).find(v => Number(v.id || v.Id) === Number(versionId));
      if (!version) throw new Error('BOQ version was not found.');
      const remarks = version.remarks || version.Remarks || '';
    openModal('Edit BOQ version remark', `<form onsubmit="WTPages.saveBoqVersionRemarks(event, ${boqId}, ${versionId})">
      <div class="field full"><label>Revision notes</label><textarea id="boqVersionRemarks" rows="4" maxlength="2000">${esc(remarks)}</textarea></div>
      <div class="modalfoot" style="padding:0;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save remark</button></div>
    </form>`);
    } catch (error) { showToast(error.message || 'Could not load version remark.', 'danger'); }
  }

  async function saveBoqVersionRemarks(event, boqId, versionId) {
    event.preventDefault();
    try {
      await WisetrackAPI.updateBoqVersionRemarks(boqId, versionId, $('#boqVersionRemarks').value.trim() || null);
      closeModal(); showToast('Version remark updated.'); await pageBoq();
    } catch (error) { showToast(error.message || 'Could not update version remark.', 'danger'); }
  }

  async function deleteBoqVersion(boqId, versionId) {
    if (!confirm('Delete this BOQ version and all its items? This cannot be undone.')) return;
    try {
      await WisetrackAPI.deleteBoqVersion(boqId, versionId);
      showToast('BOQ version deleted.');
      await pageBoq();
    } catch (error) { showToast(error.message || 'Could not delete BOQ version.', 'danger'); }
  }

  async function deleteBoq(boqId) {
    if (typeof wtIsAdmin !== 'function' || !wtIsAdmin()) { showToast('Only Admin can delete a baseline BOQ.', 'danger'); return; }
    if (!confirm('Delete this baseline BOQ and all its versions and items? This cannot be undone.')) return;
    try {
      await WisetrackAPI.deleteBoq(boqId);
      showToast('Baseline BOQ deleted.');
      await pageBoq();
    } catch (error) { showToast(error.message || 'Could not delete baseline BOQ.', 'danger'); }
  }

  async function saveBoqEdit(event, id) {
    event.preventDefault();
    try {
      const boq = await WisetrackAPI.getBoq(id);
      await WisetrackAPI.updateBoq(id, { title: $('#boqEditTitle').value.trim(), status: $('#boqEditStatus').value });
      closeModal(); showToast('BOQ status updated'); await pageBoq();
    } catch (error) { showToast(error.message || 'BOQ update failed.', 'danger'); }
  }

  async function boqFromMaster(targetBoqId = null, sourceVersionId = null) {
    const targetBoq = targetBoqId ? await WisetrackAPI.getBoq(targetBoqId) : null;
    const pid = Number(targetBoq?.projectId || targetBoq?.ProjectId) || await selectedProjectId();
    const items = (await WisetrackAPI.getItems()).filter(i => i.isActive !== false);
    const costCenters = await WisetrackAPI.getCostCenters(pid);
    const money = await boqCurrencyInfo(pid);
    if (!items.length) { showToast('Item Master is empty. Use "Custom Items" to add items that are not in Item Master.', 'danger'); return; }
    const itemCurrency = item => String(item.currency || item.Currency || 'USD').toUpperCase();
    const needsRate = items.some(i => itemCurrency(i) === 'USD' && money.currency !== 'USD') && !money.rate;
    openModal(targetBoqId ? 'Add Item Master items to new BOQ revision' : 'Reuse Item Master items', `
      <form onsubmit="WTPages.saveBoqFromMaster(event)">
        <input type="hidden" id="boqMasterProject" value="${pid}">
        <input type="hidden" id="boqMasterTarget" value="${targetBoqId || ''}">
        <input type="hidden" id="boqMasterSourceVersion" value="${sourceVersionId || ''}">
        <input type="hidden" id="boqMasterCurrency" value="${esc(money.currency)}">
        <p class="card-subtitle">Prices are converted to the project currency <b>${esc(money.currency)}</b>${money.currency !== 'USD' && money.rate ? ` (USD × ${money.rate})` : ''}.${needsRate ? ` <b style="color:var(--danger,#b91c1c)">USD items cannot be added until the USD → ${esc(money.currency)} multiplier is set on the BOQ page.</b>` : ''}</p>
        <div class="field"><label>Search reusable items</label><input id="boqMasterSearch" oninput="WTPages.filterBoqMasterItems()" placeholder="Code, item, brand, unit"></div>
        <div id="boqMasterItems" style="max-height:54vh;overflow:auto;border:1px solid var(--border-color);border-radius:8px;padding:8px">
          ${items.map(i => { const source = itemCurrency(i); const rate = boqRateFor(source, money); const converted = Number(i.unitPrice ?? 0) * (rate || 0); return `<div class="boq-master-option" data-rate="${rate ?? ''}" data-search="${esc([i.itemCode, i.name, i.description, i.brand?.name, i.unit?.name].filter(Boolean).join(' ').toLowerCase())}" style="padding:10px;border-bottom:1px solid var(--border-light)">
            <div style="display:flex;gap:10px;align-items:center;margin-bottom:8px">
              <input type="checkbox" class="boq-master-checkbox" value="${i.id}" onchange="WTPages.toggleBoqMasterLine(this)" ${rate == null ? `disabled title="Priced in ${esc(source)}; it cannot be converted to ${esc(money.currency)}${source === 'USD' ? ' until the USD multiplier is set' : ''}."` : ''}>
              <span style="flex:1"><strong>${esc(i.name)}</strong><small style="display:block;color:var(--text-muted)">${esc(i.itemCode)} · ${esc(i.unit?.name || 'No unit')} · ${esc(i.brand?.name || 'No brand')} · ${esc(source)} ${Number(i.unitPrice ?? 0).toLocaleString('en-US')}${rate != null && rate !== 1 ? ` → ${esc(boqMoney(converted, money.currency))}` : ''}${rate == null ? ' · <b style="color:var(--danger,#b91c1c)">cannot convert</b>' : ''}</small></span>
              ${i.imageUrl ? `<a href="${esc(i.imageUrl)}" target="_blank" rel="noopener">Image</a>` : ''}
            </div>
            <div class="form-grid boq-master-fields" style="display:none;grid-template-columns:repeat(auto-fit,minmax(135px,1fr))">
              <div class="field"><label>Quantity (${esc(i.unit?.name || 'Unit')})</label><input class="boq-master-qty" type="number" min="0.0001" step="0.0001" value="1" oninput="WTPages.calcBoqMasterTotal(this)"></div>
              <div class="field"><label>Purchase Price (${esc(source)}, Item Master)</label><input class="boq-master-price" type="number" value="${Number(i.unitPrice ?? 0)}" readonly title="From Item Master"></div>
              <div class="field"><label>Total (${esc(money.currency)})</label><output class="boq-master-total">${esc(boqMoney(converted, money.currency))}</output></div>
              <div class="field"><label>Description (Item Master)</label><input class="boq-master-description" value="${esc(i.description || i.name)}" readonly title="From Item Master"></div>
              <div class="field"><label>CC (Cost Centre)</label><select class="boq-master-cost-center">${costCenters.map(c => `<option value="${c.id || c.Id}" ${String(c.name || c.Name).toLowerCase() === 'other' ? 'selected' : ''}>${esc(c.name || c.Name)}</option>`).join('')}</select></div>
              <div class="field"><label>Additional Consumption</label><input class="boq-master-additional-qty" type="number" min="0" step="0.0001" value="0" oninput="WTPages.calcBoqMasterTotal(this)"></div>
              <div class="field"><label>Price for Additional Consumption (${esc(source)})</label><input class="boq-master-additional-price" type="number" min="0" step="0.01" value="0" oninput="WTPages.calcBoqMasterTotal(this)"></div>
              <div class="field"><label>Total Amount for Additional Qty (${esc(money.currency)})</label><output class="boq-master-additional-total">${esc(boqMoney(0, money.currency))}</output></div>
              <div class="field"><label>All Total (${esc(money.currency)})</label><output class="boq-master-all-total">${esc(boqMoney(converted, money.currency))}</output></div>
              <div class="field"><label>Remark</label><input class="boq-master-remark" placeholder="Project-specific remark"></div>
              <div class="field"><label>Attachment (any file)</label><input class="boq-master-attachment" type="file" onchange="this.dataset.uploadedPath='';this.dataset.uploadedName=''"></div>
            </div>
          </div>`; }).join('')}
        </div>
        <p class="card-subtitle">Item, unit, purchase price, description, image, and brand come from Item Master. Choose a CC before saving; it defaults to Other.</p>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Add selected items</button></div>
      </form>`, '', 'boq-master-modal');
  }

  function filterBoqMasterItems() {
    const query = ($('#boqMasterSearch')?.value || '').trim().toLowerCase();
    document.querySelectorAll('.boq-master-option').forEach(row => {
      row.style.display = (row.dataset.search || '').includes(query) ? 'block' : 'none';
    });
  }

  function toggleBoqMasterLine(checkbox) {
    const fields = checkbox.closest('.boq-master-option')?.querySelector('.boq-master-fields');
    if (fields) fields.style.display = checkbox.checked ? 'grid' : 'none';
  }

  function calcBoqMasterTotal(input) {
    const row = input.closest('.boq-master-option');
    if (!row) return;
    const quantity = Number(row.querySelector('.boq-master-qty')?.value || 0);
    const price = Number(row.querySelector('.boq-master-price')?.value || 0);
    const additionalQty = Number(row.querySelector('.boq-master-additional-qty')?.value || 0);
    const additionalPrice = Number(row.querySelector('.boq-master-additional-price')?.value || 0);
    const rate = Number(row.dataset.rate || 0);
    const currency = $('#boqMasterCurrency')?.value || '';
    const amount = quantity * price * rate;
    const additionalAmount = additionalQty * additionalPrice * rate;
    row.querySelector('.boq-master-total').textContent = boqMoney(amount, currency);
    row.querySelector('.boq-master-additional-total').textContent = boqMoney(additionalAmount, currency);
    row.querySelector('.boq-master-all-total').textContent = boqMoney(amount + additionalAmount, currency);
  }

  async function saveBoqFromMaster(e) {
    e.preventDefault();
    const pid = Number($('#boqMasterProject').value);
    const selected = [...document.querySelectorAll('.boq-master-checkbox:checked')];
    if (!selected.length) { showToast('Select at least one item to reuse.', 'danger'); return; }
    try {
      const lines = [];
      for (const checkbox of selected) {
        const row = checkbox.closest('.boq-master-option');
        const fileInput = row.querySelector('.boq-master-attachment');
        const file = fileInput.files[0];
        if (file && !fileInput.dataset.uploadedPath) {
          const uploadedFile = await WisetrackAPI.uploadBoqAttachment(pid, file);
          fileInput.dataset.uploadedPath = uploadedFile.path;
          fileInput.dataset.uploadedName = uploadedFile.fileName;
        }
        lines.push({
          itemId: Number(checkbox.value),
          costCenterId: Number(row.querySelector('.boq-master-cost-center')?.value) || null,
          quantity: Number(row.querySelector('.boq-master-qty').value),
          unitPrice: Number(row.querySelector('.boq-master-price').value),
          description: row.querySelector('.boq-master-description').value.trim(),
          additionalConsumption: Number(row.querySelector('.boq-master-additional-qty').value || 0),
          additionalConsumptionUnitPrice: Number(row.querySelector('.boq-master-additional-price').value || 0),
          remarks: row.querySelector('.boq-master-remark').value.trim() || null,
          attachmentPath: fileInput.dataset.uploadedPath || null,
          attachmentName: fileInput.dataset.uploadedName || null
        });
      }
      const targetBoqId = Number($('#boqMasterTarget')?.value) || null;
      let revisionNotes = null;
      if (targetBoqId) {
        revisionNotes = prompt('Revision notes *', '');
        if (revisionNotes === null) return;
        revisionNotes = revisionNotes.trim();
        if (!revisionNotes) { showToast('Revision notes are required.', 'danger'); return; }
      }
      const sourceVersionId = Number($('#boqMasterSourceVersion')?.value) || null;
      const result = await WisetrackAPI.createBoqFromMaster(pid, lines, targetBoqId, revisionNotes, sourceVersionId);
      const updatedBoq = targetBoqId ? result : null;
      const versions = updatedBoq?.versions || updatedBoq?.Versions || [];
      const newVersion = [...versions].sort((a, b) => Number(b.versionNo || b.VersionNo || 0) - Number(a.versionNo || a.VersionNo || 0))[0];
      const newVersionLabel = newVersion ? boqVersionLabel(newVersion, versions) : '';
      closeAllModals();
      showToast(targetBoqId
        ? `${lines.length} item(s) added to new version ${newVersionLabel || ''}. New items are highlighted in green.`
        : `${lines.length} item(s) added to project BOQ.`);
      await pageBoq();
      if (targetBoqId && newVersion) await viewBoqVersion(targetBoqId, Number(newVersion.id || newVersion.Id));
    } catch (e) { showToast(e.message, 'danger'); }
  }

  // ---------- Custom BOQ items (not in Item Master) ----------
  let boqCustomRowSeq = 0;
  async function boqCustomItems(targetBoqId = null, sourceVersionId = null) {
    try {
      const targetBoq = targetBoqId ? await WisetrackAPI.getBoq(targetBoqId) : null;
      const pid = Number(targetBoq?.projectId || targetBoq?.ProjectId) || await selectedProjectId();
      const [costCenters, units, money] = await Promise.all([
        WisetrackAPI.getCostCenters(pid).catch(() => []),
        WisetrackAPI.getUnits().catch(() => []),
        boqCurrencyInfo(pid)
      ]);
      window.__boqCustomOptions = {
        costCenters: costCenters || [], money,
        units: [...new Set((units || []).map(u => u.name || u.Name || u.code || u.Code).filter(Boolean))]
      };
      openModal(targetBoqId ? 'Add custom items to new BOQ revision' : 'Add custom BOQ items', `
        <form onsubmit="WTPages.saveBoqCustomItems(event)">
          <input type="hidden" id="boqCustomProject" value="${pid}">
          <input type="hidden" id="boqCustomTarget" value="${targetBoqId || ''}">
          <input type="hidden" id="boqCustomSourceVersion" value="${sourceVersionId || ''}">
          <datalist id="boqCustomUnits">${window.__boqCustomOptions.units.map(unit => `<option value="${esc(unit)}">`).join('')}</datalist>
          <p class="card-subtitle">Use this for one-off items that are not in Item Master. They are saved only in this BOQ and are marked <span class="boq-tag custom">CUSTOM</span>.</p>
          ${money.currency !== 'USD' ? `<div class="field" style="max-width:420px"><label>Purchase prices entered in *</label><select id="boqCustomCurrency" onchange="WTPages.calcBoqCustomRow()">
            <option value="USD" ${money.rate ? 'selected' : 'disabled'}>USD → converted to ${esc(money.currency)} (× ${money.rate ? money.rate : 'multiplier not set'})</option>
            <option value="${esc(money.currency)}" ${money.rate ? '' : 'selected'}>${esc(money.currency)} (project currency)</option>
          </select>${money.rate ? '' : `<small class="card-subtitle">Set the USD → ${esc(money.currency)} multiplier on the BOQ page to enter prices in USD.</small>`}</div>` : ''}
          <div id="boqCustomRows" style="max-height:56vh;overflow:auto"></div>
          <button type="button" class="btn sm" onclick="WTPages.addBoqCustomRow()"><i class="fa-solid fa-plus"></i> Add another item</button>
          ${targetBoqId ? `<div class="field full" style="margin-top:12px"><label>Revision notes *</label><textarea id="boqCustomNotes" rows="2" maxlength="2000" required placeholder="Why are these items being added?"></textarea></div>` : ''}
          <div class="modalfoot" style="padding:0;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" type="submit">Save items</button></div>
        </form>`, '', 'boq-master-modal');
      addBoqCustomRow();
    } catch (e) { showToast(e.message || 'Could not open custom item form.', 'danger'); }
  }

  function addBoqCustomRow() {
    const container = $('#boqCustomRows');
    if (!container) return;
    const { costCenters = [] } = window.__boqCustomOptions || {};
    const key = ++boqCustomRowSeq;
    container.insertAdjacentHTML('beforeend', `
      <div class="boq-custom-row" data-custom-row="${key}">
        <div class="form-grid">
          <div class="field" style="grid-column:span 2"><label>Item name *</label><input class="boq-custom-name" maxlength="250" required></div>
          <div class="field"><label>Unit *</label><input class="boq-custom-unit" list="boqCustomUnits" maxlength="100" required placeholder="pcs, m, kg"></div>
          <div class="field"><label>Quantity *</label><input class="boq-custom-qty" type="number" min="0.0001" step="0.0001" value="1" required oninput="WTPages.calcBoqCustomRow(this)"></div>
          <div class="field"><label>Purchase price *</label><input class="boq-custom-price" type="number" min="0" step="0.01" value="0" required oninput="WTPages.calcBoqCustomRow(this)"></div>
          <div class="field"><label>Total</label><output class="boq-custom-total">—</output></div>
          <div class="field"><label>CC (Cost Centre)</label><select class="boq-custom-cost-center">${costCenters.map(c => `<option value="${c.id || c.Id}" ${String(c.name || c.Name).toLowerCase() === 'other' ? 'selected' : ''}>${esc(c.name || c.Name)}</option>`).join('')}</select></div>
          <div class="field"><label>Brand</label><input class="boq-custom-brand" maxlength="250"></div>
          <div class="field" style="grid-column:span 2"><label>Description</label><input class="boq-custom-description" placeholder="Defaults to the item name"></div>
          <div class="field"><label>Additional Consumption</label><input class="boq-custom-additional-qty" type="number" min="0" step="0.0001" value="0" oninput="WTPages.calcBoqCustomRow(this)"></div>
          <div class="field"><label>Price for Additional Consumption</label><input class="boq-custom-additional-price" type="number" min="0" step="0.01" value="0" oninput="WTPages.calcBoqCustomRow(this)"></div>
          <div class="field"><label>All Total</label><output class="boq-custom-all-total">—</output></div>
          <div class="field"><label>Remark</label><input class="boq-custom-remark"></div>
          <div class="field"><label>Attachment (any file)</label><input class="boq-custom-attachment" type="file" onchange="this.dataset.uploadedPath='';this.dataset.uploadedName=''"></div>
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:6px"><button type="button" class="btn sm danger" onclick="WTPages.removeBoqCustomRow(${key})"><i class="fa-solid fa-xmark"></i> Remove</button></div>
      </div>`);
    calcBoqCustomRow(container.lastElementChild);
  }

  function removeBoqCustomRow(key) {
    const rows = document.querySelectorAll('[data-custom-row]');
    if (rows.length <= 1) { showToast('At least one item is required.', 'info'); return; }
    document.querySelector(`[data-custom-row="${Number(key)}"]`)?.remove();
  }

  // Totals are shown in project currency; with no argument every row is recalculated (e.g. after the price currency changes).
  function calcBoqCustomRow(input) {
    const rows = input ? [input.closest('[data-custom-row]')].filter(Boolean) : [...document.querySelectorAll('[data-custom-row]')];
    const money = window.__boqCustomOptions?.money || { currency: 'USD', rate: null };
    const rate = boqRateFor($('#boqCustomCurrency')?.value || money.currency, money) || 0;
    rows.forEach(row => {
      const value = selector => Number(row.querySelector(selector)?.value || 0);
      const amount = value('.boq-custom-qty') * value('.boq-custom-price') * rate;
      const additional = value('.boq-custom-additional-qty') * value('.boq-custom-additional-price') * rate;
      row.querySelector('.boq-custom-total').textContent = boqMoney(amount, money.currency);
      row.querySelector('.boq-custom-all-total').textContent = boqMoney(amount + additional, money.currency);
    });
  }

  async function saveBoqCustomItems(event) {
    event.preventDefault();
    const pid = Number($('#boqCustomProject').value);
    const targetBoqId = Number($('#boqCustomTarget')?.value) || null;
    const sourceVersionId = Number($('#boqCustomSourceVersion')?.value) || null;
    const submit = event.target.querySelector('button[type="submit"]');
    try {
      if (submit) submit.disabled = true;
      const lines = [];
      for (const row of document.querySelectorAll('[data-custom-row]')) {
        const fileInput = row.querySelector('.boq-custom-attachment');
        const file = fileInput.files[0];
        if (file && !fileInput.dataset.uploadedPath) {
          const uploaded = await WisetrackAPI.uploadBoqAttachment(pid, file);
          fileInput.dataset.uploadedPath = uploaded.path;
          fileInput.dataset.uploadedName = uploaded.fileName;
        }
        lines.push({
          itemId: null,
          itemName: row.querySelector('.boq-custom-name').value.trim(),
          unit: row.querySelector('.boq-custom-unit').value.trim(),
          brand: row.querySelector('.boq-custom-brand').value.trim() || null,
          priceCurrency: $('#boqCustomCurrency')?.value || null,
          costCenterId: Number(row.querySelector('.boq-custom-cost-center')?.value) || null,
          quantity: Number(row.querySelector('.boq-custom-qty').value),
          unitPrice: Number(row.querySelector('.boq-custom-price').value || 0),
          description: row.querySelector('.boq-custom-description').value.trim() || null,
          additionalConsumption: Number(row.querySelector('.boq-custom-additional-qty').value || 0),
          additionalConsumptionUnitPrice: Number(row.querySelector('.boq-custom-additional-price').value || 0),
          remarks: row.querySelector('.boq-custom-remark').value.trim() || null,
          attachmentPath: fileInput.dataset.uploadedPath || null,
          attachmentName: fileInput.dataset.uploadedName || null
        });
      }
      const notes = targetBoqId ? ($('#boqCustomNotes')?.value || '').trim() : null;
      if (targetBoqId && !notes) { showToast('Revision notes are required.', 'danger'); return; }
      const result = await WisetrackAPI.createBoqFromMaster(pid, lines, targetBoqId, notes, sourceVersionId);
      const versions = result?.versions || result?.Versions || [];
      const newVersion = [...versions].sort((a, b) => Number(b.versionNo || b.VersionNo || 0) - Number(a.versionNo || a.VersionNo || 0))[0];
      closeAllModals();
      showToast(targetBoqId
        ? `${lines.length} custom item(s) added to new version ${newVersion ? boqVersionLabel(newVersion, versions) : ''}.`
        : `${lines.length} custom item(s) added to project BOQ.`);
      await pageBoq();
      if (targetBoqId && newVersion) await viewBoqVersion(targetBoqId, Number(newVersion.id || newVersion.Id));
    } catch (e) { showToast(e.message || 'Could not save custom items.', 'danger'); }
    finally { if (submit) submit.disabled = false; }
  }

  async function downloadBoqAttachment(encodedPath, encodedName) {
    try {
      const blob = await WisetrackAPI.downloadBoqAttachment(decodeURIComponent(encodedPath));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = decodeURIComponent(encodedName) || 'boq-attachment';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  function downloadBoqImportTemplate() {
    const rows = [
      ['Item Name', 'Unit', 'Quantity', 'Unit Price', 'CC', 'Additional Consumption', 'Price for Additional Consumption', 'Brand', 'Remarks'],
      ['Example item - replace this row', 'Nos', '1', '0.00', 'Other', '0', '0.00', '', 'Replace with your item details']
    ];
    const csv = '\uFEFF' + rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'boq-import-template.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function boqImport(targetBoqId = null, sourceVersionId = null) {
    const target = targetBoqId ? await WisetrackAPI.getBoq(targetBoqId) : null;
    const pid = Number(target?.projectId || target?.ProjectId) || await selectedProjectId();
    const money = await boqCurrencyInfo(pid);
    boqImportHeaders = [];
    boqImportMappings = {};
    boqImportAutoMapped = new Set();
    boqImportUserLocked = new Set();
    boqImportTotalRows = 0;
    openModal(targetBoqId ? 'Import into a new BOQ revision' : 'Import BOQ (flexible vendor file)', `
      <form onsubmit="WTPages.saveBoqImport(event)">
        <input type="hidden" id="boqProj" value="${pid}">
        <input type="hidden" id="boqTargetId" value="${targetBoqId || ''}">
        <input type="hidden" id="boqSourceVersionId" value="${sourceVersionId || ''}">
        <div class="field"><label>Title *</label><input id="boqTitle" value="${esc(target?.title || target?.Title || 'Imported BOQ')}" required></div>
        ${money.currency !== 'USD' ? `<div class="field"><label>Prices in the file are in *</label><select id="boqPriceCurrency">
          <option value="USD" ${money.rate ? 'selected' : 'disabled'}>USD → converted to ${esc(money.currency)} (× ${money.rate ? money.rate : 'multiplier not set'})</option>
          <option value="${esc(money.currency)}" ${money.rate ? '' : 'selected'}>${esc(money.currency)} (project currency)</option>
        </select></div>` : ''}
        <div class="field"><label>Excel / CSV / TSV from 3rd party (flexible column names)</label>
          <input type="file" id="boqFile" accept=".xlsx,.csv,.txt,.tsv" onchange="WTPages.previewBoqImportFile(this)">
          <button type="button" class="btn sm" style="margin-top:8px" onclick="WTPages.downloadBoqImportTemplate()"><i class="fa-solid fa-download"></i> Download standard CSV template</button>
          <small class="card-subtitle" style="display:block;margin-top:4px">Replace the sample row. Required columns: Item Name, Unit, Quantity, Unit Price, and CC (Cost Centre). Additional consumption, brand, and remarks are optional.</small>
        </div>
        <div class="field"><label>Worksheet name (optional for Excel)</label><input id="boqWorksheet" placeholder="For example: Civil. Leave blank to auto-detect the BOQ sheet." onchange="WTPages.previewBoqImportFile(document.getElementById('boqFile'))"></div>
        <div id="boqImportMapping" style="display:none;margin:12px 0;padding:14px;border:1px solid var(--border-color);border-radius:10px;background:var(--bg-card-hover)"></div>
        <div class="field"><label>Or paste rows</label>
          <textarea id="boqJson" rows="8" placeholder="Description,Unit,Quantity,Unit Price,CC&#10;Cable tray,Nos,10,1500,Other"></textarea>
        </div>
        <p style="font-size:12px;color:var(--text-muted)">File columns are previewed and mapped before validation. Validation errors can still be downloaded before import.</p>
        <div class="modalfoot" style="padding:0;margin-top:12px">
          <button type="button" class="btn" onclick="WTPages.saveBoqImport(event, false)">Validate only</button>
          <button class="btn primary" type="submit">Validate &amp; Import</button>
        </div>
      </form>`);
  }

  const BOQ_IMPORT_FIELDS = [
    { key: 'Description', label: 'Item Name / Description', required: true, aliases: ['itemname', 'description', 'desc', 'particulars', 'itemdescription', 'item', 'name', 'workdescription', 'materialdescription', 'scopeofwork'] },
    { key: 'Unit', label: 'Unit', required: true, aliases: ['unit', 'uom', 'uomunit', 'unitofmeasure', 'measurementunit'] },
    { key: 'Quantity', label: 'Quantity', required: true, aliases: ['quantity', 'qty', 'qnty', 'nos', 'qtynos', 'quantitynos', 'requiredqty', 'boqquantity'] },
    { key: 'UnitPrice', label: 'Unit Price', required: true, aliases: ['unitprice', 'price', 'rate', 'unitrate', 'purchaseprice', 'basicrate', 'estimatedrate', 'costperunit'] },
    { key: 'ItemCode', label: 'Item Code', aliases: ['itemcode', 'code', 'sku', 'itemno', 'itemnumber', 'materialcode', 'productcode', 'itemid'] },
    { key: 'DisplayLineNo', label: 'Line Number', aliases: ['slno', 'serialno', 'serialnumber', 'sno'] },
    { key: 'TotalAmount', label: 'Line Total', aliases: ['total', 'amount', 'totalamount', 'lineamount', 'linetotal', 'extendedamount', 'totalprice'] },
    { key: 'AdditionalConsumption', label: 'Additional Consumption', aliases: ['additionalconsumption', 'additionalqty', 'additionalquantity', 'additionalconsumptionqty'] },
    { key: 'AdditionalConsumptionUnitPrice', label: 'Additional Consumption Price', aliases: ['priceforadditionalconsumption', 'additionalconsumptionprice', 'additionalunitprice'] },
    { key: 'CostCenter', label: 'CC (Cost Centre)', required: true, aliases: ['costcentre', 'costcenter', 'ccname', 'cc'] },
    { key: 'Brand', label: 'Brand / Make', aliases: ['brand', 'make', 'manufacturer'] },
    { key: 'Remarks', label: 'Remarks', aliases: ['remark', 'remarks', 'notes', 'specification', 'specifications'] }
  ];

  function normalizeBoqHeader(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  async function previewBoqImportFile(input) {
    const file = input?.files?.[0];
    const target = $('#boqImportMapping');
    if (!target) return;
    const requestId = ++boqImportPreviewRequest;
    if (!file) { target.style.display = 'none'; boqImportHeaders = []; boqImportMappings = {}; boqImportAutoMapped.clear(); boqImportUserLocked.clear(); boqImportTotalRows = 0; return; }
    boqImportHeaders = [];
    boqImportMappings = {};
    boqImportAutoMapped.clear();
    boqImportUserLocked.clear();
    boqImportTotalRows = 0;
    target.style.display = 'block';
    target.innerHTML = '<div class="card-subtitle"><i class="fa-solid fa-spinner fa-spin"></i> Reading file headers...</div>';
    try {
      const form = new FormData();
      form.append('file', file);
      if ($('#boqWorksheet')?.value.trim()) form.append('worksheet', $('#boqWorksheet').value.trim());
      const preview = await WisetrackAPI.previewBoqImportFile(form);
      if (requestId !== boqImportPreviewRequest) return;
      boqImportHeaders = preview.headers || preview.Headers || [];
      boqImportTotalRows = Number(preview.totalRows ?? preview.TotalRows ?? 0);
      boqImportMappings = {};
      boqImportAutoMapped = new Set();
      boqImportUserLocked = new Set();
      const used = new Set();
      for (const field of BOQ_IMPORT_FIELDS) {
        const aliases = new Set(field.aliases);
        const sourceIndex = boqImportHeaders.findIndex((header, index) => !used.has(index) && aliases.has(normalizeBoqHeader(header)));
        if (sourceIndex >= 0) {
          boqImportMappings[field.key] = `#${sourceIndex}`;
          boqImportAutoMapped.add(field.key);
          used.add(sourceIndex);
        }
      }
      renderBoqImportMapping();
    } catch (error) {
      if (requestId !== boqImportPreviewRequest) return;
      target.innerHTML = `<div style="color:var(--danger,#b91c1c)">${esc(error.message || 'Could not read import file headers.')}</div>`;
    }
  }

  function renderBoqImportMapping() {
    const target = $('#boqImportMapping');
    if (!target) return;
    const rows = BOQ_IMPORT_FIELDS.map(field => {
      const selected = boqImportMappings[field.key] || '';
      const selectedIndex = selected.startsWith('#') ? Number(selected.slice(1)) : -1;
      const usedByOthers = new Set(Object.entries(boqImportMappings).filter(([key, value]) => key !== field.key && value).map(([, value]) => value));
      const options = [`<option value="">${field.required ? 'Select a column (required)' : 'Not mapped'}</option>`, ...boqImportHeaders.map((header, index) => {
        const value = `#${index}`;
        const disabled = usedByOthers.has(value) && value !== selected;
        return `<option value="${value}" ${index === selectedIndex ? 'selected' : ''} ${disabled ? 'disabled' : ''}>${esc(header || `Column ${index + 1}`)}</option>`;
      })].join('');
      const autoMapped = boqImportAutoMapped.has(field.key);
      const state = selected
        ? `<span class="badge green">${autoMapped ? 'Auto-mapped' : 'Mapped'}</span>`
        : '<span class="badge amber">Choose column</span>';
      return `<tr><td style="font-weight:700">${esc(field.label)}${field.required ? ' *' : ''}</td><td><select data-boq-map="${field.key}" onchange="WTPages.changeBoqImportMapping(this)">${options}</select></td><td>${state}</td></tr>`;
    }).join('');
    target.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px"><strong>Map file columns</strong><span class="card-subtitle">${boqImportTotalRows} data row(s) detected</span></div><p class="card-subtitle" style="margin:0 0 10px">Recognized columns are mapped automatically. You can change any mapping; one file column can map to only one BOQ field.</p><div class="table-wrap"><table class="table"><thead><tr><th>BOQ field</th><th>Imported file header</th><th>Match</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function changeBoqImportMapping(select) {
    boqImportMappings[select.dataset.boqMap] = select.value;
    boqImportAutoMapped.delete(select.dataset.boqMap);
    boqImportUserLocked.delete(select.dataset.boqMap);
    renderBoqImportMapping();
  }

  async function saveBoqImport(e, commitFlag) {
    e.preventDefault();
    try {
      const file = $('#boqFile')?.files?.[0];
      const commit = commitFlag !== false;
      if (file) {
        const missing = BOQ_IMPORT_FIELDS.filter(field => field.required && !boqImportMappings[field.key]);
        if (missing.length) { showToast(`Map required fields: ${missing.map(field => field.label).join(', ')}.`, 'danger'); return; }
      }
      let result;
      if (file) {
        const form = new FormData();
        form.append('projectId', $('#boqProj').value);
        if ($('#boqTargetId')?.value) form.append('boqId', $('#boqTargetId').value);
        if ($('#boqSourceVersionId')?.value) form.append('sourceVersionId', $('#boqSourceVersionId').value);
        form.append('title', $('#boqTitle').value.trim());
        if ($('#boqWorksheet')?.value.trim()) form.append('worksheet', $('#boqWorksheet').value.trim());
        form.append('commit', String(commit));
        form.append('file', file);
        form.append('columnMapping', JSON.stringify(boqImportMappings));
        if ($('#boqPriceCurrency')?.value) form.append('priceCurrency', $('#boqPriceCurrency').value);
        result = await WisetrackAPI.importBoqFile(form);
      } else {
        let text = ($('#boqJson').value || '').trim();
        let lines;
        if (text.startsWith('[')) {
          lines = JSON.parse(text);
        } else {
        const rows = typeof wtParseFlexibleTable === 'function' ? wtParseFlexibleTable(text) : [];
        lines = rows.map((r, i) => ({
          itemCode: (typeof wtPick === 'function' ? wtPick(r, ['itemcode', 'code', 'item', 'sku']) : r.itemcode) || null,
          description: (typeof wtPick === 'function' ? wtPick(r, ['description', 'desc', 'particulars', 'name', 'itemdescription']) : r.description) || '',
          quantity: Number((typeof wtPick === 'function' ? wtPick(r, ['quantity', 'qty', 'qnty', 'nos']) : r.quantity) || 0),
          unitPrice: Number((typeof wtPick === 'function' ? wtPick(r, ['unitprice', 'price', 'rate', 'unitrate', 'purchaseprice']) : r.unitprice) || 0),
          costCenterName: (typeof wtPick === 'function' ? wtPick(r, ['cc', 'costcentre', 'costcenter', 'ccname']) : r.cc) || null,
          additionalConsumption: Number((typeof wtPick === 'function' ? wtPick(r, ['additionalconsumption', 'additionalqty', 'additionalquantity']) : r.additionalconsumption) || 0),
          additionalConsumptionUnitPrice: Number((typeof wtPick === 'function' ? wtPick(r, ['priceforadditionalconsumption', 'additionalconsumptionprice', 'additionalunitprice']) : r.additionalconsumptionunitprice) || 0),
          unit: (typeof wtPick === 'function' ? wtPick(r, ['unit', 'uom']) : r.unit) || null,
          brand: (typeof wtPick === 'function' ? wtPick(r, ['brand', 'make']) : r.brand) || null,
          remarks: (typeof wtPick === 'function' ? wtPick(r, ['remarks', 'remark', 'notes']) : r.remarks) || null,
          lineNo: i + 1
        }));
        }
        result = await WisetrackAPI.importBoq({
          projectId: Number($('#boqProj').value),
          boqId: Number($('#boqTargetId')?.value) || null,
          sourceVersionId: Number($('#boqSourceVersionId')?.value) || null,
          title: $('#boqTitle').value.trim(),
          priceCurrency: $('#boqPriceCurrency')?.value || null,
          commit,
          lines
        });
      }
      if (!result.isValid && (result.errors || []).length) {
        const csvCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const csv = '\uFEFFRow,Field,Message\n' + result.errors.map(er =>
          [er.row ?? er.Row, er.field ?? er.Field, er.message ?? er.Message].map(csvCell).join(',')).join('\n');
        if (typeof wtDownloadText === 'function') wtDownloadText('boq-validation-errors.csv', csv);
        showToast(`${result.errorCount || result.errors.length} validation errors — report downloaded`, 'danger');
        return;
      }
      if (!commit) {
        showToast('Validation passed. Click Import to commit.');
        return;
      }
      const targetBoqId = Number($('#boqTargetId')?.value) || null;
      const importedBoq = result.committedBoq || result.CommittedBoq;
      const versions = importedBoq?.versions || importedBoq?.Versions || [];
      const newVersion = [...versions].sort((a, b) => Number(b.versionNo || b.VersionNo || 0) - Number(a.versionNo || a.VersionNo || 0))[0];
      const newVersionLabel = newVersion ? boqVersionLabel(newVersion, versions) : '';
      closeAllModals();
      showToast(targetBoqId
        ? `Imported into new version ${newVersionLabel || ''}. New items are highlighted in green.`
        : 'Imported');
      await pageBoq();
      if (targetBoqId && newVersion) await viewBoqVersion(targetBoqId, Number(newVersion.id || newVersion.Id));
    } catch (err) {
      showToast(err.message || 'BOQ import failed. Please retry.', 'danger');
    }
  }

  function renderBoqReadOnlyItems(items, label) {
    const rows = sortBoqItems(items).map((item, index) => {
      const quantity = Number(item.quantity ?? item.Quantity ?? 0);
      const unitPrice = Number(item.unitPrice ?? item.UnitPrice ?? 0);
      const amount = Number(item.amount ?? item.Amount ?? quantity * unitPrice);
      const additionalQty = Number(item.additionalConsumption ?? item.AdditionalConsumption ?? 0);
      const additionalPrice = Number(item.additionalConsumptionUnitPrice ?? item.AdditionalConsumptionUnitPrice ?? 0);
      const additionalAmount = Number(item.additionalConsumptionAmount ?? item.AdditionalConsumptionAmount ?? additionalQty * additionalPrice);
      const allTotal = Number(item.allTotal ?? item.AllTotal ?? amount + additionalAmount);
      return `<tr>
        <td>${index + 1}</td>
        <td>${esc(item.itemName || item.ItemName || item.itemCode || item.ItemCode || item.description || item.Description || '—')}</td>
        <td>${esc(item.unit || item.Unit || '—')}</td>
        <td>${unitPrice.toLocaleString('en-US')}</td>
        <td>${quantity.toLocaleString('en-US')}</td>
        <td>${amount.toLocaleString('en-US')}</td>
        <td>${esc(item.description || item.Description || '—')}</td>
        <td>${additionalQty.toLocaleString('en-US')}</td>
        <td>${additionalPrice.toLocaleString('en-US')}</td>
        <td>${additionalAmount.toLocaleString('en-US')}</td>
        <td>${allTotal.toLocaleString('en-US')}</td>
        <td>${esc(item.remarks || item.Remarks || '—')}</td>
      </tr>`;
    }).join('');
    return `<h3 style="margin:18px 0 8px">Original ${esc(label)} (Read-only)</h3>
      <div class="table-wrap"><table class="table"><thead><tr>
        <th>#</th><th>Item</th><th>Unit</th><th>Purchase Price</th><th>Quantity</th><th>Total</th><th>Description</th>
        <th>Additional Consumption</th><th>Additional Price</th><th>Additional Total</th><th>All Total</th><th>Remark</th>
      </tr></thead><tbody>${rows || '<tr><td colspan="12">No items in the original version.</td></tr>'}</tbody></table></div>`;
  }

  async function viewBoq(id, editMode = false, sourceVersionId = null) {
    try {
      const b = await WisetrackAPI.getBoq(id);
      const projectId = Number(b.projectId || b.ProjectId);
      const boqCostCenters = await WisetrackAPI.getCostCenters(projectId).catch(() => []);
      const { currency: cur } = await boqCurrencyInfo(projectId);
      const boqCostCenterNames = new Map(boqCostCenters.map(center => [Number(center.id || center.Id), center.name || center.Name]));
      const canCreate = !wtCan || wtCan('BOQ', 'edit', projectId);
      const canUpdate = !wtCan || wtCan('BOQ', 'update', projectId);
      const versions = b.versions || b.Versions || [];
      const latest = versions.slice().sort((a, c) => (c.versionNo || c.VersionNo || 0) - (a.versionNo || a.VersionNo || 0))[0];
      const first = versions.slice().sort((a, c) => (a.versionNo || a.VersionNo || 0) - (c.versionNo || c.VersionNo || 0))[0];
      const sourceVersion = sourceVersionId ? versions.find(v => Number(v.id || v.Id) === Number(sourceVersionId)) : latest;
      if (sourceVersionId && !sourceVersion) throw new Error('The selected BOQ version was not found.');
      const currentBaseline = versions.find(v => v.isCurrentBaseline || v.IsCurrentBaseline);
      const items = sortBoqItems(sourceVersion?.items || sourceVersion?.Items || b.items || b.Items || []);
      const sourceVersionIdForSave = sourceVersion?.id || sourceVersion?.Id;
      const canEditRevision = editMode && canUpdate;
      const isAdmin = typeof wtIsAdmin === 'function' && wtIsAdmin();
      const isLatestVersion = Number(latest?.id || latest?.Id) === Number(sourceVersionIdForSave);
      const canEditCostCenter = isAdmin && (isLatestVersion || (!!currentBaseline && Number(currentBaseline.id || currentBaseline.Id) === Number(sourceVersionIdForSave)));
      const latestLabel = boqVersionLabel(sourceVersion, versions);
      const firstLabel = boqVersionLabel(first, versions);
      const baselineLabel = boqVersionLabel(currentBaseline, versions);
      const draftLabel = `v1.${versions.length}`;
      const newLineNos = canEditRevision ? new Set() : boqNewLineNos(sourceVersion, versions);
      openModal(`BOQ — ${esc(b.title || b.name || '#' + id)}`, `
        ${editMode && canCreate ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <button class="btn sm" onclick="WTPages.boqFromMaster(${id},${sourceVersionIdForSave})">Add from Master Items</button>
          <button class="btn sm primary" onclick="WTPages.boqCustomItems(${id},${sourceVersionIdForSave})"><i class="fa-solid fa-plus"></i> Add custom item (not in Item Master)</button>
          <button class="btn sm" onclick="WTPages.boqImport(${id},${sourceVersionIdForSave})">Import vendor file</button>
        </div>` : ''}
        <div style="margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          ${editMode ? `<span class="badge blue">Source version: ${esc(latestLabel)}</span><span class="badge gray">New revision: ${esc(draftLabel)}</span>` : `<span class="badge blue">${esc(b.status || b.Status || 'Draft')}</span><span class="badge gray">BOQ Version: First ${esc(firstLabel)} / Latest ${esc(latestLabel)} / Baseline ${esc(baselineLabel)}</span><span class="badge gray">Latest: ${esc(latestLabel)}</span><span class="badge green">Current Baseline: ${esc(baselineLabel)}</span>`}
          ${sourceVersion?.remarks || sourceVersion?.Remarks ? `<small style="color:var(--text-muted)">${esc(sourceVersion.remarks || sourceVersion.Remarks)}</small>` : ''}
        </div>
        <p class="card-subtitle">${canEditRevision ? `Editing a draft for ${draftLabel}, copied from ${latestLabel}. To add new lines use the buttons above (each one saves its own new version). Use "Save all changes" only to change remarks / additional consumption / removals; ${draftLabel} is created when you save.` : `Showing ${latestLabel}. This version is read-only. Use Add additional item to prepare a revision from this version.`}</p>
        ${BOQ_LEGEND_HTML}
        ${canEditRevision ? `<h3 style="margin:18px 0 8px">Revision from ${esc(latestLabel)} (Editable)</h3>` : ''}
        ${canEditRevision || canEditCostCenter ? `<div style="display:flex;justify-content:flex-end;margin:8px 0"><button class="btn primary" onclick="WTPages.saveBoqRevisionItems(${id},${sourceVersionIdForSave},${canEditRevision})">Save all changes</button></div>` : ''}
        <div class="table-wrap"><table class="table" id="boqRevisionItemsTable">
          <thead><tr><th>#</th><th>Item</th><th>CC</th><th>Unit</th><th>Purchase Price (${esc(cur)})</th><th>Quantity</th><th>Description</th><th>Image</th><th>Total (${esc(cur)})</th><th>Brand</th><th>Remark</th><th>Attachment</th><th>Additional Consumption</th><th>Price for Additional Consumption (${esc(cur)})</th><th>Total Amount for Additional Qty (${esc(cur)})</th><th>All Total (${esc(cur)})</th><th>Action</th></tr></thead>
          <tbody>
            ${items.length ? items.map((it, index) => `
              <tr class="${newLineNos.has(Number(it.lineNo ?? it.LineNo)) ? 'boq-row-new' : ''}" data-item-id="${it.id || it.Id}" data-line-no="${it.lineNo ?? it.LineNo ?? ''}" data-unit-price="${it.unitPrice ?? it.UnitPrice ?? 0}" data-quantity="${it.quantity ?? it.Quantity ?? 0}" data-description="${esc(it.description ?? it.Description ?? '')}">
                <td>${index + 1}</td>
                <td>${esc(it.itemName || it.ItemName || it.itemCode || it.ItemCode || it.item?.name || it.Item?.name || '—')}${boqItemTags(it, newLineNos)}</td>
                <td>${canEditCostCenter ? `<select id="boqCostCenter-${it.id || it.Id}">${boqCostCenters.map(cc => `<option value="${cc.id || cc.Id}" ${Number(cc.id || cc.Id) === Number(it.costCenterId || it.CostCenterId) ? 'selected' : ''}>${esc(cc.name || cc.Name)}</option>`).join('')}</select>` : esc(it.costCenterName || it.CostCenterName || boqCostCenterNames.get(Number(it.costCenterId || it.CostCenterId)) || 'Other')}</td>
                <td>${esc(it.unit || it.Unit || it.item?.unit?.name || it.Item?.unit?.name || '—')}</td>
                <td>${boqPriceCell(it, cur)}</td>
                <td>${Number(it.quantity ?? it.Quantity ?? 0).toLocaleString('en-US')}</td>
                <td>${esc(it.description || it.Description || it.itemName || "-")}</td>
                <td>${(it.imageUrl || it.ImageUrl || it.item?.imageUrl || it.Item?.imageUrl) ? `<a href="${esc(it.imageUrl || it.ImageUrl || it.item?.imageUrl || it.Item?.imageUrl)}" target="_blank" rel="noopener">View</a>` : '—'}</td>
                <td><strong id="boqAmount-${it.id || it.Id}">${Number(it.amount ?? it.Amount ?? 0).toLocaleString('en-US')}</strong></td>
                <td>${esc(it.brand || it.Brand || it.item?.brand?.name || it.Item?.brand?.name || '—')}</td>
                <td>${!canEditRevision ? esc(it.remarks || it.Remarks || '—') : `<input id="boqRemark-${it.id || it.Id}" value="${esc(it.remarks || it.Remarks || '')}" style="min-width:120px">`}</td>
                <td>${(it.attachmentPath || it.AttachmentPath) ? `<button class="btn sm" onclick="WTPages.downloadBoqAttachment('${encodeURIComponent(it.attachmentPath || it.AttachmentPath)}','${encodeURIComponent(it.attachmentName || it.AttachmentName || 'boq-attachment')}')">${esc(it.attachmentName || it.AttachmentName || 'Download')}</button>` : '—'}</td>
                <td>${!canEditRevision ? '—' : `<button class="btn sm danger" onclick="WTPages.markBoqRevisionItemRemoved(${it.id || it.Id})">Remove</button>`}</td>
              </tr>`).join('') : `<tr><td colspan="12">No line items</td></tr>`}
          </tbody>
        </table></div>
      `);
      hydrateBoqRevisionAdditionalColumns(items, canEditRevision);
      document.getElementById('modal')?.classList.add('boq-fullscreen');
      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 50);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  function hydrateBoqRevisionAdditionalColumns(items, canEditRevision) {
    const table = $('#boqRevisionItemsTable');
    if (!table) return;
    const itemById = new Map(items.map(item => [Number(item.id || item.Id), item]));
    table.querySelectorAll('tbody tr[data-item-id]').forEach(row => {
      const id = Number(row.dataset.itemId);
      const item = itemById.get(id);
      if (!item) return;
      if (item.itemId || item.ItemId) {
        const priceField = row.querySelector('input[id^="boqPrice-"]');
        const descriptionField = row.querySelector('input[id^="boqDesc-"]');
        [priceField, descriptionField].filter(Boolean).forEach(field => {
          field.readOnly = true;
          field.title = 'This value comes from Item Master';
        });
      }
      const additionalQty = Number(item.additionalConsumption ?? item.AdditionalConsumption ?? 0);
      const additionalPrice = Number(item.additionalConsumptionUnitPrice ?? item.AdditionalConsumptionUnitPrice ?? 0);
      const additionalAmount = Number(item.additionalConsumptionAmount ?? item.AdditionalConsumptionAmount ?? 0) || additionalQty * additionalPrice;
      const regularAmount = Number(item.amount ?? item.Amount ?? 0);
      const allTotal = Number(item.allTotal ?? item.AllTotal ?? 0) || regularAmount + additionalAmount;
      const cells = [
        '<td>' + (canEditRevision ? '<input id="boqAdditionalQty-' + id + '" type="number" min="0" step="0.0001" value="' + additionalQty + '" style="width:110px">' : additionalQty.toLocaleString('en-US')) + '</td>',
        '<td>' + (canEditRevision ? '<input id="boqAdditionalPrice-' + id + '" type="number" min="0" step="0.01" value="' + additionalPrice + '" style="width:125px">' : additionalPrice.toLocaleString('en-US')) + '</td>',
        '<td><span id="boqAdditionalAmount-' + id + '">' + additionalAmount.toLocaleString('en-US') + '</span></td>',
        '<td><strong id="boqAllTotal-' + id + '">' + allTotal.toLocaleString('en-US') + '</strong></td>'
      ];
      cells.forEach((html, cellIndex) => {
        const newCell = document.createElement('td');
        newCell.innerHTML = html.slice(4, -5);
        if (additionalQty > 0 && cellIndex < 3) newCell.classList.add('boq-cell-additional');
        row.insertBefore(newCell, row.lastElementChild);
      });
      if (canEditRevision) {
        row.querySelectorAll('#boqAdditionalQty-' + id + ', #boqAdditionalPrice-' + id).forEach(input => {
          input.addEventListener('input', () => calcBoqRevisionTotals(id));
        });
        row.querySelector('input[id^="boqQty-"]')?.addEventListener('input', () => calcBoqRevisionTotals(id));
        row.querySelector('input[id^="boqPrice-"]')?.addEventListener('input', () => calcBoqRevisionTotals(id));
      }
    });
    table.querySelectorAll('tbody td[colspan="12"]').forEach(cell => { cell.colSpan = 17; });
  }

  function calcBoqRevisionTotals(itemId) {
    const row = document.querySelector('#boqRevisionItemsTable tr[data-item-id="' + itemId + '"]');
    if (!row) return;
    const quantity = Number(row.dataset.quantity || 0);
    const price = Number(row.dataset.unitPrice || 0);
    const additionalQty = Number(row.querySelector('#boqAdditionalQty-' + itemId)?.value ?? 0);
    const additionalPrice = Number(row.querySelector('#boqAdditionalPrice-' + itemId)?.value ?? 0);
    const amount = quantity * price;
    const additionalAmount = additionalQty * additionalPrice;
    const format = value => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const regularTotal = document.getElementById('boqAmount-' + itemId);
    const additionalTotal = document.getElementById('boqAdditionalAmount-' + itemId);
    const allTotal = document.getElementById('boqAllTotal-' + itemId);
    if (regularTotal) regularTotal.textContent = format(amount);
    if (additionalTotal) additionalTotal.textContent = format(additionalAmount);
    if (allTotal) allTotal.textContent = format(amount + additionalAmount);
  }

  function markBoqRevisionItemRemoved(itemId) {
    const row = document.querySelector(`#boqRevisionItemsTable tr[data-item-id="${Number(itemId)}"]`);
    if (!row) return;
    row.dataset.removeLine = 'true';
    row.style.display = 'none';
  }

  async function createBoqRevision(id, sourceVersionId = null) {
    try {
      await viewBoq(id, true, sourceVersionId);
      showToast('Revision draft opened. Add your changes, then save to create the new version.');
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function viewBoqVersion(boqId, versionId) {
    try {
      const boq = await WisetrackAPI.getBoq(boqId);
      const versions = boq.versions || boq.Versions || [];
      const version = versions.find(v => Number(v.id || v.Id) === Number(versionId));
      if (!version) throw new Error('BOQ version was not found.');
      const items = sortBoqItems(version.items || version.Items || []);
      const costCenters = await WisetrackAPI.getCostCenters(boq.projectId || boq.ProjectId).catch(() => []);
      const costCenterNames = new Map((costCenters || []).map(cc => [Number(cc.id || cc.Id), cc.name || cc.Name || '']));
      const { currency: cur } = await boqCurrencyInfo(Number(boq.projectId || boq.ProjectId));
      const label = boqVersionLabel(version, versions);
      const newLineNos = boqNewLineNos(version, versions);
      const rows = items.map((item, index) => {
        const additionalQty = Number(item.additionalConsumption ?? item.AdditionalConsumption ?? 0);
        const additionalPrice = Number(item.additionalConsumptionUnitPrice ?? item.AdditionalConsumptionUnitPrice ?? 0);
        const amount = Number(item.amount ?? item.Amount ?? Number(item.quantity ?? item.Quantity ?? 0) * Number(item.unitPrice ?? item.UnitPrice ?? 0));
        const additionalAmount = Number(item.additionalConsumptionAmount ?? item.AdditionalConsumptionAmount ?? additionalQty * additionalPrice);
        const imageUrl = item.imageUrl || item.ImageUrl || item.item?.imageUrl || item.Item?.ImageUrl;
        const attachmentPath = item.attachmentPath || item.AttachmentPath;
        const attachmentName = item.attachmentName || item.AttachmentName || 'Download';
        const additionalClass = additionalQty > 0 ? ' class="boq-cell-additional"' : '';
        return `<tr class="${newLineNos.has(Number(item.lineNo ?? item.LineNo)) ? 'boq-row-new' : ''}">
          <td>${index + 1}</td>
          <td>${esc(item.itemName || item.ItemName || item.itemCode || item.ItemCode || item.description || item.Description || '—')}${boqItemTags(item, newLineNos)}</td>
          <td>${esc(item.costCenterName || item.CostCenterName || costCenterNames.get(Number(item.costCenterId || item.CostCenterId)) || 'Other')}</td>
          <td>${esc(item.unit || item.Unit || item.item?.unit?.name || item.Item?.Unit?.Name || '—')}</td>
          <td>${boqPriceCell(item, cur)}</td>
          <td>${Number(item.quantity ?? item.Quantity ?? 0).toLocaleString('en-US')}</td>
          <td>${esc(item.description || item.Description || item.itemName || '—')}</td>
          <td>${imageUrl ? `<a href="${esc(imageUrl)}" target="_blank" rel="noopener">View</a>` : '—'}</td>
          <td><strong>${amount.toLocaleString('en-US')}</strong></td>
          <td>${esc(item.brand || item.Brand || item.item?.brand?.name || item.Item?.Brand?.Name || '—')}</td>
          <td>${esc(item.remarks || item.Remarks || '—')}</td>
          <td>${attachmentPath ? `<button class="btn sm" onclick="WTPages.downloadBoqAttachment('${encodeURIComponent(attachmentPath)}','${encodeURIComponent(attachmentName)}')">${esc(attachmentName)}</button>` : '—'}</td>
          <td${additionalClass}>${additionalQty.toLocaleString('en-US')}</td>
          <td${additionalClass}>${additionalPrice.toLocaleString('en-US')}</td>
          <td${additionalClass}>${additionalAmount.toLocaleString('en-US')}</td>
          <td>${Number(item.allTotal ?? item.AllTotal ?? amount + additionalAmount).toLocaleString('en-US')}</td>
          <td>—</td>
        </tr>`;
      }).join('');
      openModal(`BOQ Version ${esc(label)} — ${esc(boq.title || boq.Title || 'BOQ')}`, `
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <span class="badge blue">Version ${esc(label)}</span>
          <span class="badge gray">Created ${esc((version.createdAt || version.CreatedAt || '').toString().replace('T', ' ').slice(0, 19) || '—')}</span>
          ${version.isCurrentBaseline || version.IsCurrentBaseline ? '<span class="badge green">Current Baseline</span>' : ''}
          <span>${esc(version.remarks || version.Remarks || '')}</span>
        </div>
        ${BOQ_LEGEND_HTML}
        <div class="table-wrap boq-version-table-wrap"><table class="table"><thead><tr><th>#</th><th>Item</th><th>CC</th><th>Unit</th><th>Purchase Price (${esc(cur)})</th><th>Quantity</th><th>Description</th><th>Image</th><th>Total (${esc(cur)})</th><th>Brand</th><th>Remark</th><th>Attachment</th><th>Additional Consumption</th><th>Price for Additional Consumption (${esc(cur)})</th><th>Total Amount for Additional Qty (${esc(cur)})</th><th>All Total (${esc(cur)})</th><th>Action</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="17">No items in this version.</td></tr>'}</tbody></table></div>`);
      document.getElementById('modal')?.classList.add('boq-fullscreen');
      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 50);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function saveBoqRevisionItem(boqId, versionId, itemId) {
    try {
      const row = document.querySelector(`#boqRevisionItemsTable tr[data-item-id="${itemId}"]`);
      if (!row) throw new Error('BOQ line was not found.');
      await WisetrackAPI.updateBoqRevisionItem(boqId, versionId, itemId, {
        quantity: Number(row.dataset.quantity),
        unitPrice: Number(row.dataset.unitPrice),
        additionalConsumption: Number($(`#boqAdditionalQty-${itemId}`)?.value || 0),
        additionalConsumptionUnitPrice: Number($(`#boqAdditionalPrice-${itemId}`)?.value || 0),
        description: row.dataset.description || '',
        remarks: $(`#boqRemark-${itemId}`).value.trim() || null
        ,costCenterId: Number($(`#boqCostCenter-${itemId}`)?.value) || null
      });
      showToast('Revision line saved. Earlier versions remain unchanged.');
      closeAllModals();
      if (document.getElementById('boqBody')) await pageBoq();
      await viewBoq(boqId);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function saveBoqRevisionItems(boqId, versionId, createVersionOnSave = false) {
    const allRows = [...document.querySelectorAll('#boqRevisionItemsTable tbody tr[data-item-id]')];
    const removedRows = allRows.filter(row => row.dataset.removeLine === 'true');
    const rows = allRows.filter(row => row.dataset.removeLine !== 'true');
    const lines = rows.map(row => {
      const itemId = Number(row.dataset.itemId);
      return { itemId, lineNo: Number(row.dataset.lineNo), values: {
        quantity: Number(row.dataset.quantity),
        unitPrice: Number(row.dataset.unitPrice),
        additionalConsumption: Number($(`#boqAdditionalQty-${itemId}`)?.value || 0),
        additionalConsumptionUnitPrice: Number($(`#boqAdditionalPrice-${itemId}`)?.value || 0),
        description: row.dataset.description || '',
        remarks: $(`#boqRemark-${itemId}`)?.value.trim() || null,
        costCenterId: Number($(`#boqCostCenter-${itemId}`)?.value) || null
      }};
    });
    if (!lines.length && !removedRows.length) { showToast('There are no line changes to save.', 'info'); return; }
    try {
      let targetVersionId = versionId;
      if (createVersionOnSave) {
        const notes = prompt('Revision notes *', '');
        if (notes === null) return;
        if (!notes.trim()) { showToast('Revision notes are required.', 'danger'); return; }
        const created = await WisetrackAPI.createBoqRevision(boqId, notes.trim(), versionId);
        targetVersionId = Number(created.id || created.Id);
        let createdItems = created.items || created.Items || [];
        if (!createdItems.length) {
          const boq = await WisetrackAPI.getBoq(boqId);
          const latest = [...(boq.versions || boq.Versions || [])].sort((a, b) => Number(b.versionNo || b.VersionNo) - Number(a.versionNo || a.VersionNo))[0];
          targetVersionId = Number(latest.id || latest.Id);
          createdItems = latest.items || latest.Items || [];
        }
        const newIdByLine = new Map(createdItems.map(item => [Number(item.lineNo ?? item.LineNo), Number(item.id || item.Id)]));
        lines.forEach(line => { line.itemId = newIdByLine.get(line.lineNo) || line.itemId; });
        for (const row of removedRows) {
          const copiedItemId = newIdByLine.get(Number(row.dataset.lineNo));
          if (copiedItemId) await WisetrackAPI.removeBoqRevisionItem(boqId, targetVersionId, copiedItemId);
        }
      } else {
        for (const row of removedRows) await WisetrackAPI.removeBoqRevisionItem(boqId, targetVersionId, Number(row.dataset.itemId));
      }
      if (lines.length) await WisetrackAPI.updateBoqRevisionItems(boqId, targetVersionId, lines);
      showToast(createVersionOnSave ? 'Changes saved. A new BOQ version was created; earlier versions remain unchanged.' : 'Changes saved to this BOQ version. Earlier versions remain unchanged.');
      closeAllModals();
      if (document.getElementById('boqBody')) await pageBoq();
      await viewBoq(boqId);
    } catch (e) { showToast(e.message || 'Could not save BOQ lines.', 'danger'); }
  }

  async function removeBoqRevisionItem(boqId, versionId, itemId) {
    if (!confirm('Remove this line from the current draft revision?')) return;
    try {
      await WisetrackAPI.removeBoqRevisionItem(boqId, versionId, itemId);
      showToast('BOQ line removed from this revision.');
      closeAllModals();
      if (document.getElementById('boqBody')) await pageBoq();
      await viewBoq(boqId);
    } catch (e) { showToast(e.message || 'Could not remove BOQ line.', 'danger'); }
  }

  async function setBoqBaseline(id, versionId) {
    try {
      await WisetrackAPI.setBoqBaseline(id, versionId);
      showToast('Current project baseline updated.');
      await pageBoq();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  // ---------- TASKS / MILESTONES / PLANNING / DSR ----------
  async function loadTaskEvidenceInBackground(tasks) {
    const pending = [...tasks];
    const worker = async () => {
      while (pending.length) {
        const task = pending.shift();
        try {
          const files = await WisetrackAPI.getTaskFiles(task.id);
          const slot = document.getElementById(`taskFiles-${Number(task.id)}`);
          if (slot && Array.isArray(files)) slot.innerHTML = files.map(file => `<button class="btn sm" style="margin-top:4px" onclick="WTPages.downloadTaskEvidence(${Number(file.id)})"><i class="fa-solid fa-paperclip"></i> ${esc(file.fileName || 'Evidence')}</button>`).join(' ');
        } catch (_) { /* File links must not block task rows. */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
  }

  async function pageTasks(kind) {
    const el = root();
    const projects = await loadProjectsList();
    const resorts = kind === 'daily' ? await WisetrackAPI.getResorts().catch(() => []) : [];
    let dailyResortIds = [];
    let dailyProjects = [];
    if (kind === 'daily') {
      try { dailyResortIds = JSON.parse(localStorage.getItem('WISETRACK_DSR_RESORTS') || '[]').map(String); } catch (_) {}
      if (!dailyResortIds.length) {
        const currentResort = localStorage.getItem('WISETRACK_SELECTED_RESORT') || String(resorts[0]?.id || '');
        if (currentResort) dailyResortIds = [String(currentResort).replace(/^RES-/, '')];
      }
      localStorage.setItem('WISETRACK_DSR_RESORTS', JSON.stringify(dailyResortIds));
      const projectBatches = await Promise.all(resorts.map(r => WisetrackAPI.getProjects(r.id).catch(() => [])));
      dailyProjects = projectBatches.flatMap((rows, i) => (rows || []).map(p => ({ ...p, _resortId: String(resorts[i]?.id || '') })))
        .filter((p, i, all) => all.findIndex(x => String(x.id) === String(p.id)) === i);
      if (!dailyProjects.length) dailyProjects = projects;
    }
    const pid = await selectedProjectId(projects);
    const title = kind === 'milestones' ? 'Milestones' : kind === 'daily' ? 'Daily Site Progress Report (DSR)' : 'Tasks & Planning';
    const selectedMeta = projects.find(p => String(p.id) === String(pid));
    const canCreateTask = typeof wtCan !== 'function' || wtCan('Tasks', 'edit', Number(pid));
    const canEditTask = typeof wtCan !== 'function' || wtCan('Tasks', 'update', Number(pid));
    const canCreateMilestone = typeof wtCan !== 'function' || wtCan('Tasks', 'edit', Number(pid));
    const canImportTask = typeof wtCanAction !== 'function' || wtCanAction('Tasks', 'import', Number(pid));
    const canExportTask = typeof wtCanAction !== 'function' || wtCanAction('Tasks', 'export', Number(pid));
    const selectedLabel = kind === 'daily'
      ? (dailyResortIds.map(id => resorts.find(r => String(r.id) === id)?.name || `Resort ${id}`).join(', ') || 'No resorts selected')
      : selectedMeta
      ? (selectedMeta.name || selectedMeta.title || 'Project')
      : (pid ? `Project #${pid}` : 'No project');

    el.innerHTML = pageHead(title, `Showing ${selectedLabel} `,
      (kind === 'milestones'
        ? ` ${canImportTask ? `<button class="btn" onclick="WTPages.openMilestoneTemplateModal()">Templates / Excel import</button>` : ''}${canCreateMilestone ? `<button class="btn primary" onclick="WTPages.openMilestoneModal()">+ Milestone</button>` : ''}`
        : kind === 'daily'
        ? ` <div class="daily-resort-filter" style="position:relative;display:inline-block;margin-right:6px;">
              <button class="btn" type="button" onclick="WTPages.toggleDailyResortMenu()"><i class="fa-solid fa-hotel"></i> Resorts (${dailyResortIds.length}) <i class="fa-solid fa-chevron-down"></i></button>
              <div id="dailyResortMenu" class="card" style="display:none;position:absolute;z-index:30;top:calc(100% + 4px);left:0;min-width:240px;max-height:280px;overflow:auto;padding:8px;box-shadow:var(--shadow-md);">
                ${resorts.map(r => `<label style="display:flex;align-items:center;gap:8px;padding:7px 8px;cursor:pointer;white-space:nowrap;"><input type="checkbox" value="${esc(r.id)}" ${dailyResortIds.includes(String(r.id)) ? 'checked' : ''} onchange="WTPages.setDailyResort('${esc(r.id)}',this.checked)"><span>${esc(r.name || r.resortName || `Resort ${r.id}`)}</span></label>`).join('')}
              </div>
            </div>
            ${canImportTask ? `<button class="btn" onclick="openExcelDsrImportModal()"><i class="fa-solid fa-file-excel"></i> Upload Excel CSV</button>` : ''}
            <input id="dailyReportDate" type="date" value="${wtMaldivesDateInput()}" style="max-width:150px">
            <select id="dailyReportMode" style="max-width:210px"><option value="daily">Updates on date</option><option value="cumulative">Progress as of date</option></select>
            <button class="btn" onclick="WTPages.loadDailyTaskReport()">Load report</button>
            ${canExportTask ? `<button class="btn" onclick="openReportExportModal('daily')">Export / PDF</button>` : ''}
            ${canEditTask ? `<button class="btn primary" onclick="openAddDailyReportModal()"><i class="fa-solid fa-plus"></i> Submit Daily Update</button>` : ''}`
        : ` ${canImportTask ? `<button class="btn" onclick="WTPages.openTaskImportModal()"><i class="fa-solid fa-file-import"></i> Import</button>` : ''}${canCreateTask ? `<button class="btn primary" onclick="WTPages.openTaskModal()">+ Task</button>` : ''}`))
      + (kind === 'daily' ? `<div id="dailyVisualCharts" style="margin-bottom:16px;"></div>` : '')
      + (kind === 'daily' ? `<div class="card" style="margin-bottom:16px"><h3 class="card-title">Daily progress report</h3><div id="dailyReportContent">Loading report...</div></div>` : '')
      + tableWrap(kind === 'milestones'
        ? ['ID', 'Milestone & Project', 'Tasks (mapped)', 'Schedule', 'Status', 'Progress', 'Actions']
        : kind === 'planning'
        ? ['ID', 'Task', 'Milestone', 'Sub-task', 'Nested sub-task', 'Further nested tasks', 'Assigned To', 'Start Date', 'End Date', 'Planned Start', 'Planned End', 'Status', 'Progress', 'Issues', 'Dependency', 'Actions']
        : ['ID', 'Task', 'Sub-task', 'Nested sub-task', 'Further nested tasks', 'Status', 'Progress', 'Actions'], 'tasksBody')
      + `<div class="card" id="excBox" style="display:none;margin-top:16px;"><h3 class="card-title">⚠️ Automatic Task Alerts</h3><small class="card-subtitle">Generated for overdue tasks or tasks without a progress update for 7 days. Update or complete the task to clear an alert.</small><div id="excList">Loading...</div></div>`;

    if (kind === 'daily') {
      el.querySelector('.head')?.classList.add('daily-report-head');
      WTPages.toggleDailyResortMenu = function() {
        const menu = $('#dailyResortMenu');
        if (menu) menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
      };
      WTPages.setDailyResort = function(resortId, checked) {
        let ids = [];
        try { ids = JSON.parse(localStorage.getItem('WISETRACK_DSR_RESORTS') || '[]').map(String); } catch (_) {}
        ids = checked ? [...new Set([...ids, String(resortId)])] : ids.filter(id => id !== String(resortId));
        localStorage.setItem('WISETRACK_DSR_RESORTS', JSON.stringify(ids));
        pageTasks('daily');
      };
    }
    
    const nestCols = kind === 'planning' ? 14 : 8;
    if (kind === 'planning') {
      el.querySelector('#tasksBody')?.closest('.table-wrap')?.classList.add('planning-table-wrap');
      el.querySelector('#tasksBody')?.closest('table')?.classList.add('planning-table');
    }
    if (!pid && kind !== 'daily') {
      $('#tasksBody').innerHTML = emptyRow(kind === 'milestones' ? 7 : nestCols, 'No project available. Create / open a project first.');
      $('#excList').innerHTML = '<p style="color:var(--text-muted);font-size:12.5px;">Select a project to view exceptions.</p>';
      return;
    }
    try {
      const selectedDailyProjects = kind === 'daily' ? dailyProjects.filter(p => {
        const resortId = String(p.resortId || p.ResortId || p._resortId || '').replace(/^RES-/, '');
        return dailyResortIds.includes(resortId);
      }) : [];
      const scopeIds = kind === 'daily' ? selectedDailyProjects.map(p => Number(p.id)) : [Number(pid)];
      const nameOf = (id) => {
        const p = (kind === 'daily' ? dailyProjects : projects).find(x => Number(x.id) === Number(id));
        return p ? (p.name || p.title || `#${id}`) : `#${id}`;
      };

      if (kind === 'milestones') {
        const batches = await Promise.all(scopeIds.map(id => WisetrackAPI.getMilestones(id).catch(() => [])));
        const ms = filterRowsForProject(
          batches.flatMap((rows, i) => (rows || []).map(m => ({ ...m, _projectId: scopeIds[i] }))),
          pid
        );
        const users = await WisetrackAPI.getUsers().catch(() => []);
        const milestoneTasks = (await Promise.all(scopeIds.map(id => WisetrackAPI.getTasks(id).catch(() => []))))
          .flatMap(rows => (typeof wtAsArray === 'function' ? wtAsArray(rows) : (rows || [])));
        const tasksByMilestone = new Map();
        milestoneTasks.forEach(task => {
          const key = Number(task.milestoneId ?? task.MilestoneId);
          if (!key) return;
          if (!tasksByMilestone.has(key)) tasksByMilestone.set(key, []);
          tasksByMilestone.get(key).push(task);
        });
        const unmappedTasks = milestoneTasks.filter(task => !(task.milestoneId ?? task.MilestoneId)).length;
        if (typeof wtApplyTaskDisplayCodes === 'function') wtApplyTaskDisplayCodes(milestoneTasks.slice().sort((a, b) => Number(a.id ?? a.Id) - Number(b.id ?? b.Id)));
        const mappedTasksHtml = (milestone) => {
          const rows = (tasksByMilestone.get(Number(milestone.id)) || []).slice().sort((a, b) => Number(a.id ?? a.Id) - Number(b.id ?? b.Id));
          if (!rows.length) return '<span class="task-milestone-missing"><i class="fa-solid fa-triangle-exclamation"></i> No tasks mapped</span>';
          return `<ul class="milestone-task-list">${rows.map(task => `<li>${esc(task.title || task.Title || `Task ${task.id}`)} <small>${esc(typeof wtTaskCode === 'function' ? wtTaskCode(task) : '')} · ${progressOf(task)}% · ${esc(String(task.status || task.Status || '').replace(/([a-z])([A-Z])/g, '$1 $2'))}</small></li>`).join('')}</ul>`;
        };
        const milestoneFilesById = new Map(await Promise.all(ms.map(async milestone => [
          Number(milestone.id), await WisetrackAPI.getMilestoneFiles(milestone.id).catch(() => [])
        ])));
        const milestoneOwner = (id) => {
          const user = (users || []).find(u => Number(u.id) === Number(id));
          return user ? (user.fullName || user.name || user.email) : 'Unassigned';
        };
        $('#tasksBody').innerHTML = ms.length ? ms.map(m => {
          const pct = progressOf(m);
          const dependency = ms.find(x => Number(x.id) === Number(m.dependsOnMilestoneId || m.DependsOnMilestoneId));
          return `
          <tr>
            <td>${m.id}</td>
            <td><strong>${esc(m.name || m.title)}</strong><small style="display:block;color:var(--text-muted)">${esc(nameOf(m._projectId || pid))} · Owner: ${esc(milestoneOwner(m.ownerId || m.OwnerId))}</small><small style="display:block;color:var(--text-muted)">${esc(withoutProjectCode(m.description || '', (projects.find(p => Number(p.id) === Number(m._projectId || pid)) || {}).code))}</small>${dependency ? `<small style="display:block;color:var(--text-muted)">Depends on: ${esc(dependency.name)}</small>` : ''}${(m.completionEvidence || m.CompletionEvidence) ? `<small style="display:block;color:var(--text-muted)">Evidence: ${esc(m.completionEvidence || m.CompletionEvidence)}</small>` : ''}${(milestoneFilesById.get(Number(m.id)) || []).map(file => `<button class="btn sm" style="margin-top:4px" onclick="WTPages.downloadTaskEvidence(${Number(file.id)})"><i class="fa-solid fa-paperclip"></i> ${esc(file.fileName || 'Evidence')}</button>`).join(' ')}</td>
            <td>${mappedTasksHtml(m)}</td>
            <td>${esc(m.startDate || '—')} → ${esc(m.dueDate || '—')}</td>
            <td>${esc(m.status || '—')}</td>
          <td>${pct}%</td><td class="table-actions">${taskRowActionMenu(`
            ${(!wtCan || wtCan('Tasks', 'update', Number(pid))) ? `<button class="btn sm" title="Edit milestone" aria-label="Edit milestone" onclick="WTPages.openMilestoneModal(${m.id})"><i class="fa-solid fa-pen"></i></button>` : ''}
            ${wtCan && wtCan('Tasks', 'delete', Number(pid)) ? `<button class="btn sm danger" title="Delete milestone" aria-label="Delete milestone" onclick="WTPages.deleteMilestone(${m.id}, '${esc(m.name || m.title)}')"><i class="fa-solid fa-trash"></i></button>` : ''}
          `)}</td>
          </tr>`;
        }).join('') : emptyRow(7, `No milestones for ${selectedLabel}.`);
        if (ms.length && unmappedTasks) $('#tasksBody').closest('.table-wrap')?.insertAdjacentHTML('beforebegin', `<p class="card-subtitle" style="color:#b45309;margin:0 0 8px"><i class="fa-solid fa-triangle-exclamation"></i> ${unmappedTasks} task${unmappedTasks === 1 ? ' is' : 's are'} not mapped to any milestone. Edit ${unmappedTasks === 1 ? 'it' : 'them'} on the Tasks &amp; Planning page to select a milestone.</p>`);
      } else {
        const batches = await Promise.all(scopeIds.map(id => WisetrackAPI.getTasks(id)));
        const fetchedTasks = batches.flatMap((rows, i) => (typeof wtAsArray === 'function' ? wtAsArray(rows) : (rows || [])).map(t => {
          const project = kind === 'daily' ? dailyProjects.find(p => Number(p.id) === Number(scopeIds[i])) : null;
          return { ...t, _projectId: scopeIds[i], _projectName: project?.name || project?.title || '', _discipline: project?.discipline || project?.disc || 'Other' };
        }));
        const tasks = (kind === 'daily' ? fetchedTasks : filterRowsForProject(fetchedTasks, pid))
          .sort((a, b) => Number(a.id ?? a.Id) - Number(b.id ?? b.Id));
        const [projectIssues, users, projectMilestones] = await Promise.all([
          kind === 'planning' ? WisetrackAPI.getIssues(Number(pid)).catch(() => []) : Promise.resolve([]),
          WisetrackAPI.getUsers().catch(() => []),
          kind === 'planning' ? WisetrackAPI.getMilestones(Number(pid)).catch(() => []) : Promise.resolve([])
        ]);
        const milestoneNameById = new Map((projectMilestones || []).map(m => [Number(m.id ?? m.Id), m.name || m.Name || `Milestone ${m.id ?? m.Id}`]));
        // Milestone column (planning table). Sub-task rows inherit the main task's milestone.
        const milestoneCell = (task, inherited = false) => {
          if (kind !== 'planning') return '';
          const name = milestoneNameById.get(Number(task.milestoneId ?? task.MilestoneId));
          if (inherited) return `<td class="task-milestone-cell">${name ? `<span style="color:var(--text-muted)">${esc(name)}</span>` : dash}</td>`;
          if (name) return `<td class="task-milestone-cell"><i class="fa-solid fa-flag"></i>${esc(name)}</td>`;
          return `<td class="task-milestone-cell">${milestoneNameById.size ? '<span class="task-milestone-missing"><i class="fa-solid fa-triangle-exclamation"></i> Not mapped</span>' : dash}</td>`;
        };
        const openIssueCount = (projectIssues || []).filter(issue => !/closed|resolved/i.test(String(issue.status || issue.Status || ''))).length;
        if (typeof wtApplyTaskDisplayCodes === 'function') wtApplyTaskDisplayCodes(tasks);
        const userName = (id) => {
          if (!id) return 'Unassigned';
          const u = (users || []).find(x => Number(x.id) === Number(id));
          return u ? (u.fullName || u.name || u.email) : `#${id}`;
        };
        const userRole = (id) => {
          const u = (users || []).find(x => Number(x.id) === Number(id));
          return (u?.roles && u.roles[0]) || '';
        };
        const targetByKey = new Map();
        tasks.forEach(task => {
          targetByKey.set(`task:${Number(task.id)}`, { id: Number(task.id), kind: 'task', title: task.title || task.name || `Task ${task.id}` });
          (typeof wtWalkSubs === 'function' ? wtWalkSubs(task) : []).forEach(({ node }) => {
            targetByKey.set(`sub:${Number(node.id)}`, { id: Number(node.id), kind: 'sub', title: node.title || node.name || `Sub-task ${node.id}` });
          });
        });
        const dependencyCell = (row) => {
          const taskId = row.dependsOnTaskId || row.DependsOnTaskId;
          const subId = row.dependsOnSubTaskId || row.DependsOnSubTaskId;
          const target = targetByKey.get(taskId ? `task:${Number(taskId)}` : `sub:${Number(subId)}`);
          const label = row.dependsOnLabel || row.DependsOnLabel || (wtRowBlocked(row) ? wtRowBlockReason(row) : '—');
          return `<td><span class="planning-dependency${wtRowBlocked(row) ? ' is-blocked' : ''}">${target ? `<button type="button" class="planning-dependency-link" title="Show dependency: ${esc(target.title)}" onclick="WTPages.focusDependency('${target.kind}', ${target.id})">${esc(label)}</button>` : esc(label)}</span></td>`;
        };
        let comp = 0, prog = 0, del = 0, crit = 0;

        const statusBadge = (status, pct) => {
          const s = String(status || '').toLowerCase();
          if (pct >= 100 || s.includes('complete')) return 'green';
          if (s.includes('delay')) return 'amber';
          if (s.includes('block') || s.includes('critical')) return 'red';
          return 'blue';
        };

        const formatStatus = (status) => {
          const raw = status || 'In Progress';
          return String(raw).replace(/([a-z])([A-Z])/g, '$1 $2');
        };
        
        const dash = '<span class="nest-empty">—</span>';
        const nestTitle = (s, depth) => `<strong class="planning-level-name">${esc(s.displayCode || s.DisplayCode || '')}</strong><span>${esc(s.title || s.name)}</span>`;
        const planningInfoCells = (row, isSubTask = false) => {
          if (kind !== 'planning') return '';
          const assignee = row.assignedTo || row.AssignedTo;
          const start = row.startDate || row.StartDate;
          const end = row.dueDate || row.DueDate;
          const plannedStart = row.plannedStartDate || row.PlannedStartDate;
          const plannedEnd = row.plannedEndDate || row.PlannedEndDate;
          return `<td>${esc(userName(assignee))}</td>
            <td>${start ? esc(String(start).slice(0, 10)) : '—'}</td>
            <td>${end ? esc(String(end).slice(0, 10)) : '—'}</td>
            <td>${plannedStart ? esc(String(plannedStart).slice(0, 10)) : '—'}</td>
            <td>${plannedEnd ? esc(String(plannedEnd).slice(0, 10)) : '—'}</td>
            `;
        };
        const progressCell = (row, pct, taskId, subTaskId = null) => `
          <td>
            <div class="planning-progress-line">
              <div class="progress ${statusBadge(row.status, pct)}" style="width:60px;margin:0;"><i style="width:${pct}%"></i></div>
              <b>${pct}%</b>
              ${kind === 'planning' ? `<button type="button" class="planning-progress-remark" aria-label="View progress remarks" title="View progress remarks" onclick="WTPages.openTaskHistory(${Number(taskId)}, ${subTaskId == null ? 'null' : Number(subTaskId)})"><i class="fa-solid fa-comment-dots"></i></button>` : ''}
            </div>
          </td>`;
        const nestCells = (depth, html) => {
          const sub = depth === 1 ? html : dash;
          const child = depth === 2 ? html : dash;
          const other = depth >= 3
            ? html
            : dash;
          return `<td class="nest-col depth-sub${depth === 1 ? ' is-filled' : ''}">${sub}</td>
            <td class="nest-col depth-child${depth === 2 ? ' is-filled' : ''}">${child}</td>
            <td class="nest-col depth-other${depth >= 3 ? ' is-filled' : ''}">${other}</td>`;
        };

        $('#tasksBody').innerHTML = tasks.length ? tasks.flatMap(t => {
          const pct = progressOf(t);
          const status = (t.status || 'In Progress').toLowerCase();
          if (pct >= 100 || status.includes('complete')) comp++;
          else if (status.includes('delay')) del++;
          else if (status.includes('block') || status.includes('critical')) crit++;
          else prog++;
          const walked = typeof wtWalkSubs === 'function' ? wtWalkSubs(t) : [];
          const owner = userName(t.assignedTo || t.AssignedTo);
          const ownerLabel = userRole(t.assignedTo || t.AssignedTo);
          const parentRow = `
            <tr class="task-row" id="task-row-${Number(t.id)}">
              <td><code>${esc(typeof wtTaskCode === 'function' ? wtTaskCode(t) : (t.displayCode || 'Task-' + t.id))}</code></td>
              <td class="nest-col depth-task is-filled">
                <strong>${esc(t.title || t.name)}</strong>
                ${kind !== 'planning' ? `<small style="display:block;color:var(--text-muted);">${esc(nameOf(t._projectId || pid))} · ${esc(withoutProjectCode(t.description || 'General Package Task', (kind === 'daily' ? dailyProjects : projects).find(p => Number(p.id) === Number(t._projectId || pid))?.code))}</small>
                <small style="display:block;color:var(--text-muted);">Owner: ${esc(owner)}${ownerLabel ? ' · ' + esc(ownerLabel) : ''}</small>
                <small style="display:block;color:var(--text-muted);">${esc(t.startDate || t.StartDate || 'No start date')} → ${esc(t.dueDate || t.DueDate || 'No due date')}</small>
                ${(t.remarks || t.Remarks) ? `<small style="display:block;color:var(--text-muted);">Latest remark: ${esc(t.remarks || t.Remarks)}</small>` : ''}` : ''}
                ${(t.completionEvidence || t.CompletionEvidence) ? `<small style="display:block;color:var(--text-muted);">Evidence: ${esc(t.completionEvidence || t.CompletionEvidence)}</small>` : ''}
                <span id="taskFiles-${Number(t.id)}"></span>
                ${kind === 'planning' ? '' : wtDepLineHtml(t)}
              </td>
              ${milestoneCell(t)}
              ${nestCells(0, dash)}
              ${planningInfoCells(t)}
              <td><span class="badge ${wtRowBlocked(t) ? 'amber' : statusBadge(t.status, pct)}">${wtRowBlocked(t) ? 'Waiting' : esc(formatStatus(t.status))}</span></td>
              ${progressCell(t, pct, t.id)}
              ${kind === 'planning' ? `<td>${openIssueCount}</td>${dependencyCell(t)}` : ''}
              <td class="table-actions">${kind === 'planning' && canEditTask ? `<button class="btn sm icon-action" data-tooltip="Edit task" aria-label="Edit task" title="Edit task" onclick="WTPages.openTaskModal(${t.id})"><i class="fa-solid fa-pen"></i></button>` : ''}${taskRowActionMenu(`
                ${kind === 'planning' ? `<button class="btn sm icon-action" aria-label="View task details" onclick="WTPages.openTaskDetails(${t.id})"><i class="fa-solid fa-eye"></i> View details</button>` : ''}
                ${wtUpdateBtnHtml(t.id, null, t, t._projectId || pid)}
                ${(kind === 'planning' || kind === 'daily') ? `<button class="btn sm icon-action" aria-label="View remarks and update history" onclick="WTPages.openTaskHistory(${t.id})"><i class="fa-solid fa-eye"></i> View remarks</button>` : ''}
                ${(kind === 'planning' || kind === 'daily') ? `<button class="btn sm icon-action" aria-label="Materials for this task" onclick="WTPages.openTaskMaterials(${t.id})"><i class="fa-solid fa-boxes-stacked"></i> Materials (BOQ)</button>` : ''}
                ${kind === 'planning' && canCreateTask ? `<button class="btn sm primary icon-action" aria-label="Add sub-task" onclick="WTPages.openCreateSubTaskModal(${t.id})"><i class="fa-solid fa-layer-group"></i> Add sub-task</button>` : ''}
                ${kind === 'planning' ? wtDepBtnHtml('task', t.id, t) : ''}
                ${kind === 'planning' && (t.canDelete || t.CanDelete) ? `<button class="btn sm danger icon-action" aria-label="Delete task" onclick="WTPages.deleteTask(${t.id}, '${esc(t.title || t.name)}')"><i class="fa-solid fa-trash"></i> Delete task</button>` : ''}
              `)}</td>
            </tr>`;
          const nestedRows = (kind === 'planning' || kind === 'daily') ? walked.map(({ node: s, depth, index }) => {
            const spct = progressOf(s);
            const addLabel = depth <= 1 ? 'sub-task' : 'nested sub-task';
            const code = esc(typeof wtSubTaskCode === 'function' ? wtSubTaskCode(t, s, index, depth) : (s.displayCode || 'Sub-' + s.id));
            return `
              <tr class="subtask-row nest-depth-${depth}" id="subtask-row-${Number(s.id)}">
                <td><code>${code}</code></td>
                <td class="nest-col depth-task">${dash}</td>
                ${milestoneCell(t, true)}
                ${nestCells(depth, nestTitle(s, depth) + (kind === 'planning' ? '' : wtDepLineHtml(s)))}
                ${planningInfoCells({ ...s, _projectId: t._projectId }, true)}
                <td><span class="badge ${wtRowBlocked(s) ? 'amber' : statusBadge(s.status, spct)}">${wtRowBlocked(s) ? 'Waiting' : esc(formatStatus(s.status))}</span></td>
                ${progressCell(s, spct, t.id, s.id)}
                ${kind === 'planning' ? `<td>${openIssueCount}</td>${dependencyCell(s)}` : ''}
              <td class="table-actions">${kind === 'planning' && canEditTask ? `<button class="btn sm icon-action" data-tooltip="Edit task" aria-label="Edit task" title="Edit task" onclick="WTPages.openCreateSubTaskModal(${t.id}, ${s.parentSubTaskId ?? s.ParentSubTaskId ?? 'null'}, ${s.id})"><i class="fa-solid fa-pen"></i></button>` : ''}${taskRowActionMenu(`
                  <button class="btn sm icon-action" aria-label="View task details" onclick="WTPages.openTaskDetails(${t.id}, ${s.id})"><i class="fa-solid fa-eye"></i> View details</button>
                  ${wtUpdateBtnHtml(t.id, s.id, s, t._projectId || pid)}
                  <button class="btn sm icon-action" aria-label="View remarks and update history" onclick="WTPages.openTaskHistory(${t.id}, ${s.id})"><i class="fa-solid fa-eye"></i> View remarks</button>
                  ${kind === 'planning' && canCreateTask ? `<button class="btn sm primary icon-action" aria-label="Add ${addLabel}" onclick="WTPages.openCreateSubTaskModal(${t.id}, ${s.id})"><i class="fa-solid fa-plus"></i> Add ${addLabel}</button>` : ''}
                  ${kind === 'planning' ? wtDepBtnHtml('sub', s.id, s) : ''}
                  ${(s.canDelete || s.CanDelete) ? `<button class="btn sm danger icon-action" aria-label="Delete sub-task" onclick="WTPages.deleteSubTask(${s.id}, '${esc(s.title || s.name)}')"><i class="fa-solid fa-trash"></i> Delete sub-task</button>` : ''}
                `)}</td>
              </tr>`;
          }).join('') : '';
          return [parentRow, nestedRows];
        }).join('') : emptyRow(nestCols, `No tasks for ${selectedLabel}`);

        if (kind === 'planning' && tasks.length) void loadTaskEvidenceInBackground(tasks);

        if (kind === 'daily') {
          if (typeof renderDailyReportCharts === 'function') {
            renderDailyReportCharts('dailyVisualCharts', {
              completedCount: comp,
              inProgressCount: prog,
              delayedCount: del,
              criticalCount: crit,
              tasks
            });
          }
        }
      }

      const exBatches = await Promise.all(scopeIds.map(id => WisetrackAPI.getExceptions(id).catch(() => [])));
      const ex = exBatches.flat();
      $('#excBox').style.display = ex.length ? '' : 'none';
      $('#excList').innerHTML = ex.length
        ? `<ul>${ex.map(x => `<li><strong>${esc(x.title || x.Title || 'Exception')}</strong> — ${esc(x.message || x.Message || x.type || x.Type || 'Needs attention')}</li>`).join('')}</ul>`
        : '<p style="color:var(--text-muted);font-size:12.5px;">🟢 Zero active blockers or exceptions flagged for this package.</p>';
      
      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 150);
      if (kind === 'daily') await loadDailyTaskReport();
    } catch (e) {
      $('#tasksBody').innerHTML = errRow(kind === 'milestones' ? 7 : nestCols, e);
      $('#excList').innerHTML = `<p style="color:#dc2626">${esc(e.message)}</p>`;
      showToast(e.message, 'danger');
    }
  }

  async function loadDailyTaskReport() {
    const target = $('#dailyReportContent');
    if (!target) return;
    const date = $('#dailyReportDate')?.value || '';
    const cumulative = $('#dailyReportMode')?.value === 'cumulative';
    target.innerHTML = 'Loading report...';
    try {
      let resortIds = [];
      try { resortIds = JSON.parse(localStorage.getItem('WISETRACK_DSR_RESORTS') || '[]').map(String); } catch (_) {}
      const resorts = await WisetrackAPI.getResorts().catch(() => []);
      const projectBatches = await Promise.all(resortIds.map(id => WisetrackAPI.getProjects(id).catch(() => [])));
      const selectedProjects = projectBatches.flatMap((rows, i) => (rows || []).map(project => ({ ...project, _resortId: resortIds[i] })));
      const reports = (await Promise.all(selectedProjects.map(async project => {
        try {
          const report = await WisetrackAPI.getDailyReport(project.id, date, cumulative);
          const resortId = String(project.resortId || project.ResortId || project._resortId || '').replace(/^RES-/, '');
          const resort = resorts.find(r => String(r.id) === resortId);
          return { project, resort, report, updates: report.taskUpdates || report.TaskUpdates || [] };
        } catch (error) {
          const resort = resorts.find(r => String(r.id) === String(project._resortId));
          return { project, resort, report: {}, updates: [], error };
        }
      })));
      const updates = reports.flatMap(({ project, resort, updates: rows }) => rows.map(u => ({ ...u, _projectName: project.name || project.title || `Project ${project.id}`, _projectCode: project.code || '', _resortName: resort?.name || resort?.resortName || `Resort ${project.resortId || ''}` })));
      const reportRows = reports.flatMap(({ project, resort, updates: rows, error }) => {
        const resortName = resort?.name || resort?.resortName || `Resort ${project._resortId || project.resortId || ''}`;
        const projectName = project.name || project.title || `Project ${project.id}`;
                if (error) return [`<tr><td>${esc(resortName)}</td><td>${esc(projectName)}</td><td colspan="4" style="color:#b91c1c">Report could not be loaded: ${esc(error.message || 'Request failed')}</td></tr>`];
        if (!rows.length) return [`<tr><td>${esc(resortName)}</td><td>${esc(projectName)}</td><td colspan="4" style="color:var(--text-muted)">No ${cumulative ? 'progress snapshot' : 'daily report entries'} for this date.</td></tr>`];
        return rows.map(u => `<tr><td>${esc(resortName)}</td><td>${esc(projectName)}</td><td>${esc(u.title || u.Title || '')}${(u.subTaskTitle || u.SubTaskTitle) ? `<small style="display:block;color:var(--text-muted)">${esc(u.subTaskTitle || u.SubTaskTitle)}</small>` : ''}</td><td>${esc(u.status || u.Status || '—')}</td><td>${Number(u.completionPercent ?? u.CompletionPercent ?? 0)}%</td><td>${esc(u.remarks || u.Remarks || '—')}</td></tr>`);
      });
      target.innerHTML = `<div style="margin-bottom:10px"><strong>${cumulative ? 'Progress as of' : 'Updates on'}:</strong> ${esc(date || wtTodayInputDate())} &nbsp; <strong>Selected resorts:</strong> ${resortIds.length} &nbsp; <strong>Projects included:</strong> ${selectedProjects.length} &nbsp; <strong>Daily entries:</strong> ${updates.length}</div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Resort</th><th>Project</th><th>Task / Sub-task</th><th>Status</th><th>Completion</th><th>Remarks</th></tr></thead><tbody>
          ${reportRows.length ? reportRows.join('') : '<tr><td colspan="6">No projects found for the selected resorts.</td></tr>'}
        </tbody></table></div>`;
    } catch (e) { target.innerHTML = `<p style="color:#dc2626">${esc(e.message)}</p>`; }
  }

  async function openMilestoneModal(milestoneId = null) {
    milestoneEvidenceQueuedFiles = [];
    const pid = await selectedProjectId();
    const requiredRight = milestoneId ? 'update' : 'edit';
    if (typeof wtCan === 'function' && !wtCan('Tasks', requiredRight, Number(pid))) {
      showToast(milestoneId ? 'You do not have permission to edit milestones in this project.' : 'You do not have permission to create milestones in this project.', 'danger');
      return;
    }
    let milestone = null;
    let milestones = [];
    let users = [];
    try { milestones = await WisetrackAPI.getMilestones(pid); }
    catch (err) { showToast(err.message, 'danger'); return; }
    try { users = await WisetrackAPI.getUsers(); } catch { users = []; }
    if (milestoneId) {
      milestone = milestones.find(m => Number(m.id) === Number(milestoneId));
      if (!milestone) { showToast('Milestone not found', 'danger'); return; }
    }
    const ownerOptions = `<option value="">Unassigned</option>` + (users || []).map(u => `<option value="${u.id}" ${Number(u.id) === Number(milestone?.ownerId || milestone?.OwnerId) ? 'selected' : ''}>${esc(u.fullName || u.name || u.email)}</option>`).join('');
    const dependencyOptions = `<option value="">None</option>` + milestones.filter(m => Number(m.id) !== Number(milestoneId)).map(m => `<option value="${m.id}" ${Number(m.id) === Number(milestone?.dependsOnMilestoneId || milestone?.DependsOnMilestoneId) ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    const status = milestone?.status || milestone?.Status || 'NotStarted';
    openModal(milestone ? 'Edit Milestone' : 'Create Milestone', `
      <form onsubmit="WTPages.saveMilestone(event)">
        <input type="hidden" id="mProj" value="${pid}">
        <input type="hidden" id="mId" value="${milestone?.id || ''}">
        <div class="form-grid">
          <div class="field full"><label>Name *</label><input id="mName" required value="${esc(milestone?.name || '')}"></div>
          <div class="field full"><label>Description</label><textarea id="mDesc" placeholder="Optional notes">${esc(milestone?.description || '')}</textarea></div>
          <div class="field"><label>Start Date</label><input id="mStart" type="date" value="${esc(milestone?.startDate || '')}"></div>
          <div class="field"><label>Target Date</label><input id="mDate" type="date" value="${esc(milestone?.dueDate || '')}"></div>
          <div class="field"><label>Responsible Owner</label><select id="mOwner">${ownerOptions}</select></div>
          <div class="field"><label>Depends on milestone</label><select id="mDependency">${dependencyOptions}</select></div>
          <div class="field"><label>Status</label><select id="mStatus">${['NotStarted','InProgress','Delayed','Completed'].map(s => `<option value="${s}" ${s === status ? 'selected' : ''}>${s.replace(/([a-z])([A-Z])/g, '$1 $2')}</option>`).join('')}</select></div>
          <div class="field full"><label>Completion Evidence (document, link, or reference)</label><textarea id="mEvidence" placeholder="Add a file name, URL, sign-off reference, or evidence note">${esc(milestone?.completionEvidence || milestone?.CompletionEvidence || '')}</textarea></div>
          <div class="field full"><label>Attach completion evidence</label><input id="mEvidenceFile" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png" onchange="WTPages.previewMilestoneEvidenceFiles(this)">
            <small>Select one or more files. Use the remove button beside a file to remove it before saving.</small>
            <div id="mEvidenceFilePreview" style="display:grid;gap:8px;margin-top:10px"></div>
          </div>
        </div>
        <div id="milestoneEvidenceUploadStatus" role="status" aria-live="polite" style="display:none;margin-top:12px;color:var(--text-muted)"><i class="fa-solid fa-spinner fa-spin"></i> Saving milestone and uploading evidence...</div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button id="milestoneSaveButton" class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  function previewMilestoneEvidenceFiles(input) {
    const preview = $('#mEvidenceFilePreview');
    if (!preview || !input) return;
    const pickedFiles = Array.from(input.files || []);
    const seen = new Set(milestoneEvidenceQueuedFiles.map(file => `${file.name}\u0000${file.size}\u0000${file.lastModified}`));
    pickedFiles.forEach(file => {
      const key = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
      if (!seen.has(key)) { milestoneEvidenceQueuedFiles.push(file); seen.add(key); }
    });
    syncMilestoneEvidenceInput(input);
  }

  function syncMilestoneEvidenceInput(input = $('#mEvidenceFile')) {
    if (!input) return;
    const transfer = new DataTransfer();
    milestoneEvidenceQueuedFiles.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    const preview = $('#mEvidenceFilePreview');
    if (!preview) return;
    preview.innerHTML = milestoneEvidenceQueuedFiles.map((file, index) =>
      `<div style="display:flex;align-items:center;gap:10px;padding:7px;border:1px solid var(--border-color);border-radius:6px"><i class="fa-regular fa-file" style="font-size:22px;width:36px;text-align:center"></i><span style="flex:1">${esc(file.name)} <small style="color:var(--text-muted)">(${(file.size / 1024 / 1024).toFixed(2)} MB)</small></span><button class="btn sm danger" type="button" title="Remove selected file" aria-label="Remove selected file" onclick="WTPages.removeMilestoneEvidenceFile(${index})"><i class="fa-solid fa-xmark"></i></button></div>`
    ).join('');
  }

  function removeMilestoneEvidenceFile(index) {
    milestoneEvidenceQueuedFiles = milestoneEvidenceQueuedFiles.filter((_, currentIndex) => currentIndex !== index);
    syncMilestoneEvidenceInput();
  }

  async function saveMilestone(e) {
    e.preventDefault();
    const saveButton = $('#milestoneSaveButton');
    const uploadStatus = $('#milestoneEvidenceUploadStatus');
    if (saveButton?.disabled) return;
    if (saveButton) { saveButton.disabled = true; saveButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...'; }
    if (uploadStatus) uploadStatus.style.display = 'block';
    try {
      const data = {
        projectId: Number($('#mProj').value),
        name: $('#mName').value.trim(),
        description: $('#mDesc')?.value.trim() || null,
        startDate: $('#mStart')?.value || null,
        dueDate: $('#mDate').value || null,
        ownerId: Number($('#mOwner')?.value) || null,
        dependsOnMilestoneId: Number($('#mDependency')?.value) || null,
        status: $('#mStatus')?.value || 'NotStarted',
        completionEvidence: $('#mEvidence')?.value.trim() || null
      };
      const id = Number($('#mId')?.value) || 0;
      const saved = id ? await WisetrackAPI.updateMilestone(id, data) : await WisetrackAPI.createMilestone(data);
      const savedId = Number(saved.id || saved.Id || id);
      if (!id && savedId) $('#mId').value = String(savedId);
      while (milestoneEvidenceQueuedFiles.length && savedId) {
        await WisetrackAPI.uploadFile(milestoneEvidenceQueuedFiles[0], 'Milestones', savedId);
        milestoneEvidenceQueuedFiles.shift();
        syncMilestoneEvidenceInput();
      }
      closeModal(); showToast(id ? 'Milestone updated' : 'Milestone created'); await pageTasks('milestones');
    } catch (err) { showToast(err.message, 'danger'); }
    finally {
      if (saveButton?.isConnected) { saveButton.disabled = false; saveButton.textContent = 'Save'; }
      if (uploadStatus?.isConnected) uploadStatus.style.display = 'none';
    }
  }

  async function deleteMilestone(id, name) {
    if (!confirm(`Delete milestone "${name || id}"? Linked tasks will remain and become unassigned.`)) return;
    try { await WisetrackAPI.deleteMilestone(id); showToast('Milestone deleted'); await pageTasks('milestones'); }
    catch (err) { showToast(err.message, 'danger'); }
  }

  async function openMilestoneTemplateModal() {
    const pid = await selectedProjectId();
    let templates = [];
    let anchorDate = '';
    try { templates = await WisetrackAPI.getTemplates(); } catch { templates = []; }
    try { const project = await WisetrackAPI.getProject(pid); anchorDate = String(project.endDate || project.EndDate || '').slice(0, 10); } catch { }
    openModal('Milestone templates', `
      <div class="form-grid">
        <div class="field full">
          <label>Optional reusable template</label>
          <select id="msTpl"><option value="" selected>No template — define milestones below</option>${(templates || []).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Schedule anchor date (for relative template dates)</label><input id="msTplAnchor" type="date" value="${esc(anchorDate)}"></div>
        <div class="field full">
          <label>Project-specific milestones (one per line)</label>
          <textarea id="msTplNames" rows="5" placeholder="Design approval&#10;Site readiness&#10;Custom project milestone"></textarea>
        </div>
        <div class="field full"><label>Import from Excel, MS Project XML, or PDF</label><input id="msTplFile" type="file" accept=".xlsx,.xls,.csv,.tsv,.xml,.mspdi,.pdf" onchange="WTPages.importMilestoneTemplateFile(event)"><small style="color:var(--text-muted)">MS Project: export as XML. PDF import reads selectable text; scanned PDFs need OCR before import.</small></div>
        <div class="field"><label>Optional: save these names as a reusable template</label><input id="msTplName" placeholder="Optional template name"></div>
      </div>
      <div class="modalfoot" style="padding:0;margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn" onclick="WTPages.cloneMilestoneTemplate()">Add milestones to project</button>
        <button type="button" class="btn primary" onclick="WTPages.saveMilestoneTemplate()">Save template</button>
        <button type="button" class="btn" onclick="WTPages.saveCurrentMilestonesAsTemplate()">Save this project's milestones as template</button>
      </div>`);
    window._wtMsTplProject = pid;
  }

  async function saveMilestoneTemplate() {
    const name = ($('#msTplName')?.value || '').trim();
    const names = ($('#msTplNames')?.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!name || !names.length) { showToast('Enter a template name and at least one milestone line.', 'danger'); return; }
    try {
      await WisetrackAPI.saveTemplate({ name, templateJson: JSON.stringify(names) });
      showToast('Template saved');
      closeModal();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function saveCurrentMilestonesAsTemplate() {
    const pid = Number(window._wtMsTplProject);
    const name = ($('#msTplName')?.value || '').trim();
    if (!name) { showToast('Enter a template name.', 'danger'); return; }
    try {
      const rows = await WisetrackAPI.getMilestones(pid);
      if (!rows?.length) { showToast('This project has no milestones to save.', 'danger'); return; }
      const anchor = rows.reduce((max, m) => m.dueDate && (!max || m.dueDate > max) ? m.dueDate : max, '');
      const anchorDate = anchor ? new Date(`${anchor}T00:00:00`) : null;
      const items = rows.map(m => {
        const offset = (value) => value && anchorDate
          ? Math.round((new Date(`${value}T00:00:00`) - anchorDate) / 86400000)
          : null;
        return {
          name: m.name,
          description: m.description || null,
          startOffsetDays: offset(m.startDate),
          dueOffsetDays: offset(m.dueDate)
        };
      });
      await WisetrackAPI.saveTemplate({ name, templateJson: JSON.stringify(items) });
      showToast('Project milestones saved as a reusable template');
      closeModal();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function importMilestoneTemplateFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      let names = [];
      const ext = file.name.toLowerCase().split('.').pop();
      if (['csv', 'tsv'].includes(ext)) {
        const text = await file.text();
        names = text.split(/\r?\n/).map(line => line.split(ext === 'tsv' ? '\t' : ',')[0].replace(/^\uFEFF/, '').replace(/^\s*["']|["']\s*$/g, '').trim()).filter(Boolean);
        if (/^(milestone|task|name|title)$/i.test(names[0] || '')) names.shift();
      } else if (['xml', 'mspdi'].includes(ext)) {
        const xml = new DOMParser().parseFromString(await file.text(), 'application/xml');
        if (xml.querySelector('parsererror')) throw new Error('Could not read this XML file. Export it as Microsoft Project XML and try again.');
        names = [...xml.getElementsByTagName('*')].filter(node => node.localName === 'Task').map(task => {
          const n = [...task.children].find(child => child.localName === 'Name');
          return n?.textContent?.trim();
        }).filter(Boolean);
      } else if (ext === 'xlsx' || ext === 'xls') {
        if (!window.XLSX) await loadMilestoneImportScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        names = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false }).map(row => String(row[0] || '').trim()).filter(Boolean);
        if (/^(milestone|task|name|title)$/i.test(names[0] || '')) names.shift();
      } else if (ext === 'pdf') {
        if (!window.pdfjsLib) await loadMilestoneImportScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
          const page = await pdf.getPage(pageNo);
          const content = await page.getTextContent();
          const lines = new Map();
          for (const item of content.items) {
            const y = Math.round(item.transform?.[5] || 0);
            lines.set(y, `${lines.get(y) || ''} ${item.str}`.trim());
          }
          names.push(...[...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, line]) => line));
        }
        names = names.map(s => s.trim()).filter(Boolean);
      } else throw new Error('Choose an Excel, CSV/TSV, MS Project XML, or PDF file.');
      if (!names.length) throw new Error('No milestone names found in the file.');
      $('#msTplNames').value = [...new Set(names)].join('\n');
      showToast(`${new Set(names).size} milestone names imported. Review them, then add or save as a template.`);
    } catch (err) { showToast(err.message || 'Could not import this file.', 'danger'); }
  }

  function loadMilestoneImportScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error('File import library could not load. Check your internet connection or paste milestone names instead.'));
      document.head.appendChild(script);
    });
  }

  async function cloneMilestoneTemplate() {
    const templateId = Number($('#msTpl')?.value);
    const pid = window._wtMsTplProject;
    const pasted = ($('#msTplNames')?.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    try {
      if (pasted.length) {
        const templateName = ($('#msTplName')?.value || '').trim();
        for (const name of pasted) {
          await WisetrackAPI.createMilestone({ projectId: Number(pid), name, description: null, startDate: null, dueDate: null });
        }
        if (templateName) await WisetrackAPI.saveTemplate({ name: templateName, templateJson: JSON.stringify(pasted) });
      } else {
        if (!templateId) { showToast('Enter project-specific milestones or select a template.', 'danger'); return; }
        await WisetrackAPI.cloneTemplate({ templateId, projectId: pid, anchorDate: $('#msTplAnchor')?.value || null });
      }
      closeModal(); showToast(pasted.length ? 'Project milestones added' : 'Template milestones added'); await pageTasks('milestones');
    } catch (err) { showToast(err.message, 'danger'); }
  }

  function taskImportTemplate() {
    return [
      'Task,Sub-task,Nested sub-task,Further nested task,Assigned To,Start Date,End Date,Status,Progress,Issues,Dependency',
      'Site preparation,,,,System Admin,2026-12-01,2026-12-15,Not Started,0,0,',
      ',Excavation,,,System Admin,2026-12-01,2026-12-10,Not Started,0,0,',
      ',,Set out levels,,System Admin,2026-12-02,2026-12-04,Not Started,0,0,',
      ',,,Confirm soil,System Admin,2026-12-03,2026-12-04,Not Started,0,0,',
      'MEP rough-in,,,,System Admin,2026-12-16,2027-01-15,In Progress,10,0,Site preparation'
    ].join('\n');
  }

  function parseTaskImportCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const src = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell.length || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows.filter(item => item.some(value => value));
  }

  function mapTaskImportRows(grid) {
    if (!grid.length) throw new Error('The file is empty.');
    const headers = grid[0].map(value => String(value || '').trim().toLowerCase());
    const indexOf = (...names) => headers.findIndex(header => names.includes(header));
    const columns = {
      task: indexOf('task', 'title'),
      subTask: indexOf('sub-task', 'subtask', 'sub task'),
      nestedSubTask: indexOf('nested sub-task', 'nested subtask', 'nested sub task', 'nested'),
      furtherNestedTask: indexOf('further nested task', 'further nested tasks', 'further nested', 'further'),
      assignedTo: indexOf('assigned to', 'assignee', 'owner'),
      startDate: indexOf('start date', 'start'),
      endDate: indexOf('end date', 'due date', 'end', 'target date'),
      status: indexOf('status'),
      progress: indexOf('progress', 'completion', '% complete'),
      dependency: indexOf('dependency', 'depends on'),
      milestone: indexOf('milestone'),
      description: indexOf('description'),
      remarks: indexOf('remarks', 'notes')
    };
    if (columns.task < 0) throw new Error('The file needs a Task column.');
    const cell = (row, index) => index < 0 ? '' : String(row[index] ?? '').trim();
    const rows = grid.slice(1).map(row => ({
      task: cell(row, columns.task),
      subTask: cell(row, columns.subTask),
      nestedSubTask: cell(row, columns.nestedSubTask),
      furtherNestedTask: cell(row, columns.furtherNestedTask),
      assignedTo: cell(row, columns.assignedTo),
      startDate: cell(row, columns.startDate),
      endDate: cell(row, columns.endDate),
      status: cell(row, columns.status),
      progress: cell(row, columns.progress),
      dependency: cell(row, columns.dependency),
      milestone: cell(row, columns.milestone),
      description: cell(row, columns.description),
      remarks: cell(row, columns.remarks)
    })).filter(row => row.task || row.subTask || row.nestedSubTask || row.furtherNestedTask);
    if (!rows.length) throw new Error('The file has headers but no task rows.');
    return rows;
  }

  async function readTaskImportGrid(file) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
      if (!window.XLSX) {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
          script.onload = resolve;
          script.onerror = () => reject(new Error('Excel reader could not be loaded.'));
          document.head.appendChild(script);
        });
      }
      const book = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const sheet = book.Sheets[book.SheetNames[0]];
      return window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, dateNF: 'yyyy-mm-dd', defval: '' });
    }
    return parseTaskImportCsv(await file.text());
  }

  async function openTaskImportModal() {
    const pid = await selectedProjectId();
    if (!pid) { showToast('Select a project first.', 'danger'); return; }
    if (typeof wtCan === 'function' && !wtCan('Tasks', 'edit', Number(pid))) {
      showToast('You do not have permission to create tasks in this project.', 'danger');
      return;
    }
    openModal('Import tasks', `
      <form onsubmit="WTPages.saveTaskImport(event)">
        <input type="hidden" id="taskImportProject" value="${pid}">
        <p style="margin:0 0 10px;color:var(--text-muted);font-size:13px">Import tasks for the selected project. A filled Task cell starts a new task. Leave Task blank and fill Sub-task, Nested sub-task, or Further nested task to add it under the row above.</p>
        <div class="field"><label>CSV or Excel file *</label><input id="taskImportFile" type="file" accept=".csv,.xlsx,.xls" required></div>
        <ul style="margin:8px 0 0;padding-left:18px;color:var(--text-muted);font-size:12.5px;line-height:1.55">
          <li>Required: Task on the first row of each task. Sub-tasks belong to the task above them.</li>
          <li>Assigned To is the user's full name or email. Leave it blank to assign the row to you.</li>
          <li>Dates use YYYY-MM-DD. End Date is the due date and cannot be before Start Date.</li>
          <li>Columns: Task, Sub-task, Nested sub-task, Further nested task, Assigned To, Start Date, End Date, Status, Progress, Issues, Dependency.</li>
          <li>Status: Not Started, In Progress, Delayed, or Completed. Blank means Not Started.</li>
          <li>Progress is 0 to 100. Dependency is another task title, not the parent of this row. A sub-task already waits when its parent is blocked.</li>
        </ul>
        <div style="margin-top:10px"><button class="btn sm" type="button" onclick="WTPages.downloadTaskImportTemplate()">Download CSV template</button></div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Import tasks</button></div>
      </form>`);
  }

  function downloadTaskImportTemplate() {
    wtDownloadText('task-import-template.csv', taskImportTemplate(), 'text/csv;charset=utf-8');
  }

  async function saveTaskImport(e) {
    e.preventDefault();
    const file = $('#taskImportFile')?.files?.[0];
    if (!file) { showToast('Select a CSV or Excel file.', 'danger'); return; }
    try {
      const rows = mapTaskImportRows(await readTaskImportGrid(file));
      const result = await WisetrackAPI.importTasks({ projectId: Number($('#taskImportProject').value), rows });
      closeModal();
      showToast(`Imported ${result.tasks || result.Tasks || 0} task(s) and ${result.subTasks || result.SubTasks || 0} sub-task(s).`);
      await pageTasks('planning');
    } catch (err) { showToast(err.message || 'Task import failed.', 'danger'); }
  }

  async function openTaskModal(taskId = null) {
    const pid = await selectedProjectId();
    const requiredRight = taskId ? 'update' : 'edit';
    if (typeof wtCan === 'function' && !wtCan('Tasks', requiredRight, Number(pid))) {
      showToast(taskId ? 'You do not have permission to edit tasks in this project.' : 'You do not have permission to create tasks in this project.', 'danger');
      return;
    }
    const currentUserId = localStorage.getItem('WISETRACK_USER_ID') || '';
    let editingTask = null;
    let loadedTasks = [];
    try {
      if (taskId) {
        const rows = await WisetrackAPI.getTasks(pid);
        loadedTasks = Array.isArray(rows) ? rows : [];
      }
      editingTask = loadedTasks.find(t => Number(t.id) === Number(taskId)) || null;
      if (taskId && !editingTask) { showToast('Task not found.', 'danger'); return; }
    } catch (err) { showToast(err.message, 'danger'); return; }
    let ownerOpts = '<option value="">Unassigned</option>';
    let dependOpts = '<option value="">None — can start anytime</option>';
    let milestoneOpts = '<option value="">No milestone</option>';
    let milestoneCount = 0;
    try {
      const loaded = typeof wtLoadLiveTasksAndOwners === 'function'
        ? await wtLoadLiveTasksAndOwners()
        : { owners: [], tasks: [] };
      loadedTasks = loaded.tasks || loadedTasks;
      const owners = loaded.owners || [];
      ownerOpts = (owners.length ? owners : []).map(u => {
        const selectedOwner = editingTask?.assignedTo ?? editingTask?.AssignedTo ?? currentUserId;
        const selected = String(u.id) === String(selectedOwner) ? 'selected' : '';
        return `<option value="${u.id}" ${selected}>${esc(u.fullName)} (${esc(u.role || 'Team')})</option>`;
      }).join('') || `<option value="${esc(currentUserId)}" selected>Me</option>`;
      dependOpts += wtBuildDependOptions(loadedTasks, 'task', taskId);
      const milestones = await WisetrackAPI.getMilestones(pid);
      milestoneCount = (milestones || []).length;
      if (milestoneCount) milestoneOpts = '<option value="">Select milestone</option>';
      milestoneOpts += (milestones || []).map(m => `<option value="${m.id}" ${Number(m.id) === Number(editingTask?.milestoneId || editingTask?.MilestoneId) ? 'selected' : ''}>${esc(m.name)}${m.dueDate ? ` · Due ${esc(m.dueDate)}` : ''}</option>`).join('');
    } catch (_) { /* keep fallback */ }
    const adminDep = (typeof wtIsAdmin === 'function' && wtIsAdmin())
      ? `<div class="field full"><label>Depends on (optional)</label><select id="tDepend">${dependOpts}</select>
         <small style="color:var(--text-muted)">Until that item is finished, this task cannot be started.</small></div>`
      : '';
    const taskStatus = String(editingTask?.status || editingTask?.Status || 'NotStarted').replace(/\s+/g, '');
    openModal(editingTask ? 'Edit Task' : 'Create Task', `
      <form onsubmit="WTPages.saveTask(event)">
        <input type="hidden" id="tProj" value="${pid}">
        <input type="hidden" id="tId" value="${editingTask?.id || ''}">
        <div class="form-grid">
          <div class="field full"><label>Title *</label><input id="tTitle" required value="${esc(editingTask?.title || editingTask?.Title || '')}"></div>
          <div class="field full"><label>Assign to user *</label><select id="tOwner">${ownerOpts}</select></div>
          ${adminDep}
          <div class="field"><label>Milestone ${milestoneCount ? '*' : ''}</label><select id="tMilestone" ${milestoneCount ? 'required' : ''}>${milestoneOpts}</select>
            ${milestoneCount ? '' : '<small style="color:var(--text-muted)">This project has no milestones yet. Create them on the Milestones page so tasks can be mapped.</small>'}</div>
          <div class="field"><label>Start Date</label><input id="tStartDate" type="date" value="${esc(editingTask?.startDate || editingTask?.StartDate || '')}"></div>
          <div class="field"><label>Due Date</label><input id="tDueDate" type="date" value="${esc(editingTask?.dueDate || editingTask?.DueDate || '')}"></div>
          <div class="field"><label>Planned Start Date</label><input id="tPlannedStartDate" type="date" value="${esc(String(editingTask?.plannedStartDate || editingTask?.PlannedStartDate || '').slice(0, 10))}"></div>
          <div class="field"><label>Planned End Date</label><input id="tPlannedEndDate" type="date" value="${esc(String(editingTask?.plannedEndDate || editingTask?.PlannedEndDate || '').slice(0, 10))}"></div>
          <div class="field"><label>Status</label><select id="tStatus">${['NotStarted','InProgress','Delayed','Completed'].map(s => `<option value="${s}" ${s === taskStatus ? 'selected' : ''}>${s.replace(/([a-z])([A-Z])/g, '$1 $2')}</option>`).join('')}</select></div>
          <div class="field full"><label>Description</label><textarea id="tDesc">${esc(editingTask?.description || editingTask?.Description || '')}</textarea></div>
          <div class="field full"><label>Completion Evidence (document, link, or reference)</label><textarea id="tEvidence" placeholder="Add a file name, URL, sign-off reference, or evidence note">${esc(editingTask?.completionEvidence || editingTask?.CompletionEvidence || '')}</textarea></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
    if (editingTask && typeof wtIsAdmin === 'function' && wtIsAdmin()) {
      const dependency = editingTask.dependsOnSubTaskId || editingTask.DependsOnSubTaskId
        ? `sub:${editingTask.dependsOnSubTaskId || editingTask.DependsOnSubTaskId}`
        : (editingTask.dependsOnTaskId || editingTask.DependsOnTaskId ? `task:${editingTask.dependsOnTaskId || editingTask.DependsOnTaskId}` : '');
      const selector = $('#tDepend');
      if (selector) selector.value = dependency;
    }
  }

  function wtBuildDependOptions(tasks, excludeKind, excludeId) {
    let html = '';
    (tasks || []).forEach(t => {
      if (!(excludeKind === 'task' && Number(t.id) === Number(excludeId))) {
        html += `<option value="task:${t.id}">${esc(typeof wtTaskCode === 'function' ? wtTaskCode(t) : t.displayCode || t.title)} · ${esc(t.title || t.name)}</option>`;
      }
      const walked = typeof wtWalkSubs === 'function' ? wtWalkSubs(t) : [];
      walked.forEach(({ node: s, depth }) => {
        if (excludeKind === 'sub' && Number(s.id) === Number(excludeId)) return;
        const pad = depth <= 1 ? '↳ ' : depth === 2 ? '↳↳ ' : '↳↳↳ ';
        html += `<option value="sub:${s.id}">${pad}${esc(s.displayCode || s.title)} · ${esc(s.title || s.name)}</option>`;
      });
    });
    return html;
  }

  function parseDependValue(raw) {
    const v = String(raw || '').trim();
    if (!v) return { dependsOnTaskId: null, dependsOnSubTaskId: null };
    if (v.startsWith('sub:')) return { dependsOnTaskId: null, dependsOnSubTaskId: Number(v.slice(4)) || null };
    if (v.startsWith('task:')) return { dependsOnTaskId: Number(v.slice(5)) || null, dependsOnSubTaskId: null };
    return { dependsOnTaskId: null, dependsOnSubTaskId: null };
  }

  async function saveTask(e) {
    e.preventDefault();
    try {
      const dep = parseDependValue($('#tDepend')?.value);
      const data = {
        projectId: Number($('#tProj').value),
        milestoneId: Number($('#tMilestone')?.value) || null,
        title: $('#tTitle').value.trim(),
        description: $('#tDesc').value.trim(),
        status: $('#tStatus')?.value || 'NotStarted',
        completionEvidence: $('#tEvidence')?.value.trim() || null,
        startDate: $('#tStartDate').value || null,
        dueDate: $('#tDueDate').value || null,
        plannedStartDate: $('#tPlannedStartDate')?.value || null,
        plannedEndDate: $('#tPlannedEndDate')?.value || null,
        assignedTo: Number($('#tOwner')?.value) || Number(localStorage.getItem('WISETRACK_USER_ID')) || null,
        dependsOnTaskId: dep.dependsOnTaskId,
        dependsOnSubTaskId: dep.dependsOnSubTaskId
      };
      const id = Number($('#tId')?.value) || 0;
      if (id) await WisetrackAPI.updateTask(id, data);
      else await WisetrackAPI.createTask(data);
      closeModal(); showToast(id ? 'Task updated' : 'Task created'); await pageTasks('planning');
    } catch (err) { showToast(err.message, 'danger'); }
  }

  function focusDependency(kind, id) {
    const row = document.getElementById(`${kind === 'sub' ? 'subtask' : 'task'}-row-${Number(id)}`);
    if (!row) { showToast('Dependency task is not visible in this plan.', 'danger'); return; }
    row.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    row.classList.add('dependency-target-highlight');
    window.setTimeout(() => row.classList.remove('dependency-target-highlight'), 2200);
  }

  async function openDependencyModal(kind, id) {
    if (typeof wtIsAdmin === 'function' && !wtIsAdmin()) {
      showToast('Only Admin can depend / undepend tasks.', 'danger');
      return;
    }
    const loaded = typeof wtLoadLiveTasksAndOwners === 'function'
      ? await wtLoadLiveTasksAndOwners()
      : { tasks: [] };
    const tasks = loaded.tasks || [];
    let current = '';
    let title = '';
    if (kind === 'task') {
      const t = tasks.find(x => Number(x.id) === Number(id));
      title = t ? (t.title || t.name || `Task ${id}`) : `Task ${id}`;
      if (t?.dependsOnSubTaskId || t?.DependsOnSubTaskId) current = `sub:${t.dependsOnSubTaskId || t.DependsOnSubTaskId}`;
      else if (t?.dependsOnTaskId || t?.DependsOnTaskId) current = `task:${t.dependsOnTaskId || t.DependsOnTaskId}`;
    } else {
      for (const t of tasks) {
        const s = typeof wtFindSub === 'function' ? wtFindSub(t, id) : null;
        if (!s) continue;
        title = s.title || s.name || `Sub ${id}`;
        if (s.dependsOnSubTaskId || s.DependsOnSubTaskId) current = `sub:${s.dependsOnSubTaskId || s.DependsOnSubTaskId}`;
        else if (s.dependsOnTaskId || s.DependsOnTaskId) current = `task:${s.dependsOnTaskId || s.DependsOnTaskId}`;
        break;
      }
    }
    const opts = `<option value="">None — undepend (can start anytime)</option>` + wtBuildDependOptions(tasks, kind, id);
    openModal('Task dependency (Admin)', `
      <form onsubmit="WTPages.saveDependency(event, '${esc(kind)}', ${Number(id)})">
        <p style="margin:0 0 12px;color:var(--text-muted);font-size:13px;">
          <strong>${esc(title)}</strong> will not be allowed to start until the selected task / sub-task is finished.
        </p>
        <div class="field full">
          <label>Wait for</label>
          <select id="depTarget">${opts}</select>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px">
          <button type="button" class="btn" onclick="closeModal()">Cancel</button>
          <button class="btn primary" type="submit">Save dependency</button>
        </div>
      </form>`);
    const sel = document.getElementById('depTarget');
    if (sel && current) sel.value = current;
  }

  async function saveDependency(e, kind, id) {
    e.preventDefault();
    try {
      const payload = parseDependValue($('#depTarget')?.value);
      if (kind === 'sub') await WisetrackAPI.setSubTaskDependency(id, payload);
      else await WisetrackAPI.setTaskDependency(id, payload);
      closeModal();
      showToast(payload.dependsOnTaskId || payload.dependsOnSubTaskId ? 'Dependency saved' : 'Dependency removed — can start anytime');
      await pageTasks('planning');
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteTask(id, title) {
    if (!confirm(`Delete task "${title || id}" and all its sub-tasks?`)) return;
    try {
      await WisetrackAPI.deleteTask(id);
      showToast('Task deleted');
      await pageTasks('planning');
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteSubTask(id, title) {
    if (!confirm(`Delete sub-task "${title || id}" and any nested sub-tasks?`)) return;
    try {
      await WisetrackAPI.deleteSubTask(id);
      showToast('Sub-task deleted');
      await pageTasks('planning');
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openTaskUpdateModal(taskId, subTaskId) {
    closeModal();
    taskUpdateQueuedFiles = [];
    taskUpdateUploadedPaths = [];
    const isSub = subTaskId != null && subTaskId !== '' && Number(subTaskId) > 0;
    let tasks = [];
    try {
      const loaded = typeof wtLoadLiveTasksAndOwners === 'function'
        ? await wtLoadLiveTasksAndOwners()
        : { tasks: [] };
      tasks = loaded.tasks || [];
    } catch (_) { tasks = []; }

    const findTask = (id) => tasks.find(t => Number(t.id) === Number(id));
    const findSub = (task, id) => {
      if (typeof wtFindSub === 'function') return wtFindSub(task, id);
      const walked = typeof wtWalkSubs === 'function' ? wtWalkSubs(task || {}) : [];
      return walked.map(x => x.node).find(s => Number(s.id) === Number(id)) || null;
    };

    let selectedTask = taskId ? findTask(taskId) : null;
    let selectedSub = isSub && selectedTask ? findSub(selectedTask, subTaskId) : null;

    if (!taskId && tasks.length === 1) {
      selectedTask = tasks[0];
      taskId = selectedTask.id;
    }

    const selectedTaskLabel = selectedTask
      ? `${typeof wtTaskCode === 'function' ? wtTaskCode(selectedTask) : (selectedTask.displayCode || `Task-${selectedTask.id}`)} · ${selectedTask.title || selectedTask.name || ''}`
      : 'Task not selected';
    const selectedSubInfo = selectedSub && typeof wtWalkSubs === 'function'
      ? wtWalkSubs(selectedTask || {}).find(entry => Number(entry.node.id) === Number(selectedSub.id))
      : null;
    const selectedSubLabel = selectedSub
      ? `${typeof wtSubTaskCode === 'function' ? wtSubTaskCode(selectedTask, selectedSub, selectedSubInfo?.index, selectedSubInfo?.depth) : (selectedSub.displayCode || selectedSub.title || selectedSub.name)}`
      : (selectedTask ? 'Main task only' : '—');

    const pct = Number(isSub
      ? (selectedSub?.completionPercent ?? selectedSub?.CompletionPercent ?? 0)
      : (selectedTask?.completionPercent ?? selectedTask?.CompletionPercent ?? 0));
    const status = isSub
      ? (selectedSub?.status || selectedSub?.Status || 'InProgress')
      : (selectedTask?.status || selectedTask?.Status || 'InProgress');
    const title = isSub
      ? (selectedSub?.title || selectedSub?.name || 'Sub-task')
      : (selectedTask?.title || selectedTask?.name || (taskId ? (typeof wtTaskCode === 'function' ? wtTaskCode(selectedTask || { id: taskId }) : `Task-${taskId}`) : 'Select a task'));

    const statusOpts = ['NotStarted', 'InProgress', 'Delayed', 'Completed'].map(s => {
      const match = String(status).replace(/\s+/g, '') === s;
      const label = s.replace(/([a-z])([A-Z])/g, '$1 $2');
      return `<option value="${s}" ${match ? 'selected' : ''}>${label}</option>`;
    }).join('');

    const canPct = isSub
      ? (selectedSub?.canEditPercent ?? selectedSub?.CanEditPercent ?? selectedTask?.canEditPercent ?? true)
      : (selectedTask?.canEditPercent ?? selectedTask?.CanEditPercent ?? true);
    const today = wtMaldivesDateInput();

    openModal('Update Progress', `
      <form onsubmit="WTPages.saveTaskUpdate(event)">
        <div class="form-grid">
          <div class="field">
            <label>Update date (today only)</label>
            <input type="date" value="${today}" readonly aria-readonly="true" title="Daily updates can only be submitted for today">
          </div>
          <div class="field">
            <label>Main Task *</label>
            <input type="hidden" id="tuId" value="${selectedTask?.id || ''}">
            <input value="${esc(selectedTaskLabel)}" readonly aria-readonly="true">
          </div>
          <div class="field">
            <label>Sub-Task</label>
            <input type="hidden" id="tuSubId" value="${selectedSub?.id || ''}">
            <input value="${esc(selectedSubLabel)}" readonly aria-readonly="true">
          </div>
          <div class="field full">
            <label>Updating</label>
            <input id="tuLabel" value="${esc(title)}" readonly aria-readonly="true">
          </div>
          <div class="field">
            <label>% Complete ${canPct ? '*' : '(owner only)'}</label>
            <input id="tuPct" type="number" min="0" max="100" value="${Number.isFinite(pct) ? pct : 0}" ${canPct ? 'required' : 'disabled'}>
          </div>
          <div class="field">
            <label>Status</label>
            <select id="tuStatus">${statusOpts}</select>
          </div>
          <div class="field full">
            <label>Optional text (not mandatory)</label>
            <input id="tuNotes" placeholder="Extra note if needed">
          </div>
          <div class="field full">
            <label>Remark / delay reason / site issue</label>
            <input id="tuRem" placeholder="Delay cause, site issue, or other remark">
          </div>
          <div class="field full">
            <label>Completion evidence reference</label>
            <textarea id="tuEvidence" placeholder="Sign-off, document, or evidence link"></textarea>
          </div>
          <div class="field full">
            <label>Attachment</label>
            <input id="tuFile" type="file" multiple onchange="WTPages.previewTaskUpdateFiles(this)">
            <small>Select one or more files. Use the remove button beside a file to remove it before saving.</small>
            <div id="tuFilePreview" style="display:grid;gap:8px;margin-top:10px"></div>
          </div>
        </div>
        <div id="taskUpdateUploadStatus" role="status" aria-live="polite" style="display:none;margin-top:12px;color:var(--text-muted)"><i class="fa-solid fa-spinner fa-spin"></i> Uploading attachments and saving update...</div>
        <div class="modalfoot" style="padding:0;margin-top:12px">
          <button type="button" class="btn" onclick="closeModal()">Cancel</button>
          <button id="taskUpdateSaveButton" class="btn primary" type="submit">Save</button>
        </div>
      </form>`);
  }

  function previewTaskUpdateFiles(input) {
    if (!input) return;
    const pickedFiles = Array.from(input.files || []);
    const seen = new Set(taskUpdateQueuedFiles.map(file => `${file.name}\u0000${file.size}\u0000${file.lastModified}`));
    pickedFiles.forEach(file => {
      const key = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
      if (!seen.has(key)) { taskUpdateQueuedFiles.push(file); seen.add(key); }
    });
    syncTaskUpdateFiles(input);
  }

  function syncTaskUpdateFiles(input = $('#tuFile')) {
    if (!input) return;
    const transfer = new DataTransfer();
    taskUpdateQueuedFiles.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    const preview = $('#tuFilePreview');
    if (!preview) return;
    preview.innerHTML = taskUpdateQueuedFiles.map((file, index) =>
      `<div style="display:flex;align-items:center;gap:10px;padding:7px;border:1px solid var(--border-color);border-radius:6px"><i class="fa-regular fa-file" style="font-size:22px;width:36px;text-align:center"></i><span style="flex:1">${esc(file.name)} <small style="color:var(--text-muted)">(${(file.size / 1024 / 1024).toFixed(2)} MB)</small></span><button class="btn sm danger" type="button" title="Remove selected file" aria-label="Remove selected file" onclick="WTPages.removeTaskUpdateFile(${index})"><i class="fa-solid fa-xmark"></i></button></div>`
    ).join('');
  }

  function removeTaskUpdateFile(index) {
    taskUpdateQueuedFiles = taskUpdateQueuedFiles.filter((_, currentIndex) => currentIndex !== index);
    syncTaskUpdateFiles();
  }

  function onUpdateTaskChange(taskId) {
    const sel = document.getElementById('tuSubId');
    const label = document.getElementById('tuLabel');
    if (!sel || typeof wtLoadLiveTasksAndOwners !== 'function') return;
    wtLoadLiveTasksAndOwners().then(({ tasks }) => {
      const t = (tasks || []).find(x => Number(x.id) === Number(taskId));
      const subs = typeof wtSubTasksOf === 'function' ? wtSubTasksOf(t || {}) : (t?.subTasks || []);
      sel.innerHTML = !subs.length
        ? '<option value="">No sub-task (update main task)</option>'
        : `<option value="">Main task only</option>` + subs.map(s => `<option value="${s.id}">${esc(typeof wtSubTaskCode === 'function' ? wtSubTaskCode(t, s) : (s.displayCode || s.title))} · ${esc(s.title || s.name)}</option>`).join('');
      if (label) label.value = t ? `${typeof wtTaskCode === 'function' ? wtTaskCode(t) : (t.displayCode || '')} · ${t.title || t.name || ''}` : '';
    }).catch(() => {});
  }

  async function saveTaskUpdate(e) {
    e.preventDefault();
    const saveButton = $('#taskUpdateSaveButton');
    const uploadStatus = $('#taskUpdateUploadStatus');
    if (saveButton?.disabled) return;
    if (saveButton) { saveButton.disabled = true; saveButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...'; }
    if (uploadStatus) uploadStatus.style.display = 'block';
    const taskId = Number($('#tuId').value);
    const subTaskId = Number($('#tuSubId')?.value) || null;
    if (!taskId) {
      showToast('Select a task to update.', 'danger');
      if (saveButton) { saveButton.disabled = false; saveButton.textContent = 'Save'; }
      if (uploadStatus) uploadStatus.style.display = 'none';
      return;
    }
    try {
      const payload = {
        taskId,
        subTaskId,
        status: $('#tuStatus')?.value || null,
        remarks: [
          ($('#tuNotes')?.value || '').trim() && `Text update: ${$('#tuNotes').value.trim()}`,
          ($('#tuRem')?.value || '').trim() && `Remark / delay reason / site issue: ${$('#tuRem').value.trim()}`
        ].filter(Boolean).join(' | ') || null
      };
      payload.completionEvidence = $('#tuEvidence')?.value.trim() || null;
      const pctEl = $('#tuPct');
      if (pctEl && !pctEl.disabled) payload.completionPercent = Number(pctEl.value);
      while (taskUpdateQueuedFiles.length) {
        const file = taskUpdateQueuedFiles[0];
        const uploaded = await WisetrackAPI.uploadFile(file, 'Tasks', taskId);
        const path = uploaded.filePath || uploaded.FilePath;
        if (path) taskUpdateUploadedPaths.push(path);
        taskUpdateQueuedFiles.shift();
        syncTaskUpdateFiles();
      }
      payload.attachmentPaths = taskUpdateUploadedPaths;
      await WisetrackAPI.addTaskUpdate(payload);
      taskUpdateQueuedFiles = [];
      taskUpdateUploadedPaths = [];
      closeModal(); showToast(subTaskId ? 'Sub-task updated' : 'Task updated'); await pageTasks('planning');
    } catch (err) { showToast(err.message, 'danger'); }
    finally {
      if (saveButton?.isConnected) { saveButton.disabled = false; saveButton.textContent = 'Save'; }
      if (uploadStatus?.isConnected) uploadStatus.style.display = 'none';
    }
  }

  async function openTaskHistory(taskId, subTaskId = null) {
    openModal('Task Update History', 'Loading update history…');
    const historyModal = document.getElementById('modal');
    const modalGeneration = window.__modalGeneration;
    const historyModalIsCurrent = () => historyModal
      && historyModal.isConnected
      && historyModal.classList.contains('show')
      && document.getElementById('modal') === historyModal
      && window.__modalGeneration === modalGeneration;
    const renderHistoryModal = html => {
      if (!historyModalIsCurrent()) return;
      historyModal.querySelector('#modalTitle').textContent = 'Task Update History';
      historyModal.querySelector('#modalBody').innerHTML = html;
      historyModal.querySelector('#modalFoot').style.display = 'none';
    };
    try {
      const [updates, files, users] = await Promise.all([
        WisetrackAPI.getTaskHistory(taskId, subTaskId),
        WisetrackAPI.getTaskFiles(taskId).catch(() => []),
        WisetrackAPI.getUsers().catch(() => [])
      ]);
      const userName = (id) => {
        const user = (users || []).find(u => Number(u.id) === Number(id));
        return user ? (user.fullName || user.name || user.email) : (id ? `User #${id}` : 'System');
      };
      const history = updates || [];
      const historyValue = (row, camel, pascal) => row?.[camel] ?? row?.[pascal];
      renderHistoryModal(`
        <p style="margin:0 0 12px;color:var(--text-muted)">${history.length} saved update${history.length === 1 ? '' : 's'}</p>
        ${(files || []).length ? `<div style="margin-bottom:14px"><strong>Uploaded evidence</strong><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${files.map(file => `<button class="btn sm" onclick="WTPages.downloadTaskEvidence(${Number(file.id)})"><i class="fa-solid fa-paperclip"></i> ${esc(file.fileName || 'Evidence')}</button>`).join('')}</div></div>` : ''}
        <div class="table-wrap"><table class="table"><thead><tr><th>Date &amp; time</th><th>Task / Sub-task</th><th>Status</th><th>Progress</th><th>Remark</th><th>Created by</th><th>Creator email</th></tr></thead><tbody>
          ${history.length ? history.map(row => {
            const updatedById = historyValue(row, 'updatedById', 'UpdatedById');
            const email = historyValue(row, 'updatedByEmail', 'UpdatedByEmail') || (users || []).find(user => Number(user.id) === Number(updatedById))?.email || '—';
            const createdAt = historyValue(row, 'createdAt', 'CreatedAt');
            const updateDate = historyValue(row, 'updateDate', 'UpdateDate');
            const dateLabel = createdAt ? wtFormatDateTime(createdAt) : (updateDate || '—');
            const percent = historyValue(row, 'completionPercent', 'CompletionPercent');
            return `<tr><td>${esc(dateLabel)}</td><td>${esc(historyValue(row, 'itemTitle', 'ItemTitle') || '—')}</td><td>${esc(historyValue(row, 'status', 'Status') || '—')}</td><td>${percent == null ? '—' : `${Number(percent)}%`}</td><td style="white-space:pre-wrap">${esc(historyValue(row, 'remarks', 'Remarks') || '—')}</td><td>${esc(userName(updatedById))}</td><td>${esc(email)}</td></tr>`;
          }).join('') : '<tr><td colspan="7">No previous updates recorded for this item.</td></tr>'}
        </tbody></table></div>`);
    } catch (err) {
      renderHistoryModal(`<p style="color:#dc2626">${esc(err.message || 'Could not load update history.')}</p>`);
    }
  }

  // ---------- Task materials (BOQ lines planned / consumed per task) ----------
  async function openTaskMaterials(taskId) {
    try {
      const data = await WisetrackAPI.getTaskMaterials(taskId);
      const projectId = Number(data.projectId ?? data.ProjectId);
      const options = await WisetrackAPI.getTaskMaterialOptions(projectId).catch(() => []);
      const tasks = await WisetrackAPI.getTasks(projectId).catch(() => []);
      const task = (typeof wtAsArray === 'function' ? wtAsArray(tasks) : (tasks || [])).find(t => Number(t.id ?? t.Id) === Number(taskId));
      const rows = (data.materials || data.Materials || []).map(m => ({
        id: Number(m.id ?? m.Id), boqItemId: m.boqItemId ?? m.BoqItemId, boqId: m.boqId ?? m.BoqId, lineNo: m.boqLineNo ?? m.BoqLineNo,
        itemName: m.itemName || m.ItemName, unit: m.unit || m.Unit || '', unitPrice: Number(m.unitPrice ?? m.UnitPrice ?? 0),
        planned: Number(m.plannedQuantity ?? m.PlannedQuantity ?? 0), savedPlanned: Number(m.plannedQuantity ?? m.PlannedQuantity ?? 0),
        consumed: Number(m.consumedQuantity ?? m.ConsumedQuantity ?? 0), remarks: m.remarks || m.Remarks || ''
      }));
      window.__taskMaterials = {
        taskId: Number(taskId), projectId, rows, currency: String(data.currency || data.Currency || 'USD').toUpperCase(),
        canPlan: !!(data.canPlan ?? data.CanPlan),
        canRecord: !!(data.canRecordConsumption ?? data.CanRecordConsumption),
        options: (options || []).map(o => ({
          boqId: o.boqId ?? o.BoqId, boqItemId: o.boqItemId ?? o.BoqItemId, lineNo: o.lineNo ?? o.LineNo,
          displayLineNo: o.displayLineNo || o.DisplayLineNo || String(o.lineNo ?? o.LineNo ?? ''), itemName: o.itemName || o.ItemName,
          unit: o.unit || o.Unit || '', unitPrice: Number(o.unitPrice ?? o.UnitPrice ?? 0), boqQuantity: Number(o.boqQuantity ?? o.BoqQuantity ?? 0),
          plannedInTasks: Number(o.plannedInTasks ?? o.PlannedInTasks ?? 0), boqTitle: o.boqTitle || o.BoqTitle || 'BOQ'
        }))
      };
      const state = window.__taskMaterials;
      openModal(`Materials · ${esc(task?.title || task?.Title || `Task ${taskId}`)}`, `
        <p class="card-subtitle">Map the BOQ materials this task will use. Planned quantities across all tasks are compared with the BOQ quantity (incl. additional consumption) of the latest BOQ version.${state.canPlan ? '' : state.canRecord ? ' You can record consumed quantities; a planner maps materials.' : ' Read-only.'}</p>
        ${state.canPlan ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px">
          <div class="field" style="flex:1;min-width:260px;margin:0"><label>BOQ item</label><select id="taskMaterialOption"></select></div>
          <div class="field" style="width:150px;margin:0"><label>Planned quantity</label><input id="taskMaterialQty" type="number" min="0.0001" step="0.0001" value="1"></div>
          <button class="btn" type="button" onclick="WTPages.addTaskMaterial()"><i class="fa-solid fa-plus"></i> Add</button>
        </div>` : ''}
        <div class="table-wrap"><table class="table task-material-table"><thead><tr><th>BOQ #</th><th>Item</th><th>Unit</th><th>BOQ Qty</th><th>Planned in other tasks</th><th>Planned (this task)</th><th>Consumed</th><th>Balance</th><th>Consumed value</th><th>Remarks</th><th></th></tr></thead>
          <tbody id="taskMaterialRows"></tbody></table></div>
        ${state.canPlan || state.canRecord ? `<div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn" type="button" onclick="closeModal()">Cancel</button><button class="btn primary" type="button" id="taskMaterialSave" onclick="WTPages.saveTaskMaterials()">Save materials</button></div>` : ''}`, '', 'boq-master-modal');
      renderTaskMaterials();
    } catch (e) { showToast(e.message || 'Could not load task materials.', 'danger'); }
  }

  function renderTaskMaterials() {
    const state = window.__taskMaterials;
    if (!state) return;
    const fmt = value => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 4 });
    const optionFor = row => state.options.find(o => Number(o.boqId) === Number(row.boqId) && Number(o.lineNo) === Number(row.lineNo));
    const select = $('#taskMaterialOption');
    if (select) {
      const used = new Set(state.rows.map(r => `${r.boqId}:${r.lineNo}`));
      const available = state.options.filter(o => !used.has(`${o.boqId}:${o.lineNo}`));
      select.innerHTML = available.length
        ? available.map(o => `<option value="${o.boqItemId}">#${esc(o.displayLineNo)} · ${esc(o.itemName)} (${esc(o.unit || '—')}) · BOQ ${fmt(o.boqQuantity)} · planned ${fmt(o.plannedInTasks)}</option>`).join('')
        : `<option value="">${state.options.length ? 'All BOQ items are already mapped' : 'No BOQ items in this project yet'}</option>`;
    }
    const body = $('#taskMaterialRows');
    if (!body) return;
    body.innerHTML = state.rows.length ? state.rows.map((row, index) => {
      const option = optionFor(row);
      const boqQty = option ? option.boqQuantity : null;
      const otherPlanned = option ? Math.max(0, option.plannedInTasks - (row.id ? row.savedPlanned : 0)) : null;
      const overAllocated = boqQty != null && otherPlanned + row.planned > boqQty + 1e-9;
      const balance = row.planned - row.consumed;
      return `<tr>
        <td>${esc(option?.displayLineNo || row.lineNo || '—')}</td>
        <td>${esc(row.itemName)}${option ? '' : '<small style="display:block;color:var(--text-muted)">Not in latest BOQ version</small>'}</td>
        <td>${esc(row.unit || '—')}</td>
        <td>${boqQty == null ? '—' : fmt(boqQty)}</td>
        <td>${otherPlanned == null ? '—' : fmt(otherPlanned)}</td>
        <td class="${overAllocated ? 'task-material-over' : ''}" title="${overAllocated ? 'Total planned across tasks exceeds the BOQ quantity' : ''}">${state.canPlan ? `<input type="number" min="0.0001" step="0.0001" value="${row.planned}" onchange="WTPages.setTaskMaterialField(${index}, 'planned', this.value)">` : fmt(row.planned)}${overAllocated ? ' <i class="fa-solid fa-triangle-exclamation"></i>' : ''}</td>
        <td>${state.canRecord ? `<input type="number" min="0" step="0.0001" value="${row.consumed}" onchange="WTPages.setTaskMaterialField(${index}, 'consumed', this.value)">` : fmt(row.consumed)}</td>
        <td class="${balance < 0 ? 'task-material-over' : ''}">${fmt(balance)}</td>
        <td>${esc(boqMoney(row.consumed * row.unitPrice, state.currency))}</td>
        <td>${state.canRecord ? `<input value="${esc(row.remarks)}" maxlength="1000" style="width:160px" oninput="WTPages.setTaskMaterialField(${index}, 'remarks', this.value)">` : esc(row.remarks || '—')}</td>
        <td>${state.canPlan ? `<button class="btn sm danger" type="button" title="Remove material" aria-label="Remove material" onclick="WTPages.removeTaskMaterial(${index})"><i class="fa-solid fa-xmark"></i></button>` : ''}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="11">No materials mapped to this task yet.</td></tr>';
  }

  function setTaskMaterialField(index, field, value) {
    const row = window.__taskMaterials?.rows[index];
    if (!row) return;
    row[field] = field === 'remarks' ? value : Number(value || 0);
    // Quantities update on change (not every keystroke) so balance / over-allocation cells refresh without breaking typing.
    if (field !== 'remarks') renderTaskMaterials();
  }

  function addTaskMaterial() {
    const state = window.__taskMaterials;
    const boqItemId = Number($('#taskMaterialOption')?.value);
    const planned = Number($('#taskMaterialQty')?.value || 0);
    if (!state || !boqItemId) { showToast('Choose a BOQ item to add.', 'danger'); return; }
    if (!(planned > 0)) { showToast('Planned quantity must be greater than zero.', 'danger'); return; }
    const option = state.options.find(o => Number(o.boqItemId) === boqItemId);
    if (!option) return;
    state.rows.push({ id: null, boqItemId, boqId: option.boqId, lineNo: option.lineNo, itemName: option.itemName, unit: option.unit, unitPrice: option.unitPrice, planned, savedPlanned: 0, consumed: 0, remarks: '' });
    renderTaskMaterials();
  }

  function removeTaskMaterial(index) {
    const state = window.__taskMaterials;
    if (!state) return;
    state.rows.splice(index, 1);
    renderTaskMaterials();
  }

  async function saveTaskMaterials() {
    const state = window.__taskMaterials;
    if (!state) return;
    if (state.rows.some(row => !(row.planned > 0))) { showToast('Planned quantity must be greater than zero for every material.', 'danger'); return; }
    if (state.rows.some(row => row.consumed < 0)) { showToast('Consumed quantity cannot be negative.', 'danger'); return; }
    const button = $('#taskMaterialSave');
    try {
      if (button) button.disabled = true;
      await WisetrackAPI.saveTaskMaterials(state.taskId, state.rows.map(row => ({
        id: row.id || null, boqItemId: row.boqItemId || null, plannedQuantity: row.planned, consumedQuantity: row.consumed, remarks: row.remarks || null
      })));
      showToast('Task materials saved.');
      closeModal();
    } catch (e) { showToast(e.message || 'Could not save task materials.', 'danger'); }
    finally { if (button) button.disabled = false; }
  }

  async function openTaskDetails(taskId, subTaskId = null) {
    openModal('Task details', 'Loading task details…', '', 'task-details-modal');
    const detailsModal = document.getElementById('modal');
    const modalGeneration = window.__modalGeneration;
    const detailsModalIsCurrent = () => detailsModal
      && detailsModal.isConnected
      && detailsModal.classList.contains('show')
      && document.getElementById('modal') === detailsModal
      && window.__modalGeneration === modalGeneration;
    const renderDetailsModal = (title, html) => {
      if (!detailsModalIsCurrent()) return;
      detailsModal.querySelector('#modalTitle').textContent = title;
      detailsModal.querySelector('#modalBody').innerHTML = html;
      detailsModal.querySelector('#modalFoot').style.display = 'none';
    };
    try {
      const projectId = await selectedProjectId();
      const [rows, users] = await Promise.all([WisetrackAPI.getTasks(projectId), WisetrackAPI.getUsers().catch(() => [])]);
      const task = (Array.isArray(rows) ? rows : []).find(row => Number(row.id ?? row.Id) === Number(taskId));
      const item = subTaskId == null ? task : (typeof wtFindSub === 'function'
        ? wtFindSub(task, subTaskId)
        : (typeof wtWalkSubs === 'function' ? wtWalkSubs(task || {}).map(x => x.node).find(node => Number(node.id ?? node.Id) === Number(subTaskId)) : null));
      if (!item) throw new Error('Task details could not be found.');
      const field = (...keys) => keys.map(key => item[key]).find(value => value != null && value !== '') || '';
      const title = field('title', 'Title', 'name', 'Name') || 'Task details';
      const description = field('description', 'Description');
      const remark = field('remarks', 'Remarks', 'remark', 'Remark');
      const children = field('children', 'Children', 'subTasks', 'SubTasks');
      const hiddenFields = new Set(['children', 'subtasks']);
      const ownerId = item.assignedTo ?? item.AssignedTo ?? item.ownerId ?? item.OwnerId
        ?? task?.assignedTo ?? task?.AssignedTo ?? task?.ownerId ?? task?.OwnerId;
      const owner = (users || []).find(user => Number(user.id) === Number(ownerId));
      const details = Object.entries(item).filter(([key, value]) => !key.startsWith('_') && !hiddenFields.has(key.toLowerCase())
        && !['description', 'remarks', 'remark', 'assignedto', 'ownerid'].includes(key.toLowerCase()) && value != null && typeof value !== 'object');
      const labelFor = key => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, char => char.toUpperCase());
      const detailsHtml = `<div class="task-detail-field"><span>Owner</span><strong>${esc(owner?.fullName || owner?.name || owner?.email || (ownerId ? `User #${ownerId}` : 'Unassigned'))}</strong></div>`
        + details.map(([key, value]) => `<div class="task-detail-field"><span>${esc(labelFor(key))}</span><strong>${esc(String(value) || '—')}</strong></div>`).join('');
      renderDetailsModal(title, `<div class="task-details">
        <section class="task-details-notes"><article><h4>Description</h4><p>${description ? esc(description) : 'No description added.'}</p></article><article><h4>Remark</h4><p>${remark ? esc(remark) : 'No remark added.'}</p></article></section>
        <section class="task-details-grid">${detailsHtml || '<p class="task-details-empty">No additional task fields available.</p>'}</section>
        ${Array.isArray(children) && children.length ? `<section class="task-details-children"><h4>Sub-tasks</h4><ul>${children.map(child => `<li>${esc(child.title || child.Title || child.name || child.Name || 'Untitled sub-task')}</li>`).join('')}</ul></section>` : ''}
      </div>`);
    } catch (error) {
      renderDetailsModal('Task details', `<p style="color:#dc2626">${esc(error.message || 'Could not load task details.')}</p>`);
    }
  }

  async function downloadTaskEvidence(fileId) {
    try { await WisetrackAPI.downloadFileById(fileId); }
    catch (err) { showToast(err.message, 'danger'); }
  }

  // ---------- ISSUES ----------
  async function pageIssues() {
    const el = root();
    const pid = await selectedProjectId();
    const canCreateIssue = !wtCan || wtCan('Issues', 'edit', Number(pid));
    el.innerHTML = pageHead('Risk/Issue', '',
      ` ${canCreateIssue ? `<button class="btn primary" onclick="WTPages.openIssueModal()">+ Log Risk/Issue</button>` : ''}`)
      + tableWrap(['ID', 'Log Type', 'What', 'Where', 'When', 'Impact', 'Reported By', 'Priority', 'Status', 'Actions'], 'issuesBody');
    if (!pid) {
      $('#issuesBody').innerHTML = emptyRow(10, 'No project available. Create / open a project first.');
      return;
    }
    try {
      const scopeIds = [Number(pid)];
      const batches = await Promise.all(scopeIds.map(id => WisetrackAPI.getIssues(id).catch(() => [])));
      const issues = filterRowsForProject(batches.flat(), pid);
      const canUpdateIssues = !wtCan || wtCan('Issues', 'update', Number(pid));
      const canDeleteIssues = !wtCan || wtCan('Issues', 'delete', Number(pid));
      $('#issuesBody').innerHTML = issues.length ? issues.map(i => `
        <tr>
          <td>${i.id}</td>
          <td>${esc(i.logType || i.LogType || 'Issue')}</td>
          <td>${esc(i.what || i.title || i.description || '—')}</td>
          <td>${esc(i.location || '—')}</td>
          <td>${esc((i.occurredAt || '').toString().slice(0, 16) || '—')}</td>
          <td>${esc(i.impact || '—')}</td>
          <td>${esc(i.reporter?.fullName || i.reporterName || '—')}</td>
          <td>${esc(i.priority?.name || i.priorityName || i.priority || '—')}</td>
          <td>${esc(i.status || '—')}</td>
          <td class="table-actions">${taskRowActionMenu(`
            ${canUpdateIssues ? `<button class="btn sm" onclick="WTPages.commentIssue(${i.id})"><i class="fa-regular fa-comment"></i> Comment</button>
            <button class="btn sm danger" onclick="WTPages.escalateIssue(${i.id})"><i class="fa-solid fa-arrow-up"></i> Escalate</button>` : ''}
            ${canUpdateIssues ? `<button class="btn sm" title="Edit issue" onclick="WTPages.openIssueModal(${i.id})"><i class="fa-solid fa-pen"></i> Edit</button>` : ''}
            ${canDeleteIssues ? `<button class="btn sm danger" title="Delete issue" onclick="WTPages.deleteIssue(${i.id}, '${esc(i.title || i.what)}')"><i class="fa-solid fa-trash"></i> Delete</button>` : ''}
          `)}</td>
        </tr>`).join('') : emptyRow(10, 'No records');
    } catch (e) { $('#issuesBody').innerHTML = errRow(10, e); }
  }

  async function openIssueModal(id = null) {
    const pid = await selectedProjectId();
    if (typeof wtCan === 'function' && !wtCan('Issues', id ? 'update' : 'edit', Number(pid))) { showToast('You do not have permission for this action.', 'danger'); return; }
    const existing = id ? await WisetrackAPI.getIssue(id) : null;
    let priorities = [];
    try { priorities = await WisetrackAPI.getIssuePriorities(); } catch { /* optional */ }
    const local = wtMaldivesDateTimeInput();
    const currentLogType = /risk/i.test(String(existing?.logType || existing?.LogType || '')) ? 'Risk' : 'Issue';
    openModal(existing ? 'Edit Risk / Issue' : 'Log Risk / Issue', `
      <form onsubmit="WTPages.saveIssue(event)">
        <input type="hidden" id="iProj" value="${pid}">
        <input type="hidden" id="iId" value="${existing?.id || ''}">
        <div class="form-grid">
          <div class="field"><label>Log Type *</label><select id="iLogType" required><option value="Risk" ${currentLogType === 'Risk' ? 'selected' : ''}>Risk</option><option value="Issue" ${currentLogType === 'Issue' ? 'selected' : ''}>Issue</option></select></div>
          <div class="field full"><label>What is the issue *</label><input id="iWhat" value="${esc(existing?.what || existing?.title || '')}" required placeholder="Short description of the incident"></div>
          <div class="field"><label>Where is the issue *</label><input id="iWhere" value="${esc(existing?.location || '')}" required placeholder="Location / area"></div>
          <div class="field"><label>When it happened (Maldives time) *</label><input id="iWhen" type="datetime-local" value="${existing?.occurredAt ? wtMaldivesDateTimeInput(existing.occurredAt) : local}" required></div>
          <div class="field full"><label>Impact *</label><textarea id="iImpact" required placeholder="Safety, schedule, cost, operations...">${esc(existing?.impact || '')}</textarea></div>
          <div class="field"><label>Priority</label><select id="iPri">${(priorities || []).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('') || '<option value="1">High</option>'}</select></div>
          ${existing ? `<div class="field"><label>Status</label><select id="iStatus">${['Open','In Progress','Resolved','Closed'].map(s => `<option ${s.toLowerCase() === String(existing.status || '').toLowerCase() ? 'selected' : ''}>${s}</option>`).join('')}</select></div>` : ''}
          <div class="field"><label>Reported By</label><input value="${esc(localStorage.getItem('WISETRACK_USER_NAME') || '')}" readonly></div>
        </div>
        <p style="font-size:12px;color:var(--text-muted);margin:10px 0 0">High / Critical priority emails internal stakeholders automatically.</p>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save &amp; Notify</button></div>
      </form>`);
    if (existing) $('#iPri').value = existing.priorityId || '';
  }

  async function saveIssue(e) {
    e.preventDefault();
    try {
      const what = $('#iWhat').value.trim();
      const id = Number($('#iId')?.value) || 0;
      const data = {
        projectId: Number($('#iProj').value),
        title: what,
        what,
        location: $('#iWhere').value.trim(),
        occurredAt: wtMaldivesInputToIso($('#iWhen').value),
        impact: $('#iImpact').value.trim(),
        priorityId: Number($('#iPri').value) || null,
        logType: $('#iLogType').value,
        status: $('#iStatus')?.value || 'Open'
      };
      if (id) await WisetrackAPI.updateIssue(id, data); else await WisetrackAPI.createIssue(data);
      closeModal(); showToast(id ? 'Record updated' : 'Record logged. High-priority mail is sent when applicable.'); await pageIssues();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function deleteIssue(id, title) {
    if (!confirm(`Delete issue "${title || id}"?`)) return;
    try { await WisetrackAPI.deleteIssue(id); showToast('Issue deleted'); await pageIssues(); }
    catch (err) { showToast(err.message, 'danger'); }
  }

  async function commentIssue(id) {
    const c = prompt('Comment');
    if (!c) return;
    try { await WisetrackAPI.addIssueComment(id, c); showToast('Comment added'); } catch (e) { showToast(e.message, 'danger'); }
  }

  async function escalateIssue(id) {
    try { await WisetrackAPI.escalateIssue(id); showToast('Escalated'); await pageIssues(); } catch (e) { showToast(e.message, 'danger'); }
  }

  // ---------- NOTIFICATIONS ----------
  let notificationInboxPage = 1;
  let notificationInboxPageSize = 25;

  function changeInboxPage(page, pageSize) {
    if (pageSize) {
      notificationInboxPageSize = Math.min(100, Math.max(1, Number(pageSize) || 25));
      notificationInboxPage = 1;
    } else {
      notificationInboxPage = Math.max(1, Number(page) || 1);
    }
    pageNotifications();
  }

  function formatTriggerLabel(type) {
    const map = {
      BudgetRagAmber: 'Budget CC ≥80% (Amber)',
      BudgetRagRed: 'Budget CC ≥100% (Red)',
      IssueHighPriority: 'High / Critical issue',
      MilestoneApproaching: 'Approaching milestone date',
      MilestoneOverdue: 'Milestone overdue',
      TaskInactive7Days: 'Task inactive 7 days',
      TaskOverdue: 'Task overdue',
      Budget: 'Budget threshold'
    };
    return map[type] || type || '—';
  }

  async function pageNotifications() {
    const el = root();
    const canCreateNotifications = !wtCan || wtCan('Notifications', 'edit');
    const canUpdateNotifications = !wtCan || wtCan('Notifications', 'update');
    const canSendNotifications = typeof wtCanAction !== 'function' || wtCanAction('Notifications', 'send');
    el.innerHTML = pageHead('Notification Master & Escalation Rules', 'Schedule project, task, and milestone notifications with email delivery.',
      `${canCreateNotifications ? `<button class="btn" onclick="WTPages.openEscRuleModal()">+ Escalation Rule</button>
       <button class="btn primary" onclick="WTPages.openScheduledNotificationModal()">+ Schedule Notification</button>` : ''}
       ${canSendNotifications ? `<button class="btn" onclick="WTPages.openNotifyModal()">Send Now</button>` : ''}`)
      + `<section class="card" style="margin-bottom:16px"><div class="card-header"><div><h3 class="card-title">Scheduled notification master</h3><div class="card-subtitle">Select a project, task, or milestone, set the delivery date and choose recipients. Showing latest 100 records.</div></div></div>`
      + tableWrap(['ID', 'Project / Target', 'Notification', 'Scheduled for', 'Recipients', 'Delivery', 'Status', 'Action'], 'scheduledNotificationsBody')
      + `</section>`
      + `<div class="card" style="margin-bottom:16px"><h3 class="card-title" style="margin-bottom:10px">Inbox</h3><div id="inboxList">Loading inbox...</div><div id="inboxPager"></div></div>`
      + tableWrap(['ID', 'Rule', 'Trigger', 'Delay (hrs)', 'Target Role', 'Status / Control', 'Created'], 'escBody');
    try {
      const currentProject = Number(localStorage.getItem('WISETRACK_SELECTED_PROJECT')) || undefined;
      const [inbox, rules, roles, scheduled] = await Promise.all([
        WisetrackAPI.getInbox(notificationInboxPage, notificationInboxPageSize).catch(() => ({ items: [], page: 1, pageSize: notificationInboxPageSize, totalCount: 0, totalPages: 0 })),
        WisetrackAPI.getEscalationRules().catch(() => []),
        WisetrackAPI.getRoles().catch(() => []),
        WisetrackAPI.getScheduledNotifications(currentProject).catch(() => [])
      ]);
      const roleName = (id) => {
        const r = (roles || []).find(x => Number(x.id) === Number(id));
        return r ? (r.name || r.title) : (id ? `#${id}` : '—');
      };

      const rows = Array.isArray(inbox) ? inbox : (inbox?.items || []);
      $('#inboxList').innerHTML = rows.length ? rows.map(n => {
        const note = n.notification || n;
        const title = note.title || note.subject || 'Notification';
        const body = note.body || note.message || '';
        const type = note.type || '';
        const when = note.createdAt ? wtFormatDateTime(note.createdAt) : '';
        const unread = n.isRead === false;
        const rid = n.id || n.recipientId;
        return `
        <div style="padding:12px 0;border-bottom:1px solid var(--border-light);display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
          <div style="min-width:0;flex:1">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px">
              ${unread ? '<span class="badge amber">Unread</span>' : '<span class="badge green">Read</span>'}
              ${type ? `<span class="badge blue">${esc(type)}</span>` : ''}
              <strong>${esc(title)}</strong>
            </div>
            <p style="margin:0;color:var(--text-muted);font-size:12.5px;line-height:1.5">${esc(body)}</p>
            ${when ? `<small style="color:var(--text-muted)">${esc(when)}</small>` : ''}
          </div>
          ${unread && rid ? `<button class="btn sm" onclick="WisetrackAPI.markRead(${rid}).then(()=>{showToast('Marked read');WTPages.refreshNotifications&&WTPages.refreshNotifications()})">Mark read</button>` : ''}
        </div>`;
      }).join('') : '<p style="color:var(--text-muted);margin:0">Inbox empty</p>';
      const totalInbox = Number(inbox?.totalCount) || 0;
      const totalInboxPages = Number(inbox?.totalPages) || 0;
      const firstInbox = totalInbox ? ((notificationInboxPage - 1) * notificationInboxPageSize) + 1 : 0;
      const lastInbox = Math.min(notificationInboxPage * notificationInboxPageSize, totalInbox);
      $('#inboxPager').innerHTML = totalInbox ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:12px;color:var(--text-muted);font-size:13px;flex-wrap:wrap"><span>Showing ${firstInbox}–${lastInbox} of ${totalInbox}</span><div style="display:flex;align-items:center;gap:8px"><label>Rows <select onchange="WTPages.changeInboxPage(1,this.value)" style="padding:6px;border:1px solid var(--border-light);border-radius:6px"><option ${notificationInboxPageSize===10?'selected':''}>10</option><option ${notificationInboxPageSize===25?'selected':''}>25</option><option ${notificationInboxPageSize===50?'selected':''}>50</option><option ${notificationInboxPageSize===100?'selected':''}>100</option></select></label><button class="btn sm" ${notificationInboxPage<=1?'disabled':''} onclick="WTPages.changeInboxPage(${notificationInboxPage-1})">Previous</button><span>Page ${notificationInboxPage} of ${totalInboxPages}</span><button class="btn sm" ${notificationInboxPage>=totalInboxPages?'disabled':''} onclick="WTPages.changeInboxPage(${notificationInboxPage+1})">Next</button></div></div>` : '';

      $('#escBody').innerHTML = (rules || []).length ? rules.map(r => `
        <tr>
          <td>${r.id}</td>
          <td><strong>${esc(r.name || r.ruleName || 'Rule')}</strong></td>
          <td>${esc(formatTriggerLabel(r.triggerType))}</td>
          <td>${r.delayHours ?? 0}</td>
          <td>${esc(roleName(r.targetRoleId))}</td>
          <td><span class="badge ${r.isActive === false ? 'gray' : 'green'}">${r.isActive === false ? 'Inactive' : 'Active'}</span> ${canUpdateNotifications ? `<button class="btn sm" onclick="WTPages.setEscRuleActive(${Number(r.id)},${r.isActive === false ? 'true' : 'false'})">${r.isActive === false ? 'Enable' : 'Pause'}</button>` : ''}</td>
          <td>${r.createdAt ? esc(wtFormatDateTime(r.createdAt)) : '—'}</td>
        </tr>`).join('') : emptyRow(7, 'No escalation rules');

      const scheduledRows = Array.isArray(scheduled) ? scheduled : [];
      $('#scheduledNotificationsBody').innerHTML = scheduledRows.length ? scheduledRows.map(n => `
        <tr>
          <td>${n.id}</td>
          <td><strong>${esc(n.projectName || `Project #${n.projectId}`)}</strong><small style="display:block;color:var(--text-muted)">${esc(n.relatedType)}: ${esc(n.relatedName || `#${n.relatedId}`)}</small></td>
          <td><strong>${esc(n.title)}</strong><small style="display:block;color:var(--text-muted)">${esc(n.body)}</small></td>
          <td>${esc(wtFormatDateTime(n.scheduledAt))}</td>
          <td>${(n.recipients || []).map(u => esc(u.fullName || u.email)).join(', ')}</td>
          <td>${n.sendEmail ? 'In-app + Email' : 'In-app'}</td>
          <td><span class="badge ${n.status === 'Sent' ? 'green' : n.status === 'Failed' ? 'red' : n.status === 'Cancelled' ? 'gray' : 'amber'}">${esc(n.status)}</span>${n.lastError ? `<small style="display:block;color:var(--danger)">${esc(n.lastError)}</small>` : ''}</td>
          <td>${n.status === 'Pending' && canUpdateNotifications ? `<button class="btn sm danger" onclick="WTPages.cancelScheduledNotification(${n.id})">Cancel</button>` : '—'}</td>
        </tr>`).join('') : emptyRow(8, 'No scheduled notifications for the selected project');

      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 150);
    } catch (e) {
      $('#inboxList').innerHTML = `<p style="color:#dc2626">${esc(e.message)}</p>`;
      $('#escBody').innerHTML = errRow(7, e);
      $('#scheduledNotificationsBody').innerHTML = errRow(8, e);
      showToast(e.message, 'danger');
    }
  }

  async function openScheduledNotificationModal() {
    const resortId = localStorage.getItem('WISETRACK_SELECTED_RESORT') || undefined;
    const projects = await WisetrackAPI.getProjects(resortId).catch(() => []);
    const currentProject = localStorage.getItem('WISETRACK_SELECTED_PROJECT') || '';
    const projectOptions = (projects || []).map(p => `<option value="${p.id}" ${String(p.id) === String(currentProject) ? 'selected' : ''}>${esc(p.name || p.title)}${p.code ? ` · ${esc(p.code)}` : ''}</option>`).join('');
    openModal('Schedule Notification', `
      <form onsubmit="WTPages.saveScheduledNotification(event)">
        <div class="form-grid">
          <div class="field full"><label>Project *</label><select id="snProject" required onchange="WTPages.loadScheduledTargets();WTPages.loadScheduledRecipients()">${projectOptions || '<option value="">No projects available</option>'}</select></div>
          <div class="field"><label>Target type *</label><select id="snTargetType" onchange="WTPages.loadScheduledTargets()"><option value="Project">Project</option><option value="Task">Task</option><option value="Milestone">Milestone</option></select></div>
          <div class="field" id="snTargetWrap" style="display:none"><label>Task / Milestone *</label><select id="snTargetId"></select></div>
          <div class="field"><label>Notification date (Maldives time) *</label><input id="snDate" type="date" min="${wtMaldivesDateInput()}" required></div>
          <div class="field"><label>Notification time (Maldives time) *</label><input id="snTime" type="time" value="09:00" required></div>
          <div class="field full"><label>Title *</label><input id="snTitle" maxlength="250" required placeholder="e.g. Review milestone readiness"></div>
          <div class="field full"><label>Message *</label><textarea id="snBody" required placeholder="Enter the reminder or update to send"></textarea></div>
          <div class="field full"><label>Project team recipients * (active internal users only)</label><select id="snUsers" multiple required style="min-height:130px"><option value="">Loading project team...</option></select><small>Selected team members receive an in-app notification. Email is optional below.</small></div>
          <div class="field"><label><input id="snEmail" type="checkbox" checked> Also send email</label></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save Schedule</button></div>
      </form>`);
    await loadScheduledTargets();
    await loadScheduledRecipients();
  }

  async function loadScheduledRecipients() {
    const projectId = Number($('#snProject')?.value);
    const select = $('#snUsers');
    if (!projectId || !select) return;
    select.innerHTML = '<option value="">Loading project team...</option>';
    try {
      const team = await WisetrackAPI.getProjectTeam(projectId);
      const recipients = (Array.isArray(team) ? team : []).filter(u => u.isInternal !== false);
      select.innerHTML = recipients.map(u => `<option value="${u.userId}">${esc(u.fullName || `User #${u.userId}`)}${u.email ? ` (${esc(u.email)})` : ''}</option>`).join('')
        || '<option value="">No internal team members are assigned</option>';
    } catch (err) {
      select.innerHTML = '<option value="">Could not load project team</option>';
      showToast(err.message || 'Could not load project team', 'danger');
    }
  }

  async function loadScheduledTargets() {
    const projectId = Number($('#snProject')?.value);
    const type = $('#snTargetType')?.value;
    const wrap = $('#snTargetWrap');
    const target = $('#snTargetId');
    if (!projectId || !type || !wrap || !target) return;
    if (type === 'Project') {
      wrap.style.display = 'none';
      target.innerHTML = '';
      return;
    }
    wrap.style.display = '';
    target.innerHTML = '<option value="">Loading...</option>';
    try {
      const rows = type === 'Task'
        ? await WisetrackAPI.getTasks(projectId)
        : await WisetrackAPI.getMilestones(projectId);
      const list = Array.isArray(rows) ? rows : [];
      const options = list.map(row => {
        const id = row.id || row.taskId || row.milestoneId;
        const name = row.title || row.name || `#${id}`;
        return `<option value="${id}">${esc(name)}</option>`;
      }).join('');
      target.innerHTML = options || '<option value="">No targets in this project</option>';
    } catch (err) {
      target.innerHTML = '<option value="">Could not load targets</option>';
      showToast(err.message || 'Could not load project targets', 'danger');
    }
  }

  async function saveScheduledNotification(e) {
    e.preventDefault();
    const projectId = Number($('#snProject').value);
    const relatedType = $('#snTargetType').value;
    const relatedId = relatedType === 'Project' ? projectId : Number($('#snTargetId').value);
    const schedule = new Date(wtMaldivesInputToIso(`${$('#snDate').value}T${$('#snTime').value}`));
    if (!projectId || !relatedId || Number.isNaN(schedule.getTime())) {
      showToast('Choose a valid project target and date.', 'danger');
      return;
    }
    if (schedule.getTime() <= Date.now()) {
      showToast('Choose a future date and time.', 'danger');
      return;
    }
    const userIds = [...$('#snUsers').selectedOptions].map(o => Number(o.value)).filter(Boolean);
    try {
      await WisetrackAPI.createScheduledNotification({
        projectId,
        relatedType,
        relatedId,
        title: $('#snTitle').value.trim(),
        body: $('#snBody').value.trim(),
        scheduledAt: schedule.toISOString(),
        userIds,
        sendEmail: $('#snEmail').checked
      });
      localStorage.setItem('WISETRACK_SELECTED_PROJECT', String(projectId));
      closeModal();
      showToast('Notification scheduled', 'success');
      location.reload();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function cancelScheduledNotification(id) {
    try {
      await WisetrackAPI.cancelScheduledNotification(id);
      showToast('Scheduled notification cancelled');
      await pageNotifications();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openNotifyModal() {
    const users = await WisetrackAPI.getNotificationRecipients();
    openModal('Send Notification', `
      <form onsubmit="WTPages.saveNotify(event)">
        <div class="form-grid">
          <div class="field full"><label>Title *</label><input id="nTitle" required></div>
          <div class="field full"><label>Message *</label><textarea id="nMsg" required></textarea></div>
          <div class="field full"><label>Recipients</label>
            <select id="nUsers" multiple style="min-height:100px">${users.map(u => `<option value="${u.id}">${esc(u.fullName)}</option>`).join('')}</select>
          </div>
          <div class="field"><label>Send Email</label><select id="nEmail"><option value="false">No</option><option value="true">Yes</option></select></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Send</button></div>
      </form>`);
  }

  async function saveNotify(e) {
    e.preventDefault();
    const recipientUserIds = [...$('#nUsers').selectedOptions].map(o => Number(o.value));
    try {
      await WisetrackAPI.sendNotification({
        title: $('#nTitle').value.trim(),
        body: $('#nMsg').value.trim(),
        userIds: recipientUserIds,
        sendEmail: $('#nEmail').value === 'true',
        type: 'Info'
      });
      closeModal(); showToast('Sent'); await pageNotifications();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function openEscRuleModal() {
    let roles = [];
    try { roles = await WisetrackAPI.getRoles(); } catch { /* optional */ }
    openModal('Escalation Rule', `
      <form onsubmit="WTPages.saveEscRule(event)">
        <div class="form-grid">
          <div class="field full"><label>Name *</label><input id="erName" required placeholder="e.g. Budget CC ≥80% → Finance"></div>
          <div class="field"><label>Trigger *</label>
            <select id="erTrigger" onchange="if(this.value==='MilestoneApproaching')document.getElementById('erDelay').value=168">
              <option value="BudgetRagAmber">Budget CC ≥80% (Amber)</option>
              <option value="BudgetRagRed">Budget CC ≥100% (Red)</option>
              <option value="IssueHighPriority">High / Critical issue</option>
              <option value="MilestoneApproaching">Approaching milestone date</option>
              <option value="MilestoneOverdue">Milestone overdue</option>
              <option value="TaskInactive7Days">Task inactive 7 days</option>
              <option value="TaskOverdue">Task overdue</option>
            </select>
          </div>
          <div class="field"><label>Delay / advance window (hours)</label><input id="erDelay" type="number" min="0" value="0"><small id="erDelayHint">How far in advance to send an alert for an approaching milestone; 168 hours = 7 days.</small></div>
          <div class="field full"><label>Target Role</label>
            <select id="erRole">${(roles || []).map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('') || '<option value="">—</option>'}</select>
          </div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  async function saveEscRule(e) {
    e.preventDefault();
    try {
      await WisetrackAPI.createEscalationRule({
        name: $('#erName').value.trim(),
        triggerType: $('#erTrigger').value || 'BudgetRagAmber',
        delayHours: Number($('#erDelay').value) || 0,
        targetRoleId: Number($('#erRole').value) || null
      });
      closeModal(); showToast('Rule saved'); await pageNotifications();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function setEscRuleActive(ruleId, isActive) {
    try {
      await WisetrackAPI.updateEscalationRule(ruleId, { isActive });
      showToast(isActive ? 'Notification rule enabled' : 'Notification rule paused');
      await pageNotifications();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  // ---------- REPORTS ----------
  const MASTER_SECTIONS = [
    ['running', 'What is running'],
    ['overview', 'Overview'], ['budget', 'Budget'],
    ['milestones', 'Milestones'], ['tasks', 'Tasks'], ['costs', 'Costs'], ['issues', 'Risk/Issue'],
    ['daily', 'Daily Reports'], ['inventory', 'Inventory'], ['closure', 'Project Closure']
  ];

  function masterField(row, ...keys) {
    for (const key of keys) {
      const value = row?.[key];
      if (value != null && value !== '') return value;
    }
    return '';
  }

  function masterDay(value) {
    if (!value) return null;
    const text = String(value);
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const parsed = new Date(text);
    return Number.isFinite(parsed.getTime()) ? new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()) : null;
  }

  function masterInRange(value, from, to) {
    if (!from && !to) return true;
    const day = masterDay(value);
    if (!day) return false;
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }

  function masterAnyDate(row, keys, from, to) {
    if (!from && !to) return true;
    return keys.some(key => masterInRange(row?.[key], from, to));
  }

  function masterRows(value) {
    return Array.isArray(value) ? value : (value?.items || value?.Items || value?.data || value?.Data || []);
  }

  function masterDateText(value) {
    const day = masterDay(value);
    if (!day) return value ? String(value).slice(0, 10) : '';
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  }

  function masterMoney(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? number : 0;
  }

  function masterFinished(row) {
    return /complete|closed|done|resolved/i.test(String(masterField(row, 'status', 'Status'))) || Number(masterField(row, 'completionPercent', 'CompletionPercent') || 0) >= 100;
  }

  function masterBudgetParts(row) {
    const amount = masterMoney(masterField(row, 'approvedAmount', 'ApprovedAmount'));
    const status = String(masterField(row, 'status', 'Status') || 'Draft');
    const approved = /approv/i.test(status);
    const allocated = masterRows(row.allocations || row.Allocations).reduce((sum, item) => sum + masterMoney(masterField(item, 'allocatedAmount', 'AllocatedAmount')), 0);
    return {
      status: status || (approved ? 'Approved' : 'Not approved'),
      approved: approved ? amount : 0,
      notApproved: approved ? 0 : amount,
      allocated,
      notAllocated: Math.max(0, (approved ? amount : 0) - allocated)
    };
  }

  async function mapPool(items, limit, worker) {
    const output = new Array(items.length);
    let cursor = 0;
    const run = async () => {
      while (cursor < items.length) {
        const index = cursor++;
        output[index] = await worker(items[index], index);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return output;
  }

  function flattenMasterTasks(tasks, level, parent, acc) {
    masterRows(tasks).forEach(task => {
      acc.push({ task, level, parent });
      flattenMasterTasks(task.subTasks || task.SubTasks, level + 1, masterField(task, 'title', 'Title') || parent, acc);
    });
    return acc;
  }

  function masterSheetTable(sheet, hideTitle) {
    const title = hideTitle ? '' : `<h3>${esc(sheet.name)}${sheet.rows.length ? ` <span style="font-weight:500;opacity:.8">(${sheet.rows.length})</span>` : ''}</h3>`;
    if (!sheet.rows.length) return `<div class="master-sheet">${title}<p style="padding:14px;color:var(--text-muted);margin:0">No records in this date range.</p></div>`;
    return `<div class="master-sheet">${title}<div class="table-wrap"><table class="table"><thead><tr>${sheet.headers.map(header => `<th>${esc(header)}</th>`).join('')}</tr></thead><tbody>${sheet.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell == null || cell === '' ? '—' : cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  }

  async function openMasterReport() {
    const box = $('#reportOut');
    if (!box) return;
    if (!canUseMasterReport()) { box.innerHTML = '<p>You do not have access to the Master Report. An Admin can grant it from Permissions.</p>'; return; }
    box.innerHTML = '<p style="color:var(--text-muted)">Loading resorts and projects…</p>';
    const [resorts, projects] = await Promise.all([
      WisetrackAPI.getResorts().catch(() => []),
      WisetrackAPI.getProjects().catch(() => [])
    ]);
    const today = new Date();
    const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
    const monthEnd = masterDateText(today);
    box.innerHTML = `<div id="masterReport">
      <h3 class="card-title">Master Report</h3>
      <p class="card-subtitle">Select one or more resorts. Leave every resort unchecked to include all projects. The report follows Overview, Budget, Milestones, Tasks, Costs, Risk/Issue, Daily Reports, Inventory, and Project Closure.</p>
      <form onsubmit="WTPages.generateMasterReport(event)" style="margin-top:14px">
        <div class="field"><label>Resorts</label>
          <div style="display:flex;gap:8px;margin-bottom:8px"><button type="button" class="btn sm" onclick="document.querySelectorAll('.master-resort').forEach(box => box.checked = true)">Select all</button><button type="button" class="btn sm" onclick="document.querySelectorAll('.master-resort').forEach(box => box.checked = false)">Clear</button></div>
          <div class="master-resort-list">${(resorts || []).map(resort => `<label class="master-chip"><input class="master-resort" type="checkbox" value="${resort.id}"> ${esc(resort.name || resort.Name || 'Resort')}</label>`).join('') || '<span style="color:var(--text-muted)">No resorts available.</span>'}</div>
          <small class="card-subtitle">${(projects || []).length} authorized project(s). None selected means all of them.</small>
        </div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>From</label><input id="masterFrom" type="date" value="${monthStart}"></div>
          <div class="field"><label>To</label><input id="masterTo" type="date" value="${monthEnd}"></div>
        </div>
        <div class="field" style="margin-top:12px"><label>Sections</label>
          <div class="master-section-list">${MASTER_SECTIONS.map(([id, label]) => `<label class="master-chip"><input class="master-section" type="checkbox" value="${id}" checked> ${esc(label)}</label>`).join('')}</div>
        </div>
        <div class="master-actions"><button class="btn primary" type="submit"><i class="fa-solid fa-file-lines"></i> Generate report</button></div>
      </form>
      <div id="masterReportStatus" style="margin-top:12px"></div>
      <div id="masterReportResult"></div>
    </div>`;
    if (location.hash === '#master') document.getElementById('masterReport')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function generateMasterReport(event) {
    event?.preventDefault();
    if (!canUseMasterReport()) { showToast('You do not have access to the Master Report.', 'danger'); return; }
    const status = $('#masterReportStatus');
    const result = $('#masterReportResult');
    const fromText = $('#masterFrom')?.value || '';
    const toText = $('#masterTo')?.value || '';
    const from = masterDay(fromText);
    const to = masterDay(toText);
    if (from && to && from > to) { showToast('The From date must be on or before the To date.', 'danger'); return; }
    const selectedResorts = [...document.querySelectorAll('.master-resort:checked')].map(box => Number(box.value));
    const sections = new Set([...document.querySelectorAll('.master-section:checked')].map(box => box.value));
    if (!sections.size) { showToast('Select at least one section.', 'danger'); return; }
    status.textContent = 'Loading projects…';
    result.innerHTML = '';
    try {
      const [resorts, projects] = await Promise.all([WisetrackAPI.getResorts().catch(() => []), WisetrackAPI.getProjects().catch(() => [])]);
      const resortName = new Map((resorts || []).map(resort => [Number(resort.id), resort.name || resort.Name || `Resort ${resort.id}`]));
      const chosen = (projects || []).filter(project => {
        const resortId = Number(project.resortId ?? project.ResortId ?? 0);
        return !selectedResorts.length || selectedResorts.includes(resortId);
      });
      if (!chosen.length) { status.textContent = ''; result.innerHTML = '<p>No projects match the selected resorts.</p>'; return; }
      const can = (module, projectId) => typeof wtCan !== 'function' || wtCan(module, 'view', Number(projectId));
      let done = 0;
      const packs = await mapPool(chosen, 4, async project => {
        const projectId = Number(project.id ?? project.Id);
        const pack = { project, projectId };
        const jobs = [];
        if ((sections.has('budget') || sections.has('running')) && can('Budgets', projectId)) jobs.push(WisetrackAPI.getBudgets(projectId).then(rows => { pack.budgets = rows; }).catch(() => { pack.budgets = []; }));
        if (sections.has('drawings') && can('Drawings', projectId)) jobs.push(WisetrackAPI.getDrawings(projectId).then(rows => { pack.drawings = rows; }).catch(() => { pack.drawings = []; }));
        if ((sections.has('boq') || sections.has('inventory')) && can('BOQ', projectId)) jobs.push(WisetrackAPI.getBoqs(projectId).then(rows => { pack.boqs = rows; }).catch(() => { pack.boqs = []; }));
        if ((sections.has('milestones') || sections.has('tasks') || sections.has('daily') || sections.has('running')) && can('Tasks', projectId)) {
          jobs.push(WisetrackAPI.getMilestones(projectId).then(rows => { pack.milestones = rows; }).catch(() => { pack.milestones = []; }));
          jobs.push(WisetrackAPI.getTasks(projectId).then(rows => { pack.tasks = rows; }).catch(() => { pack.tasks = []; }));
        }
        if ((sections.has('costs') || sections.has('running')) && can('Costs', projectId)) {
          jobs.push(WisetrackAPI.getPurchases(projectId).then(rows => { pack.purchases = rows; }).catch(() => { pack.purchases = []; }));
          jobs.push(WisetrackAPI.getActuals(projectId).then(rows => { pack.actuals = rows; }).catch(() => { pack.actuals = []; }));
        }
        if (sections.has('issues') && can('Issues', projectId)) jobs.push(WisetrackAPI.getIssues(projectId).then(rows => { pack.issues = rows; }).catch(() => { pack.issues = []; }));
        if ((sections.has('inventory') || sections.has('closure')) && can('Inventory', projectId)) jobs.push(WisetrackAPI.getInventory(projectId).then(rows => { pack.inventory = rows; }).catch(() => { pack.inventory = []; }));
        await Promise.all(jobs);
        done += 1;
        status.textContent = `Loading project data… ${done} of ${chosen.length}`;
        return pack;
      });
      const rangeDays = from && to ? Math.round((to - from) / 86400000) + 1 : 0;
      if (sections.has('daily') && rangeDays > 0 && rangeDays <= 31) {
        status.textContent = 'Loading daily reports…';
        await mapPool(packs, 3, async pack => {
          if (typeof wtCan === 'function' && !wtCan('Tasks', 'view', pack.projectId)) return;
          const days = [];
          const cursor = new Date(from);
          while (cursor <= to && days.length < 31) {
            days.push(masterDateText(cursor));
            cursor.setDate(cursor.getDate() + 1);
          }
          const reports = await mapPool(days, 4, day => WisetrackAPI.getDailyReport(pack.projectId, day).catch(() => null));
          pack.daily = reports.filter(Boolean);
        });
      }
      const sheets = [];
      const overviewRows = [];
      const budgetRows = [];
      const drawingRows = [];
      const boqRows = [];
      const milestoneRows = [];
      const taskRows = [];
      const costRows = [];
      const issueRows = [];
      const dailyRows = [];
      const inventoryRows = [];
      const closureRows = [];
      const runningBlocks = [];
      packs.forEach(pack => {
        const mark = {
          budget: budgetRows.length, drawing: drawingRows.length, boq: boqRows.length, milestone: milestoneRows.length,
          task: taskRows.length, cost: costRows.length, issue: issueRows.length, daily: dailyRows.length, inventory: inventoryRows.length
        };
        const project = pack.project;
        const resort = resortName.get(Number(project.resortId ?? project.ResortId)) || masterField(project, 'resortName', 'ResortName') || '';
        const projectName = masterField(project, 'name', 'Name') || `Project ${pack.projectId}`;
        const code = masterField(project, 'code', 'Code');
        const overlaps = !from && !to || masterAnyDate(project, ['startDate', 'StartDate', 'endDate', 'EndDate', 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to);
        const push = (list, row, dated) => { if (dated) list.push([resort, projectName, code, ...row]); };
        masterRows(pack.budgets).forEach(row => {
          const parts = masterBudgetParts(row);
          push(budgetRows, [
            masterField(row, 'name', 'Name'), parts.status, parts.approved, parts.notApproved, parts.allocated, parts.notAllocated, masterField(row, 'currency', 'Currency') || masterField(project, 'currency', 'Currency') || 'USD', masterDateText(masterField(row, 'createdAt', 'CreatedAt'))
          ], masterAnyDate(row, ['createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to));
        });
        masterRows(pack.drawings).filter(row => Number(row.projectId ?? row.ProjectId ?? pack.projectId) === pack.projectId).forEach(row => push(drawingRows, [
          masterField(row, 'name', 'Name'), masterField(row, 'description', 'Description'), (row.files || row.Files || []).map(file => file.fileName || file.FileName).filter(Boolean).join(', ') || masterField(row, 'fileName', 'FileName'), masterDateText(masterField(row, 'createdAt', 'CreatedAt'))
        ], masterAnyDate(row, ['createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to)));
        masterRows(pack.boqs).forEach(boq => {
          const versions = masterRows(boq.versions || boq.Versions);
          const baseline = versions.find(version => version.isCurrentBaseline || version.IsCurrentBaseline) || versions[versions.length - 1];
          const lines = masterRows(baseline?.items || baseline?.Items);
          const dated = masterAnyDate(boq, ['createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to);
          push(boqRows, [masterField(boq, 'title', 'Title'), masterField(boq, 'status', 'Status'), baseline ? `v${masterField(baseline, 'versionNo', 'VersionNo') || 1}` : '', lines.length, masterDateText(masterField(boq, 'createdAt', 'CreatedAt'))], dated);
        });
        masterRows(pack.milestones).forEach(row => push(milestoneRows, [
          masterField(row, 'name', 'Name'), masterField(row, 'status', 'Status'), masterDateText(masterField(row, 'startDate', 'StartDate')), masterDateText(masterField(row, 'dueDate', 'DueDate')), Number(masterField(row, 'completionPercent', 'CompletionPercent') || 0)
        ], masterAnyDate(row, ['startDate', 'StartDate', 'dueDate', 'DueDate', 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to)));
        const flatTasks = flattenMasterTasks(pack.tasks, 0, '', []);
        const levelName = ['Task', 'Sub-task', 'Nested sub-task', 'Further nested task'];
        flatTasks.forEach(({ task, level, parent }) => push(taskRows, [
          levelName[Math.min(level, 3)], masterField(task, 'title', 'Title'), parent, masterField(task, 'assignedToName', 'AssignedToName') || task.assignedTo?.fullName || task.AssignedTo?.FullName || '', masterDateText(masterField(task, 'startDate', 'StartDate')), masterDateText(masterField(task, 'dueDate', 'DueDate')), masterField(task, 'status', 'Status'), Number(masterField(task, 'completionPercent', 'CompletionPercent') || 0)
        ], masterAnyDate(task, ['startDate', 'StartDate', 'dueDate', 'DueDate', 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to)));
        masterRows(pack.purchases).forEach(row => push(costRows, [
          'Purchase', masterMoney(masterField(row, 'amount', 'Amount')), masterDateText(masterField(row, 'purchaseDate', 'PurchaseDate', 'costDate', 'CostDate')), masterField(row, 'vendor', 'Vendor'), masterField(row, 'description', 'Description', 'remarks', 'Remarks')
        ], masterAnyDate(row, ['purchaseDate', 'PurchaseDate', 'costDate', 'CostDate', 'createdAt', 'CreatedAt'], from, to)));
        masterRows(pack.actuals).forEach(row => push(costRows, [
          'Actual', masterMoney(masterField(row, 'amount', 'Amount')), masterDateText(masterField(row, 'costDate', 'CostDate', 'purchaseDate', 'PurchaseDate')), masterField(row, 'vendor', 'Vendor'), masterField(row, 'description', 'Description', 'remarks', 'Remarks')
        ], masterAnyDate(row, ['costDate', 'CostDate', 'purchaseDate', 'PurchaseDate', 'createdAt', 'CreatedAt'], from, to)));
        masterRows(pack.issues).forEach(row => push(issueRows, [
          masterField(row, 'logType', 'LogType') || 'Issue', masterField(row, 'title', 'Title'), masterField(row, 'status', 'Status'), row.priority?.name || row.Priority?.Name || '', masterField(row, 'impact', 'Impact'), masterField(row, 'location', 'Location'), masterDateText(masterField(row, 'occurredAt', 'OccurredAt', 'createdAt', 'CreatedAt'))
        ], masterAnyDate(row, ['occurredAt', 'OccurredAt', 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to)));
        masterRows(pack.daily).forEach(report => {
          const reportDate = masterDateText(masterField(report, 'reportDate', 'ReportDate'));
          masterRows(report.taskUpdates || report.TaskUpdates).forEach(row => dailyRows.push([
            resort, projectName, code, reportDate, masterField(row, 'title', 'Title'), masterField(row, 'subTaskTitle', 'SubTaskTitle'), masterField(row, 'status', 'Status'), Number(masterField(row, 'completionPercent', 'CompletionPercent') || 0), masterField(row, 'remarks', 'Remarks')
          ]));
        });
        if (!masterRows(pack.daily).length) {
          flatTasks.forEach(({ task, level }) => {
            if (!masterAnyDate(task, ['updatedAt', 'UpdatedAt', 'createdAt', 'CreatedAt'], from, to)) return;
            dailyRows.push([resort, projectName, code, masterDateText(masterField(task, 'updatedAt', 'UpdatedAt', 'createdAt', 'CreatedAt')), masterField(task, 'title', 'Title'), levelName[Math.min(level, 3)], masterField(task, 'status', 'Status'), Number(masterField(task, 'completionPercent', 'CompletionPercent') || 0), masterField(task, 'description', 'Description')]);
          });
        }
        masterRows(pack.inventory).forEach(row => push(inventoryRows, [
          masterField(row, 'description', 'Description') || row.item?.name || row.Item?.Name || '', Number(masterField(row, 'quantity', 'Quantity') || 0), masterField(row, 'remarks', 'Remarks'), masterDateText(masterField(row, 'updatedAt', 'UpdatedAt', 'createdAt', 'CreatedAt'))
        ], masterAnyDate(row, ['updatedAt', 'UpdatedAt', 'createdAt', 'CreatedAt'], from, to)));
        const projectTaskCount = taskRows.length - mark.task;
        const projectIssueCount = issueRows.length - mark.issue;
        const levelNameRunning = ['Task', 'Sub-task', 'Nested sub-task', 'Further nested task'];
        const datedTasks = flatTasks.filter(({ task }) => masterAnyDate(task, ['startDate', 'StartDate', 'dueDate', 'DueDate', 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to));
        const runningTasks = datedTasks.filter(({ task }) => !masterFinished(task));
        const datedMilestones = masterRows(pack.milestones).filter(row => masterAnyDate(row, ['startDate', 'StartDate', 'dueDate', 'DueDate', 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to));
        const datedBudgets = masterRows(pack.budgets).filter(row => masterAnyDate(row, ['createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt'], from, to));
        const budgetTotals = datedBudgets.reduce((sum, row) => {
          const parts = masterBudgetParts(row);
          sum.approved += parts.approved;
          sum.notApproved += parts.notApproved;
          sum.allocated += parts.allocated;
          sum.notAllocated += parts.notAllocated;
          sum.currency = sum.currency || masterField(row, 'currency', 'Currency') || masterField(project, 'currency', 'Currency') || 'USD';
          return sum;
        }, { approved: 0, notApproved: 0, allocated: 0, notAllocated: 0, currency: masterField(project, 'currency', 'Currency') || 'USD' });
        const spent = masterRows(pack.actuals).filter(row => masterAnyDate(row, ['costDate', 'CostDate', 'createdAt', 'CreatedAt'], from, to)).reduce((sum, row) => sum + masterMoney(masterField(row, 'amount', 'Amount')), 0)
          + masterRows(pack.purchases).filter(row => masterAnyDate(row, ['purchaseDate', 'PurchaseDate', 'createdAt', 'CreatedAt'], from, to)).reduce((sum, row) => sum + masterMoney(masterField(row, 'amount', 'Amount')), 0);
        const hasActivity = budgetRows.length > mark.budget || drawingRows.length > mark.drawing || boqRows.length > mark.boq || milestoneRows.length > mark.milestone || taskRows.length > mark.task || costRows.length > mark.cost || issueRows.length > mark.issue || dailyRows.length > mark.daily || inventoryRows.length > mark.inventory;
        if (overlaps || hasActivity || (!from && !to)) {
          overviewRows.push([resort, projectName, code, masterField(project, 'status', 'Status'), masterDateText(masterField(project, 'startDate', 'StartDate')), masterDateText(masterField(project, 'endDate', 'EndDate')), project.ownerName || project.OwnerName || project.owner?.fullName || project.Owner?.FullName || '', runningTasks.length, datedMilestones.filter(row => !masterFinished(row)).length, budgetTotals.approved, budgetTotals.notApproved, projectTaskCount, projectIssueCount]);
          runningBlocks.push({
            resort, projectName, code, status: masterField(project, 'status', 'Status'),
            currency: budgetTotals.currency,
            approved: budgetTotals.approved,
            notApproved: budgetTotals.notApproved,
            allocated: budgetTotals.allocated,
            notAllocated: budgetTotals.notAllocated,
            spent,
            notSpent: Math.max(0, budgetTotals.approved - spent),
            tasks: runningTasks.map(({ task, level, parent }) => [levelNameRunning[Math.min(level, 3)], masterField(task, 'title', 'Title'), parent, masterField(task, 'assignedToName', 'AssignedToName') || task.assignedTo?.fullName || task.AssignedTo?.FullName || '', masterField(task, 'status', 'Status') || 'Not started', Number(masterField(task, 'completionPercent', 'CompletionPercent') || 0), masterDateText(masterField(task, 'dueDate', 'DueDate'))]),
            milestones: datedMilestones.map(row => [masterField(row, 'name', 'Name'), masterField(row, 'status', 'Status') || 'Not started', masterFinished(row) ? 'Done' : 'Open', Number(masterField(row, 'completionPercent', 'CompletionPercent') || 0), masterDateText(masterField(row, 'dueDate', 'DueDate'))]),
            budgets: datedBudgets.map(row => {
              const parts = masterBudgetParts(row);
              return [masterField(row, 'name', 'Name'), parts.status, parts.approved, parts.notApproved, parts.allocated, parts.notAllocated];
            })
          });
          const projectInventory = inventoryRows.slice(mark.inventory);
          closureRows.push([resort, projectName, code, masterField(project, 'status', 'Status'), /closed|complete/i.test(String(masterField(project, 'status', 'Status'))) ? 'Closed' : 'Open', projectInventory.length, projectInventory.reduce((sum, row) => sum + Number(row[4] || 0), 0)]);
        }
      });
      const sheetDefs = [
        ['overview', 'Overview', ['Resort', 'Project', 'Code', 'Status', 'Start', 'End', 'Owner', 'Tasks running', 'Milestones open', 'Approved', 'Not approved', 'Tasks in range', 'Risk/Issue in range'], overviewRows],
        ['budget', 'Budget', ['Resort', 'Project', 'Code', 'Budget', 'Status', 'Approved', 'Not approved', 'Allocated', 'Not allocated', 'Currency', 'Created'], budgetRows],
        ['milestones', 'Milestones', ['Resort', 'Project', 'Code', 'Milestone', 'Status', 'Start', 'Due', 'Progress %'], milestoneRows],
        ['tasks', 'Tasks', ['Resort', 'Project', 'Code', 'Level', 'Title', 'Parent', 'Assigned to', 'Start', 'End', 'Status', 'Progress %'], taskRows],
        ['costs', 'Costs', ['Resort', 'Project', 'Code', 'Type', 'Amount', 'Date', 'Vendor', 'Remarks'], costRows],
        ['issues', 'Risk-Issue', ['Resort', 'Project', 'Code', 'Log type', 'Title', 'Status', 'Priority', 'Impact', 'Where', 'When'], issueRows],
        ['daily', 'Daily Reports', ['Resort', 'Project', 'Code', 'Date', 'Task', 'Sub-task', 'Status', 'Progress %', 'Remarks'], dailyRows],
        ['inventory', 'Inventory', ['Resort', 'Project', 'Code', 'Item', 'Quantity', 'Remarks', 'Updated'], inventoryRows],
        ['closure', 'Project Closure', ['Resort', 'Project', 'Code', 'Project status', 'Closure', 'Inventory records', 'Leftover quantity'], closureRows]
      ].filter(([id]) => sections.has(id)).map(([, name, headers, rows]) => ({ name, headers, rows }));
      if (sections.has('running')) {
        const runningRows = [];
        runningBlocks.forEach(block => {
          runningRows.push([block.resort, block.projectName, block.code, 'Project', block.status, '', '', '', '', block.approved, block.notApproved, block.allocated, block.notAllocated, block.spent, block.notSpent, block.currency]);
          block.tasks.forEach(row => runningRows.push([block.resort, block.projectName, block.code, 'Task running', row[4], row[0], row[1], row[3], row[6], '', '', '', '', '', '', '']));
          block.milestones.forEach(row => runningRows.push([block.resort, block.projectName, block.code, 'Milestone', row[1], row[2], row[0], '', row[4], '', '', '', '', '', '', '']));
          block.budgets.forEach(row => runningRows.push([block.resort, block.projectName, block.code, 'Budget', row[1], '', row[0], '', '', row[2], row[3], row[4], row[5], '', '', block.currency]));
          if (!block.tasks.length && !block.milestones.length && !block.budgets.length) runningRows.push([block.resort, block.projectName, block.code, 'Note', 'Nothing open in this date range', '', '', '', '', block.approved, block.notApproved, '', '', '', '', block.currency]);
        });
        sheetDefs.unshift({
          name: 'What is running',
          headers: ['Resort', 'Project', 'Code', 'Section', 'Status', 'Level', 'Item', 'Assigned to', 'Due', 'Approved', 'Not approved', 'Allocated', 'Not allocated', 'Spent', 'Not spent', 'Currency'],
          rows: runningRows
        });
      }
      const resortLabel = selectedResorts.length ? selectedResorts.map(id => resortName.get(id) || `Resort ${id}`).join(', ') : 'All resorts';
      const periodLabel = `${fromText || 'Beginning'} to ${toText || 'Today'}`;
      window._wtMasterReport = { sheets: sheetDefs, blocks: runningBlocks, resortLabel, periodLabel, generatedAt: new Date().toLocaleString() };
      if (!window._wtMasterFilter || !sheetDefs.some(sheet => sheet.name === window._wtMasterFilter.tab)) {
        window._wtMasterFilter = { tab: sheetDefs[0]?.name || '', values: window._wtMasterFilter?.values || {} };
      }
      status.textContent = '';
      renderMasterReportView();
      showToast('Master report ready.');
    } catch (error) {
      status.textContent = '';
      result.innerHTML = `<p style="color:var(--danger,#b91c1c)">Could not build the master report: ${esc(error.message || 'Request failed')}</p>`;
    }
  }

  function masterFilterState() {
    if (!window._wtMasterFilter) window._wtMasterFilter = { tab: '', values: {} };
    return window._wtMasterFilter;
  }

  function masterTabFilters(sheet) {
    const columnOf = header => sheet.headers.findIndex(name => name === header);
    const select = (id, label, header) => {
      const column = columnOf(header);
      return column < 0 ? null : { id, label, type: 'select', column };
    };
    const date = (id, label, header) => {
      const column = columnOf(header);
      return column < 0 ? null : { id, label, type: 'date', column };
    };
    const specific = {
      'What is running': [select('section', 'Section', 'Section'), select('status', 'Status', 'Status'), select('assigned', 'Assigned to', 'Assigned to'), date('due', 'Due date', 'Due')],
      'Overview': [select('status', 'Status', 'Status'), select('owner', 'Owner', 'Owner')],
      'Budget': [select('status', 'Status', 'Status')],
      'Milestones': [select('status', 'Status', 'Status'), date('due', 'Due date', 'Due')],
      'Tasks': [select('level', 'Level', 'Level'), select('status', 'Status', 'Status'), select('assigned', 'Assigned to', 'Assigned to'), date('end', 'End date', 'End')],
      'Costs': [select('type', 'Type', 'Type'), date('date', 'Date', 'Date')],
      'Risk-Issue': [select('log', 'Log type', 'Log type'), select('status', 'Status', 'Status'), select('priority', 'Priority', 'Priority'), date('when', 'When', 'When')],
      'Daily Reports': [select('status', 'Status', 'Status'), date('date', 'Date', 'Date')],
      'Inventory': [date('updated', 'Updated', 'Updated')],
      'Project Closure': [select('status', 'Project status', 'Project status'), select('closure', 'Closure', 'Closure')]
    };
    const sorts = {
      'What is running': [['Due date, soonest', 'Due', 'asc'], ['Due date, latest', 'Due', 'desc'], ['Status', 'Status', 'asc'], ['Project', 'Project', 'asc']],
      'Overview': [['Start date', 'Start', 'asc'], ['End date', 'End', 'asc'], ['Project', 'Project', 'asc']],
      'Budget': [['Approved, highest', 'Approved', 'desc'], ['Approved, lowest', 'Approved', 'asc'], ['Status', 'Status', 'asc']],
      'Drawing Upload': [['Uploaded, newest', 'Uploaded', 'desc'], ['Uploaded, oldest', 'Uploaded', 'asc']],
      'BOQ': [['Title', 'Title', 'asc'], ['Lines, most', 'Lines', 'desc']],
      'Milestones': [['Due date, soonest', 'Due', 'asc'], ['Progress, highest', 'Progress %', 'desc'], ['Status', 'Status', 'asc']],
      'Tasks': [['End date, soonest', 'End', 'asc'], ['End date, latest', 'End', 'desc'], ['Progress, highest', 'Progress %', 'desc'], ['Status', 'Status', 'asc']],
      'Costs': [['Date, newest', 'Date', 'desc'], ['Amount, highest', 'Amount', 'desc']],
      'Risk-Issue': [['When, newest', 'When', 'desc'], ['When, oldest', 'When', 'asc'], ['Status', 'Status', 'asc']],
      'Daily Reports': [['Date, newest', 'Date', 'desc'], ['Date, oldest', 'Date', 'asc'], ['Progress, highest', 'Progress %', 'desc']],
      'Inventory': [['Quantity, highest', 'Quantity', 'desc'], ['Item', 'Item', 'asc']],
      'Project Closure': [['Project', 'Project', 'asc'], ['Leftover quantity', 'Leftover quantity', 'desc']]
    };
    return {
      fields: [select('resort', 'Resort', 'Resort'), select('project', 'Project', 'Project'), ...((specific[sheet.name] || []).filter(Boolean))].filter(Boolean),
      sorts: (sorts[sheet.name] || [['Project', 'Project', 'asc']]).filter(([, header]) => columnOf(header) >= 0)
    };
  }

  function masterBudgetRange() {
    const values = masterFilterState().values;
    const parse = value => {
      if (value == null || String(value).trim() === '') return null;
      const number = Number(String(value).replace(/,/g, ''));
      return Number.isFinite(number) ? number : null;
    };
    const from = parse(values['Budget:amountFrom']);
    const to = parse(values['Budget:amountTo']);
    if (from == null && to == null) return null;
    return { from, to };
  }

  function masterAmountInRange(amount, range) {
    if (!range) return true;
    if (!Number.isFinite(amount)) return false;
    if (range.from != null && amount < range.from) return false;
    if (range.to != null && amount > range.to) return false;
    return true;
  }

  function masterProjectBudgetTotals() {
    const totals = new Map();
    const report = window._wtMasterReport;
    const blocks = report?.blocks || [];
    if (blocks.length) {
      blocks.forEach(block => {
        const key = String(block.projectName || '').trim().toLowerCase();
        if (key) totals.set(key, Number(block.approved) || 0);
      });
      return totals;
    }
    const add = (name, amount) => {
      const key = String(name || '').trim().toLowerCase();
      const number = Number(String(amount ?? '').replace(/,/g, ''));
      if (!key || !Number.isFinite(number)) return;
      totals.set(key, (totals.get(key) || 0) + number);
    };
    const budget = report?.sheets?.find(sheet => sheet.name === 'Budget');
    const overview = budget || report?.sheets?.find(sheet => sheet.name === 'Overview');
    if (overview) {
      const projectIndex = overview.headers.indexOf('Project');
      const amountIndex = overview.headers.indexOf('Approved');
      if (projectIndex >= 0 && amountIndex >= 0) overview.rows.forEach(row => add(row[projectIndex], row[amountIndex]));
    }
    return totals;
  }

  function masterChoiceMatch(chosen, actual) {
    if (chosen == null || chosen === '' || chosen === 'all') return true;
    const compact = text => String(text ?? '').toLowerCase().replace(/[\s_-]/g, '');
    const list = Array.isArray(chosen) ? chosen : [chosen];
    if (!list.length) return false;
    const cell = compact(actual);
    return list.some(item => compact(item) === cell);
  }

  function masterFilteredRows(sheet) {
    const spec = masterTabFilters(sheet);
    const values = masterFilterState().values;
    const prefix = sheet.name + ':';
    const budgetRange = masterBudgetRange();
    const budgetTotals = budgetRange ? masterProjectBudgetTotals() : null;
    const projectIndex = sheet.headers.indexOf('Project');
    let rows = sheet.rows.filter(row => {
      if (budgetRange && projectIndex >= 0 && budgetTotals.size && !masterAmountInRange(budgetTotals.get(String(row[projectIndex] || '').trim().toLowerCase()), budgetRange)) return false;
      const search = String(values[prefix + 'search'] || '').trim().toLowerCase();
      if (search && !row.some(cell => String(cell ?? '').toLowerCase().includes(search))) return false;
      return spec.fields.every(field => {
        if (field.type === 'select') return masterChoiceMatch(values[prefix + field.id], row[field.column]);
        if (field.type === 'date') {
          const from = masterDay(values[prefix + field.id + 'From']);
          const to = masterDay(values[prefix + field.id + 'To']);
          if (from && to && from > to) return true;
          if (!from && !to) return true;
          return masterInRange(row[field.column], from, to);
        }
        return true;
      });
    });
    const [header, dir] = String(values[prefix + 'sort'] || '').split('|');
    const index = sheet.headers.indexOf(header);
    if (index >= 0) {
      rows = rows.slice().sort((left, right) => {
        const a = left[index];
        const b = right[index];
        const an = Number(a);
        const bn = Number(b);
        const cmp = a !== '' && b !== '' && Number.isFinite(an) && Number.isFinite(bn)
          ? an - bn
          : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true });
        return dir === 'desc' ? -cmp : cmp;
      });
    }
    return rows;
  }

  function masterActiveFilterCount(sheet) {
    const values = masterFilterState().values;
    const prefix = sheet.name + ':';
    return Object.entries(values).filter(([key, value]) => key.startsWith(prefix) && value && value !== 'all').length;
  }

  function renderMasterReportView() {
    const report = window._wtMasterReport;
    const result = $('#masterReportResult');
    if (!report || !result) return;
    const state = masterFilterState();
    const active = report.sheets.find(sheet => sheet.name === state.tab) || report.sheets[0];
    if (!active) { result.innerHTML = '<p>No sections were selected.</p>'; return; }
    state.tab = active.name;
    const rows = masterFilteredRows(active);
    const visible = { ...active, rows };
    const filterCount = masterActiveFilterCount(active);
    const taskCount = (report.sheets.find(sheet => sheet.name === 'Tasks')?.rows || []).length;
    const issueSheet = report.sheets.find(sheet => sheet.name === 'Risk-Issue');
    const issueCount = issueSheet?.rows.length || 0;
    const openIssues = (issueSheet?.rows || []).filter(row => !/closed|resolved/i.test(String(row[issueSheet.headers.indexOf('Status')] || ''))).length;
    const running = report.blocks || [];
    result.innerHTML = `<div id="masterReportPrint">
        <div class="master-cover">
          <h2>Master Report</h2>
          <p>${esc(report.resortLabel)} · ${esc(report.periodLabel)}</p>
          <p style="margin-top:4px">Generated ${esc(report.generatedAt)} · ${esc(active.name)} · ${rows.length} of ${active.rows.length} row(s)</p>
          <div class="master-kpis">
            <div class="master-kpi"><b>${running.length}</b><span>Projects</span></div>
            <div class="master-kpi"><b>${taskCount}</b><span>Tasks</span></div>
            <div class="master-kpi"><b>${issueCount}</b><span>Risk / Issue</span></div>
            <div class="master-kpi"><b>${openIssues}</b><span>Still open</span></div>
            <div class="master-kpi"><b>${running.reduce((sum, block) => sum + block.tasks.length, 0)}</b><span>Tasks running</span></div>
            <div class="master-kpi"><b>${running.reduce((sum, block) => sum + block.approved, 0).toLocaleString('en-US')}</b><span>Approved</span></div>
            <div class="master-kpi"><b>${running.reduce((sum, block) => sum + block.notApproved, 0).toLocaleString('en-US')}</b><span>Not approved</span></div>
          </div>
        </div>
        <div class="master-actions">
          <div class="report-tabs">${report.sheets.map(sheet => `<button type="button" class="report-tab${sheet.name === active.name ? ' active' : ''}" onclick="WTPages.showMasterTab(${JSON.stringify(sheet.name).replace(/"/g, '&quot;')})">${esc(sheet.name)}</button>`).join('')}</div>
          <button type="button" class="btn" onclick="WTPages.openMasterFilter()"><i class="fa-solid fa-filter"></i> Filter${filterCount ? ` (${filterCount})` : ''}</button>
          ${canUseMasterReport() ? `<button type="button" class="btn primary" onclick="WTPages.downloadMasterReport()"><i class="fa-solid fa-file-excel"></i> Download Excel</button><button type="button" class="btn" onclick="WTPages.printMasterReport()"><i class="fa-solid fa-print"></i> Print / PDF</button>` : ''}
        </div>
        ${active.name === 'What is running' ? running.filter(block => {
          const values = state.values;
          if (!masterChoiceMatch(values['What is running:resort'], block.resort)) return false;
          if (!masterChoiceMatch(values['What is running:project'], block.projectName)) return false;
          if (!masterChoiceMatch(values['What is running:status'], block.status)) return false;
          const budgetRange = masterBudgetRange();
          const budgetTotals = budgetRange ? masterProjectBudgetTotals() : null;
          if (budgetRange && budgetTotals?.size && !masterAmountInRange(budgetTotals.get(String(block.projectName || '').trim().toLowerCase()), budgetRange)) return false;
          return true;
        }).map(block => `<article class="master-project">
          <header><div><h3>${esc(block.projectName)}${block.code ? ` · ${esc(block.code)}` : ''}</h3><div class="card-subtitle">${esc(block.resort || 'Resort')} · ${esc(block.status || 'Draft')}</div></div></header>
          <div class="master-mini">
            <span><b>${block.tasks.length}</b>Tasks running</span>
            <span><b>${block.milestones.filter(row => row[2] === 'Open').length}</b>Milestones open</span>
            <span><b>${esc(block.currency)} ${Number(block.approved).toLocaleString('en-US')}</b>Approved</span>
            <span><b>${esc(block.currency)} ${Number(block.notApproved).toLocaleString('en-US')}</b>Not approved</span>
            <span><b>${esc(block.currency)} ${Number(block.notAllocated).toLocaleString('en-US')}</b>Not allocated</span>
            <span><b>${esc(block.currency)} ${Number(block.notSpent).toLocaleString('en-US')}</b>Not spent</span>
          </div>
          <h4>Tasks running</h4>
          ${masterSheetTable({ name: 'Tasks running', headers: ['Level', 'Task', 'Parent', 'Assigned to', 'Status', 'Progress %', 'Due'], rows: block.tasks }, true)}
          <h4>Milestones</h4>
          ${masterSheetTable({ name: 'Milestones', headers: ['Milestone', 'Status', 'Open / done', 'Progress %', 'Due'], rows: block.milestones }, true)}
          <h4>Budget — approved and not approved</h4>
          ${masterSheetTable({ name: 'Budget', headers: ['Budget', 'Status', 'Approved', 'Not approved', 'Allocated', 'Not allocated'], rows: block.budgets }, true)}
        </article>`).join('') : ''}
        ${masterSheetTable(visible)}
      </div>`;
  }

  function showMasterTab(name) {
    masterFilterState().tab = name;
    closeMasterFilter();
    renderMasterReportView();
  }

  function closeMasterFilter() {
    document.getElementById('masterFilterBackdrop')?.remove();
    document.getElementById('masterFilterDrawer')?.remove();
  }

  const REPORT_FILTER_TABS = [
    { name: 'What is running', date: 'due', fields: [
      { id: 'section', label: 'Section', options: ['Project', 'Task running', 'Milestone', 'Budget', 'Note'] },
      { id: 'status', label: 'Status', options: ['Draft', 'Active', 'Inactive', 'Not Started', 'In Progress', 'Delayed', 'Completed', 'Approved', 'Open'] },
      { id: 'assigned', label: 'Assigned to', source: 'users' }
    ]},
    { name: 'Overview', fields: [
      { id: 'status', label: 'Status', options: ['Draft', 'Active', 'Inactive', 'On Hold', 'Completed', 'Closed'] },
      { id: 'owner', label: 'Owner', source: 'users' }
    ]},
    { name: 'Budget', range: { id: 'amount', label: 'Price range' }, fields: [] },
    { name: 'Milestones', date: 'due', fields: [{ id: 'status', label: 'Status', options: ['Not Started', 'In Progress', 'Delayed', 'Completed'] }] },
    { name: 'Tasks', date: 'end', fields: [
      { id: 'level', label: 'Level', options: ['Task', 'Sub-task', 'Nested sub-task', 'Further nested task'] },
      { id: 'status', label: 'Status', options: ['Not Started', 'In Progress', 'Delayed', 'Completed'] },
      { id: 'assigned', label: 'Assigned to', source: 'users' }
    ]},
    { name: 'Costs', date: 'date', fields: [{ id: 'type', label: 'Type', options: ['Purchase', 'Actual'] }] },
    { name: 'Risk-Issue', date: 'when', fields: [
      { id: 'log', label: 'Log type', options: ['Risk', 'Issue'] },
      { id: 'status', label: 'Status', options: ['Open', 'In Progress', 'Resolved', 'Closed'] },
      { id: 'priority', label: 'Priority', options: ['Low', 'Medium', 'High', 'Critical'] }
    ]},
    { name: 'Daily Reports', date: 'date', fields: [{ id: 'status', label: 'Status', options: ['Not Started', 'In Progress', 'Delayed', 'Completed'] }] },
    { name: 'Inventory', date: 'updated', fields: [] },
    { name: 'Project Closure', fields: [
      { id: 'status', label: 'Project status', options: ['Draft', 'Active', 'Inactive', 'Completed', 'Closed'] },
      { id: 'closure', label: 'Closure', options: ['Open', 'Closed'] }
    ]}
  ];

  function reportFilterOptions(field, extra) {
    const seen = new Set([...(field.options || []), ...(extra || [])]);
    return [...seen].filter(Boolean);
  }

  function reportFilterChecks(kind, label, items, selected) {
    const chosen = selected == null || selected === '' || selected === 'all' ? null : (Array.isArray(selected) ? selected : [selected]);
    const rows = items.map(item => {
      const name = item.name || item;
      const resort = item.resort || '';
      const on = !chosen || chosen.includes(name);
      return `<label class="check-list-item mf-check-row" data-kind="${kind}" data-text="${esc(String(name).toLowerCase())}" data-resort="${esc(resort)}"><input type="checkbox" class="mf-check" data-kind="${kind}" value="${esc(name)}" ${on ? 'checked' : ''}><span>${esc(name)}${resort ? `<small>${esc(resort)}</small>` : ''}</span></label>`;
    }).join('');
    return `<div class="field mf-drop" data-kind="${kind}"><label>${esc(label)}</label>
      <button type="button" class="mf-drop-toggle" data-kind="${kind}" aria-expanded="false"><span class="mf-drop-label" data-kind="${kind}">All</span><i class="fa-solid fa-chevron-down"></i></button>
      <div class="mf-drop-panel" hidden>
        <input class="mf-check-search" data-kind="${kind}" type="text" placeholder="Search ${esc(label).toLowerCase()}">
        <label class="mf-check-all"><input type="checkbox" class="mf-check-all-box" data-kind="${kind}"> Select all</label>
        <div class="check-list mf-check-list">${rows || '<p class="card-subtitle">None available.</p>'}</div>
      </div>
    </div>`;
  }

  function bindReportFilterChecks(drawer) {
    const rowsOf = kind => [...drawer.querySelectorAll(`.mf-check-row[data-kind="${kind}"]`)];
    const syncSelectAll = kind => {
      const boxes = [...drawer.querySelectorAll(`.mf-check[data-kind="${kind}"]`)];
      const picked = boxes.filter(box => box.checked).map(box => box.value);
      const all = drawer.querySelector(`.mf-check-all-box[data-kind="${kind}"]`);
      if (all) {
        all.checked = boxes.length > 0 && picked.length === boxes.length;
        all.indeterminate = picked.length > 0 && picked.length < boxes.length;
      }
      const label = drawer.querySelector(`.mf-drop-label[data-kind="${kind}"]`);
      if (!label) return;
      if (!boxes.length) label.textContent = 'None available';
      else if (!picked.length) label.textContent = 'None';
      else if (picked.length === boxes.length) label.textContent = 'All';
      else if (picked.length <= 2) label.textContent = picked.join(', ');
      else label.textContent = `${picked.length} selected`;
    };
    const visibleRows = kind => rowsOf(kind).filter(row => !row.classList.contains('mf-search-hidden') && !row.classList.contains('mf-resort-hidden'));
    const syncProjects = () => {
      const resortBoxes = [...drawer.querySelectorAll('.mf-check[data-kind="resort"]')];
      const picked = resortBoxes.filter(box => box.checked).map(box => box.value);
      const allResorts = !resortBoxes.length || picked.length === resortBoxes.length;
      rowsOf('project').forEach(row => {
        const resort = row.dataset.resort || '';
        row.classList.toggle('mf-resort-hidden', !allResorts && Boolean(resort) && !picked.includes(resort));
      });
    };
    drawer.querySelectorAll('.mf-check-search').forEach(input => {
      input.addEventListener('input', () => {
        const query = input.value.trim().toLowerCase();
        rowsOf(input.dataset.kind).forEach(row => row.classList.toggle('mf-search-hidden', Boolean(query) && !String(row.dataset.text || '').includes(query)));
      });
    });
    drawer.querySelectorAll('.mf-check-all-box').forEach(box => {
      box.addEventListener('change', () => {
        visibleRows(box.dataset.kind).forEach(row => {
          const input = row.querySelector('.mf-check');
          if (input) input.checked = box.checked;
        });
        if (box.dataset.kind === 'resort') syncProjects();
        syncSelectAll(box.dataset.kind);
        if (box.dataset.kind === 'resort') syncSelectAll('project');
      });
    });
    drawer.querySelectorAll('.mf-check').forEach(input => {
      input.addEventListener('change', () => {
        if (input.dataset.kind === 'resort') syncProjects();
        syncSelectAll(input.dataset.kind);
      });
    });
    const closeDrops = except => {
      drawer.querySelectorAll('.mf-drop').forEach(drop => {
        if (drop === except) return;
        const panel = drop.querySelector('.mf-drop-panel');
        const toggle = drop.querySelector('.mf-drop-toggle');
        if (panel) panel.hidden = true;
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
      });
    };
    drawer.querySelectorAll('.mf-drop-toggle').forEach(button => {
      button.addEventListener('click', () => {
        const drop = button.closest('.mf-drop');
        const panel = drop?.querySelector('.mf-drop-panel');
        const open = Boolean(panel?.hidden);
        closeDrops(open ? drop : null);
        if (panel) panel.hidden = !open;
        button.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) panel.querySelector('.mf-check-search')?.focus();
      });
    });
    drawer.addEventListener('click', event => {
      if (!event.target.closest('.mf-drop')) closeDrops(null);
    });
    syncProjects();
    syncSelectAll('resort');
    syncSelectAll('project');
  }

  async function openMasterFilter() {
    closeMasterFilter();
    const values = masterFilterState().values;
    const current = key => values[key] || '';
    let resorts = [];
    let projects = [];
    let users = [];
    try {
      [resorts, projects, users] = await Promise.all([
        WisetrackAPI.getResorts().catch(() => []),
        WisetrackAPI.getProjects().catch(() => []),
        WisetrackAPI.getUsers().catch(() => [])
      ]);
    } catch (_) { /* dropdowns still open with the fixed status values */ }
    const names = (...lists) => [...new Set(lists.flat().map(item => String(item || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const userNames = names((users || []).filter(user => (user.isActive ?? user.IsActive) !== false).map(user => user.fullName || user.FullName || user.name));
    const sheetValues = (sheetName, header) => {
      const sheet = window._wtMasterReport?.sheets?.find(item => item.name === sheetName);
      const index = sheet?.headers?.indexOf(header) ?? -1;
      return index < 0 ? [] : sheet.rows.map(row => row[index]);
    };
    const select = (id, label, options, selected) => `<div class="field"><label>${esc(label)}</label><select id="${id}"><option value="all">All</option>${options.map(item => `<option value="${esc(item)}" ${selected === item ? 'selected' : ''}>${esc(item)}</option>`).join('')}</select></div>`;
    const resortById = new Map((resorts || []).map(resort => [Number(resort.id ?? resort.Id), resort.name || resort.Name || '']));
    const resortItems = names((resorts || []).map(resort => resort.name || resort.Name), sheetValues('Overview', 'Resort'), sheetValues('What is running', 'Resort')).map(name => ({ name }));
    const projectSeen = new Set();
    const projectItems = [];
    const addProject = (name, resort) => {
      const clean = String(name || '').trim();
      if (!clean || projectSeen.has(clean.toLowerCase())) return;
      projectSeen.add(clean.toLowerCase());
      projectItems.push({ name: clean, resort: String(resort || '').trim() });
    };
    (projects || []).forEach(project => addProject(project.name || project.Name, resortById.get(Number(project.resortId ?? project.ResortId)) || ''));
    (window._wtMasterReport?.sheets || []).forEach(sheet => {
      const resortIndex = sheet.headers.indexOf('Resort');
      const projectIndex = sheet.headers.indexOf('Project');
      if (projectIndex < 0) return;
      sheet.rows.forEach(row => addProject(row[projectIndex], resortIndex >= 0 ? row[resortIndex] : ''));
    });
    projectItems.sort((left, right) => left.name.localeCompare(right.name));
    const tabMarkup = tab => {
      const slug = tab.name.replace(/\s/g, '-');
      const fields = tab.fields.map(field => select('mf-' + slug + '-' + field.id, field.label, reportFilterOptions(field, field.source === 'users' ? userNames.concat(sheetValues(tab.name, field.label === 'Owner' ? 'Owner' : 'Assigned to')) : sheetValues(tab.name, field.label)), current(tab.name + ':' + field.id))).join('');
      const range = tab.range ? `<div class="field"><label>${esc(tab.range.label)}</label><div class="mf-price-range"><div class="field"><label>From</label><input id="mf-${slug}-${tab.range.id}-from" type="number" min="0" step="0.01" placeholder="10000" value="${esc(current(tab.name + ':' + tab.range.id + 'From'))}"></div><div class="field"><label>To</label><input id="mf-${slug}-${tab.range.id}-to" type="number" min="0" step="0.01" placeholder="20000" value="${esc(current(tab.name + ':' + tab.range.id + 'To'))}"></div></div><small class="card-subtitle">Projects whose approved budget is inside this range.</small></div>` : '';
      const note = !fields && !range ? '<p class="card-subtitle">Uses the resort, project, search, and date range above.</p>' : '';
      return `<h4 class="report-filter-group">${esc(tab.name)}</h4>${fields}${range}${note}`;
    };
    const body = `
      ${reportFilterChecks('resort', 'Resort', resortItems, current('shared:resort'))}
      ${reportFilterChecks('project', 'Project', projectItems, current('shared:project'))}
      <div class="field"><label>Search</label><input id="mf-shared-search" value="${esc(current('shared:search'))}" placeholder="Search every tab"></div>
      <div class="field"><label>Date range</label><div class="form-grid"><div class="field"><label>From date</label><input id="mf-shared-from" type="date" value="${esc(current('shared:from'))}"></div><div class="field"><label>To date</label><input id="mf-shared-to" type="date" value="${esc(current('shared:to'))}"></div></div></div>
      ${REPORT_FILTER_TABS.map(tabMarkup).join('')}`;
    document.body.insertAdjacentHTML('beforeend', `<div class="report-filter-backdrop" id="masterFilterBackdrop" onclick="WTPages.closeMasterFilter()"></div>
      <aside class="report-filter-drawer" id="masterFilterDrawer" role="dialog" aria-label="Filter">
        <header><strong><i class="fa-solid fa-filter"></i> Filter</strong><button type="button" class="close-btn" onclick="WTPages.closeMasterFilter()" aria-label="Close">✕</button></header>
        <div class="report-filter-body">${body}</div>
        <footer><button type="button" class="btn" onclick="WTPages.resetMasterFilter()">Reset all</button><button type="button" class="btn primary" onclick="WTPages.applyMasterFilter()">Apply</button></footer>
      </aside>`);
    bindReportFilterChecks(document.getElementById('masterFilterDrawer'));
  }

  function applyMasterFilter() {
    const values = masterFilterState().values;
    const read = id => document.getElementById(id)?.value || '';
    const from = read('mf-shared-from');
    const to = read('mf-shared-to');
    const readChecks = kind => {
      const boxes = [...document.querySelectorAll(`#masterFilterDrawer .mf-check[data-kind="${kind}"]`)];
      const picked = boxes.filter(box => box.checked).map(box => box.value);
      if (!boxes.length || picked.length === boxes.length) return 'all';
      return picked;
    };
    const budgetFrom = read('mf-Budget-amount-from');
    const budgetTo = read('mf-Budget-amount-to');
    if (from && to && from > to) { showToast('The From date must be on or before the To date.', 'danger'); return; }
    if (budgetFrom !== '' && budgetTo !== '' && Number(budgetFrom) > Number(budgetTo)) { showToast('The budget From amount must be less than or equal to the To amount.', 'danger'); return; }
    values['shared:resort'] = readChecks('resort');
    values['shared:project'] = readChecks('project');
    values['shared:search'] = read('mf-shared-search').trim();
    values['shared:from'] = from;
    values['shared:to'] = to;
    REPORT_FILTER_TABS.forEach(tab => {
      values[tab.name + ':resort'] = values['shared:resort'];
      values[tab.name + ':project'] = values['shared:project'];
      values[tab.name + ':search'] = values['shared:search'];
      if (tab.date) {
        values[tab.name + ':' + tab.date + 'From'] = from;
        values[tab.name + ':' + tab.date + 'To'] = to;
      }
      tab.fields.forEach(field => {
        values[tab.name + ':' + field.id] = read('mf-' + tab.name.replace(/\s/g, '-') + '-' + field.id) || 'all';
      });
      if (tab.range) {
        const slug = tab.name.replace(/\s/g, '-');
        values[tab.name + ':' + tab.range.id + 'From'] = read(`mf-${slug}-${tab.range.id}-from`);
        values[tab.name + ':' + tab.range.id + 'To'] = read(`mf-${slug}-${tab.range.id}-to`);
      }
    });
    values['Budget:status'] = 'all';
    closeMasterFilter();
    if (window._wtMasterReport?.sheets?.length) renderMasterReportView();
    else showToast('Filters saved. Generate the report and every tab will use them.');
    const button = document.getElementById('reportFilterButton');
    if (button) button.innerHTML = `<i class="fa-solid fa-filter"></i> Filter${reportFilterCount() ? ` (${reportFilterCount()})` : ''}`;
  }

  function reportFilterCount() {
    const values = masterFilterState().values;
    const active = value => Array.isArray(value) ? value.length > 0 : Boolean(value) && value !== 'all';
    return Object.entries(values).filter(([key, value]) => key.startsWith('shared:') && active(value)).length
      + REPORT_FILTER_TABS.reduce((sum, tab) => sum + tab.fields.filter(field => active(values[tab.name + ':' + field.id])).length + (tab.range && (values[tab.name + ':' + tab.range.id + 'From'] || values[tab.name + ':' + tab.range.id + 'To']) ? 1 : 0), 0);
  }

  function resetMasterFilter() {
    masterFilterState().values = {};
    closeMasterFilter();
    if (window._wtMasterReport?.sheets?.length) renderMasterReportView();
    const button = document.getElementById('reportFilterButton');
    if (button) button.innerHTML = '<i class="fa-solid fa-filter"></i> Filter';
  }

  async function downloadMasterReport() {
    const report = window._wtMasterReport;
    if (!report?.sheets?.length) { showToast('Generate the master report first.', 'danger'); return; }
    if (!canUseMasterReport()) { showToast('You do not have access to the Master Report.', 'danger'); return; }
    if (!window.XLSX) await loadMilestoneImportScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const book = window.XLSX.utils.book_new();
    report.sheets.forEach(sheet => {
      const rows = masterFilteredRows(sheet);
      const worksheet = window.XLSX.utils.aoa_to_sheet([sheet.headers, ...rows]);
      worksheet['!cols'] = sheet.headers.map((header, index) => ({ wch: Math.min(42, Math.max(header.length + 2, ...rows.map(row => String(row[index] ?? '').length).concat([12]))) }));
      window.XLSX.utils.book_append_sheet(book, worksheet, sheet.name.slice(0, 31));
    });
    window.XLSX.writeFile(book, `WiseTrack-Master-Report.xlsx`);
    showToast('Excel downloaded.');
  }

  function printMasterReport() {
    if (!canUseMasterReport()) { showToast('You do not have access to the Master Report.', 'danger'); return; }
    const content = document.getElementById('masterReportPrint')?.innerHTML;
    if (!content) { showToast('Generate the master report first.', 'danger'); return; }
    const printWindow = window.open('', '_blank', 'width=1100,height=800');
    if (!printWindow) { showToast('Allow pop-ups to print or save the report as PDF.', 'danger'); return; }
    printWindow.document.write(`<!doctype html><html><head><title>Master Report</title><meta charset="utf-8"><style>
      body{font:13px "Segoe UI",Arial,sans-serif;color:#102033;margin:28px;background:#fff}
      h2{margin:0 0 6px;font-size:28px} h3{margin:0;padding:10px 12px;background:#123d67;color:#fff;font-size:14px}
      table{width:100%;border-collapse:collapse;margin-bottom:8px} th,td{border:1px solid #d7e0ea;padding:7px 8px;text-align:left;vertical-align:top}
      th{background:#f3f7fb;font-size:11px;letter-spacing:.04em;text-transform:uppercase}
      tr:nth-child(even) td{background:#f8fbfe} .master-cover{background:#0f2744;color:#fff;border-radius:12px;padding:22px;margin-bottom:16px}
      .master-cover p{color:rgba(255,255,255,.85)} .master-kpis{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
      .master-kpi{background:rgba(255,255,255,.12);border-radius:8px;padding:8px 12px;min-width:110px} .master-kpi b{display:block;font-size:20px}
      .master-sheet{border:1px solid #d7e0ea;border-radius:10px;overflow:hidden;margin:8px 16px 14px;page-break-inside:avoid}
      .master-project{border:1px solid #d7e0ea;border-radius:12px;margin-top:16px;overflow:hidden;page-break-inside:avoid}
      .master-project>header{padding:12px 16px;background:#f4f7fb} .master-project h3,.master-project h4{margin:12px 16px 6px}
      .master-mini{display:flex;flex-wrap:wrap;gap:8px;padding:8px 16px} .master-mini span{background:#eef4fb;border-radius:8px;padding:6px 10px} .master-mini b{display:block}
      button,.master-actions{display:none} @media print{body{margin:12mm}}
    </style></head><body>${content}</body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  }

  async function pageReports() {
    const el = root();
    const canViewReports = typeof wtCan !== 'function' || wtCan('Reports', 'view');
    const canCreateReports = typeof wtCan !== 'function' || wtCan('Reports', 'edit');
    const canExportReports = typeof wtCanAction !== 'function' || wtCanAction('Reports', 'export');
    el.innerHTML = pageHead('All Reports', '/api/reports',
      `<button class="btn" id="reportFilterButton" type="button" onclick="WTPages.openMasterFilter()"><i class="fa-solid fa-filter"></i> Filter</button>
       ${canUseMasterReport() ? `<button class="btn primary" onclick="WTPages.openMasterReport()"><i class="fa-solid fa-layer-group"></i> Master Report</button>` : ''}
       ${canExportReports ? `<button class="btn" onclick="openReportExportModal('portfolio')"><i class="fa-solid fa-sliders"></i> Custom Export & Send</button>` : ''}
       ${canViewReports ? `<button class="btn" onclick="WTPages.openMonthlyReport()"><i class="fa-solid fa-calendar-days"></i> Monthly Project Report</button>
       <button class="btn" onclick="WTPages.loadPortfolio()"><i class="fa-solid fa-chart-pie"></i> View Portfolio</button>
       <button class="btn" onclick="WTPages.loadComparable()">Comparable projects</button>` : ''}
       ${canCreateReports ? `<button class="btn primary" onclick="WTPages.openReportModal()">+ Report Config</button>` : ''}`)
      + tableWrap(['ID', 'Name', 'Type', 'Actions'], 'reportsBody')
      + `<div class="card" id="reportOut" style="margin-top:12px"><em>Open Master Report to choose resorts, a date range, and export every project section.</em></div>`;
    const filterButton = document.getElementById('reportFilterButton');
    if (filterButton && reportFilterCount()) filterButton.innerHTML = `<i class="fa-solid fa-filter"></i> Filter (${reportFilterCount()})`;
    try {
      const list = await WisetrackAPI.getReports();
      const rows = Array.isArray(list) ? list : (list?.items || list?.data || []);
      $('#reportsBody').innerHTML = rows.length ? rows.map(r => `
        <tr><td>${r.id}</td><td>${esc(r.name || r.title)}</td><td>${esc(r.reportType || r.type || '—')}</td>
        <td>${canExportReports ? `<button class="btn sm primary" onclick="openReportExportModal('${esc(r.reportType || 'portfolio').toLowerCase()}')">Export ➔</button>` : '—'}</td></tr>`
      ).join('') : emptyRow(4, 'No saved report configs');
    } catch (e) { $('#reportsBody').innerHTML = errRow(4, e); }
    if (canUseMasterReport() && location.hash === '#master') await openMasterReport();
  }

  async function openMonthlyReport() {
    const projects = await WisetrackAPI.getProjects();
    const selected = await selectedProjectId();
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    $('#reportOut').innerHTML = `<h3 class="card-title">Monthly Project Report</h3>
      <p class="card-subtitle">Generate a consistent report for one authorized project and calendar month.</p>
      <form onsubmit="WTPages.generateMonthlyReport(event)" class="form-grid" style="margin-top:12px">
        <div class="field"><label>Project *</label><select id="monthlyProject" required>${(projects || []).map(p => `<option value="${p.id}" ${String(p.id) === String(selected) ? 'selected' : ''}>${esc(p.name)}${p.code ? ` · ${esc(p.code)}` : ''}</option>`).join('')}</select></div>
        <div class="field"><label>Reporting month *</label><input id="monthlyPeriod" type="month" value="${month}" required></div>
        <div class="field full"><label>Decisions made during this month</label><textarea id="monthlyDecisions" rows="3" maxlength="5000" placeholder="Record key decisions, decision date, and owner (optional)"></textarea></div>
        <div class="field full"><button class="btn primary" type="submit">Generate Monthly Report</button></div>
      </form><div id="monthlyReportResult" style="margin-top:16px"></div>`;
    if (!projects?.length) $('#reportOut').innerHTML += '<p style="color:var(--text-muted)">No authorized projects are available.</p>';
  }

  async function generateMonthlyReport(event) {
    event?.preventDefault();
    const projectId = Number($('#monthlyProject')?.value);
    const period = $('#monthlyPeriod')?.value;
    const decisions = ($('#monthlyDecisions')?.value || '').trim();
    const result = $('#monthlyReportResult');
    if (!projectId || !/^\d{4}-\d{2}$/.test(period || '')) { showToast('Choose a project and reporting month.', 'danger'); return; }
    result.innerHTML = '<p style="color:var(--text-muted)">Generating report…</p>';
    const can = module => typeof wtCan !== 'function' || wtCan(module, 'view', projectId);
    try {
      const [project, milestones, tasks, exceptions, issues, budgets, purchases, actuals] = await Promise.all([
        WisetrackAPI.getProject(projectId),
        can('Milestones') ? WisetrackAPI.getMilestones(projectId).catch(() => []) : Promise.resolve([]),
        can('Tasks') ? WisetrackAPI.getTasks(projectId).catch(() => []) : Promise.resolve([]),
        can('Tasks') ? WisetrackAPI.getExceptions(projectId).catch(() => []) : Promise.resolve([]),
        can('Issues') ? WisetrackAPI.getIssues(projectId).catch(() => []) : Promise.resolve([]),
        can('Budgets') ? WisetrackAPI.getBudgets(projectId).catch(() => []) : Promise.resolve([]),
        can('Costs') ? WisetrackAPI.getPurchases(projectId).catch(() => []) : Promise.resolve([]),
        can('Costs') ? WisetrackAPI.getActuals(projectId).catch(() => []) : Promise.resolve([])
      ]);
      const asRows = value => Array.isArray(value) ? value : value?.items || value?.data || [];
      const ms = asRows(milestones), ts = asRows(tasks), issueRows = asRows(issues), riskRows = asRows(exceptions);
      const budgetRows = asRows(budgets), purchaseRows = asRows(purchases), actualRows = asRows(actuals);
      const [year, month] = period.split('-').map(Number);
      const start = new Date(year, month - 1, 1), end = new Date(year, month, 0, 23, 59, 59, 999);
      const inMonth = value => {
        if (!value) return false;
        const stamp = String(value);
        if (/^\d{4}-\d{2}/.test(stamp)) return stamp.slice(0, 7) === period;
        const d = new Date(value); return Number.isFinite(d.getTime()) && d >= start && d <= end;
      };
      const sum = (items, dateKeys) => items.filter(x => dateKeys.some(k => inMonth(x[k]))).reduce((n,x) => n + Number(x.amount ?? x.Amount ?? 0), 0);
      const monthlyPurchases = can('Costs') ? sum(purchaseRows, ['purchaseDate','PurchaseDate','date','Date']) : null;
      const monthlyActuals = can('Costs') ? sum(actualRows, ['costDate','CostDate','date','Date']) : null;
      const approvedBudget = can('Budgets') ? budgetRows.reduce((n,b) => n + Number(b.approvedAmount ?? b.ApprovedAmount ?? 0), 0) : null;
      const done = t => /complete|closed|done/i.test(String(t.status || t.Status || '')) || Number(t.completionPercent ?? t.CompletionPercent ?? 0) >= 100;
      const updatedThisMonth = ts.filter(t => inMonth(t.updatedAt || t.UpdatedAt || t.createdAt || t.CreatedAt));
      const averageProgress = ts.length ? Math.round(ts.reduce((n,t) => n + Number(t.completionPercent ?? t.CompletionPercent ?? 0), 0) / ts.length) : 0;
      const pending = ts.flatMap(t => [t, ...(t.subTasks || t.SubTasks || [])]).filter(t => !done(t)).sort((a,b) => new Date(a.dueDate || a.DueDate || '9999-12-31') - new Date(b.dueDate || b.DueDate || '9999-12-31'));
      const openIssues = issueRows.filter(i => !/closed|resolved/i.test(String(i.status || i.Status || '')));
      const currency = esc(project.currency || project.Currency || 'USD');
      const cash = value => `${currency} ${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
      const fmtDate = value => value ? wtFormatDate(value) : '—';
      const list = (items, empty) => items.length ? `<ul>${items.join('')}</ul>` : `<p style="color:var(--text-muted)">${empty}</p>`;
      const finance = can('Budgets') || can('Costs') ? `<p>${can('Budgets') ? `Approved budget: <b>${cash(approvedBudget)}</b>` : 'Approved budget hidden.'}</p>
          ${can('Costs') ? `<p>Purchases this month: <b>${cash(monthlyPurchases)}</b> · Actual costs this month: <b>${cash(monthlyActuals)}</b> · Total monthly spend: <b>${cash(monthlyPurchases + monthlyActuals)}</b></p>` : '<p>Monthly cost entries hidden.</p>'}` : '<p style="color:var(--text-muted)">Financial data hidden for your permissions.</p>';
      const reportHtml = `<div class="card" id="monthlyReportPrint" style="padding:20px">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div><h2 style="margin:0">Monthly Project Report</h2><p class="card-subtitle">${esc(project.name || project.Name)} · ${period}</p></div><button class="btn primary" onclick="WTPages.printMonthlyReport()">Print / Save PDF</button></div>
        <h3>Project Scope</h3><p>${esc(project.description || project.Description || 'No scope description recorded.')}</p><p><b>Project dates:</b> ${fmtDate(project.startDate || project.StartDate)} – ${fmtDate(project.endDate || project.EndDate)}</p>
        ${can('Tasks') ? `<h3>Progress</h3><p><b>Current completion:</b> ${averageProgress}% ? <b>Tasks updated/created this month:</b> ${updatedThisMonth.length} ? <b>Completed tasks:</b> ${ts.filter(done).length}/${ts.length}</p>` : ''}
        ${can('Milestones') ? `<h3>Milestones</h3>${list(ms.map(m => `<li><b>${esc(m.name || m.Name)}</b> ? ${esc(m.status || m.Status || 'Not started')} ? ${Number(m.completionPercent ?? m.CompletionPercent ?? 0)}% ? due ${fmtDate(m.dueDate || m.DueDate)}</li>`), 'No milestones recorded.')}` : ''}
        ${can('Budgets') || can('Costs') ? `<h3>Financials</h3>${finance}` : ''}
        ${can('Tasks') || can('Issues') ? `<h3>Task Alerts &amp; Issues</h3><p>Task alerts are generated automatically for overdue tasks or tasks without progress updates for 7 days.</p>${list([...(can('Tasks') ? riskRows.map(r => `<li>${esc(r.type || r.Type || 'Task alert')} ? ${esc(r.title || r.Title || r.message || r.Message || 'Task alert')}</li>`) : []), ...(can('Issues') ? openIssues.map(i => `<li>${i.isEscalated || i.IsEscalated ? '<b>Escalated ? </b>' : ''}${esc(i.title || i.Title || 'Open issue')} ? ${esc(i.status || i.Status || 'Open')}</li>`) : [])], 'No active task alerts or open issues.')}` : ''}
        <h3>Decisions</h3><p style="white-space:pre-wrap">${esc(decisions || 'No decisions recorded for this month.')}</p>
        ${can('Tasks') ? `<h3>Next Actions</h3>${list(pending.slice(0,20).map(t => `<li><b>${esc(t.title || t.Title || 'Task')}</b> ? ${esc(t.status || t.Status || 'Not started')} ? due ${fmtDate(t.dueDate || t.DueDate)}</li>`), 'No outstanding actions.')}` : ''}
        <hr><small>Generated ${wtFormatDateTime()} · Reporting period ${period}</small>
        </div>`;
      result.innerHTML = reportHtml;
      await WisetrackAPI.createReport({
        name: `Monthly Project Report · ${period}`,
        reportType: 'monthly',
        projectId,
        filterJson: JSON.stringify({ period, decisions }),
        selectedColumns: 'project,period,decisions',
        recipientUserIds: []
      });
      showToast('Monthly report generated and saved to report history.');
    } catch (error) {
      result.innerHTML = `<p style="color:var(--danger,#b91c1c)">Could not generate the report: ${esc(error.message || 'Request failed')}</p>`;
    }
  }

  function printMonthlyReport() {
    const content = $('#monthlyReportPrint')?.innerHTML;
    if (!content) return;
    const printWindow = window.open('', '_blank', 'width=1000,height=800');
    if (!printWindow) { showToast('Allow pop-ups to print or save the report as PDF.', 'danger'); return; }
    printWindow.document.write(`<!doctype html><html><head><title>Monthly Project Report</title><meta charset="utf-8"><style>body{font:14px Arial,sans-serif;color:#111827;margin:32px}h2{font-size:24px}h3{margin:20px 0 8px;border-bottom:1px solid #d1d5db;padding-bottom:5px}p,li{line-height:1.5}button{display:none}.card-subtitle{color:#6b7280}ul{padding-left:22px}@media print{body{margin:15mm}}</style></head><body>${content}</body></html>`);
    printWindow.document.close(); printWindow.focus(); printWindow.print();
  }

  async function loadPortfolio() {
    try {
      const p = await WisetrackAPI.getPortfolioReport();
      const projects = p?.projects || p?.Projects || (Array.isArray(p) ? p : []);
      if (!projects.length) {
        $('#reportOut').innerHTML = '<p style="color:var(--text-muted);margin:0">No portfolio projects found for your access.</p>';
        return;
      }
      const showMoney = typeof wtCanViewModule !== 'function' || wtCanViewModule('Budgets') || wtCanViewModule('Costs');
      $('#reportOut').innerHTML = `
        <h3 class="card-title" style="margin-bottom:10px">${showMoney ? 'Portfolio status (PMO / Finance)' : 'Portfolio status (execution view — financials hidden)'}</h3>
        <div class="table-wrap"><table class="table">
          <thead><tr>
            <th>Project</th><th>Status</th><th>Next Milestone</th><th>Schedule Risk</th>${showMoney ? '<th>Budget RAG</th>' : ''}<th>Open Issues</th>
          </tr></thead>
          <tbody>
            ${projects.map(row => {
              const rag = row.budgetRag || row.BudgetRag || 'Green';
              const risk = row.scheduleRisk || row.ScheduleRisk || '—';
              const ragCls = rag === 'Red' ? 'red' : rag === 'Amber' ? 'amber' : 'green';
              const riskCls = risk === 'High' ? 'red' : risk === 'Medium' ? 'amber' : 'green';
              return `<tr>
                <td><strong>${esc(row.name || row.Name)}</strong><small style="display:block;color:var(--text-muted)">#${row.projectId || row.ProjectId || ''}</small></td>
                <td><span class="badge blue">${esc(row.status || row.Status || '—')}</span></td>
                <td>${esc(row.nextMilestone || row.NextMilestone || '—')}</td>
                <td><span class="badge ${riskCls}">${esc(risk)}</span></td>
                ${showMoney ? `<td><span class="badge ${ragCls}">${esc(rag)}</span></td>` : ''}
                <td>${row.openIssues ?? row.OpenIssues ?? 0}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table></div>`;
      if (typeof initAllTables === 'function') setTimeout(() => initAllTables(), 150);
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function loadComparableWithFilters() {
    try {
      const [projects, types] = await Promise.all([WisetrackAPI.getProjects(), WisetrackAPI.getProjectTypes()]);
      const selected = await selectedProjectId();
      $('#reportOut').innerHTML = `
        <h3 class="card-title">Comparable project analysis</h3>
        <p class="card-subtitle">Filter completed projects by type, period, client, and scope. Financial columns follow project permissions.</p>
        <form onsubmit="WTPages.runComparable(event)" class="form-grid" style="margin-top:12px">
          <div class="field"><label>Reference project</label><select id="cmpProject"><option value="">None</option>${(projects || []).map(p => `<option value="${p.id}" ${Number(p.id) === Number(selected) ? 'selected' : ''}>${esc(p.name)} (${esc(p.status)})</option>`).join('')}</select></div>
          <div class="field"><label>Project type</label><select id="cmpType"><option value="">Any type</option>${(types || []).map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Completed from</label><input id="cmpFrom" type="date"></div>
          <div class="field"><label>Completed to</label><input id="cmpTo" type="date"></div>
          <div class="field"><label>Client</label><input id="cmpClient" placeholder="Search client"></div>
          <div class="field"><label>Scope keywords</label><input id="cmpScope" placeholder="Description or scope notes"></div>
          <div class="field full"><button class="btn primary" type="submit">Compare projects</button></div>
        </form>
        <div id="comparableResults" style="margin-top:16px">Loading comparable projects...</div>`;
      await runComparable();
    } catch (e) { showToast(e.message, 'danger'); }
  }

  async function runComparable(e) {
    e?.preventDefault();
    const filter = {
      projectId: Number($('#cmpProject')?.value) || null,
      projectType: $('#cmpType')?.value || null,
      fromDate: $('#cmpFrom')?.value || null,
      toDate: $('#cmpTo')?.value || null,
      client: $('#cmpClient')?.value.trim() || null,
      scope: $('#cmpScope')?.value.trim() || null
    };
    try {
      const rows = await WisetrackAPI.getComparableProjects(filter);
      const list = Array.isArray(rows) ? rows : [];
      const showBudget = typeof wtCanViewModule !== 'function' || wtCanViewModule('Budgets');
      const showCost = typeof wtCanViewModule !== 'function' || wtCanViewModule('Costs');
      $('#comparableResults').innerHTML = list.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>Project</th><th>Role</th><th>Type</th><th>Client</th><th>Scope</th><th>Variance lessons</th><th>Period</th>${showBudget ? '<th>Budget</th>' : ''}${showCost ? '<th>Purchase</th><th>Actual</th><th>Total Cost</th>' : ''}<th>Duration</th></tr></thead>
        <tbody>${list.map(r => `<tr><td><strong>${esc(r.name || r.Name)}</strong></td>
          <td><span class="badge ${(r.isReferenceProject || r.IsReferenceProject) ? 'blue' : 'green'}">${(r.isReferenceProject || r.IsReferenceProject) ? 'Reference' : 'Completed comparable'}</span></td>
          <td>${esc(r.projectType || r.ProjectType || '-')}</td><td>${esc(r.client || r.Client || '-')}</td>
          <td title="${esc(r.scope || r.Scope || '')}">${esc(r.scope || r.Scope || '-')}</td>
          <td>${(r.varianceExplanations || r.VarianceExplanations || []).map(v => `<div><b>${esc(v.varianceType || v.VarianceType)}:</b> ${esc(v.explanation || v.Explanation)}</div>`).join('') || '-'}</td>
          <td>${esc(r.startDate || r.StartDate || '-')} to ${esc(r.endDate || r.EndDate || '-')}</td>
          ${showBudget ? `<td>${esc(r.currency || 'USD')} ${Number(r.approvedBudget || r.ApprovedBudget || 0).toLocaleString('en-US')}</td>` : ''}
          ${showCost ? `<td>${esc(r.currency || 'USD')} ${Number(r.purchaseCost || r.PurchaseCost || 0).toLocaleString('en-US')}</td><td>${esc(r.currency || 'USD')} ${Number(r.actualCost || r.ActualCost || 0).toLocaleString('en-US')}</td><td>${esc(r.currency || 'USD')} ${Number(r.totalCost || r.TotalCost || 0).toLocaleString('en-US')}</td>` : ''}
          <td>${r.durationDays ?? r.DurationDays ?? '-'} days</td></tr>`).join('')}</tbody>
        </table></div>` : '<p>No completed projects match these filters.</p>';
    } catch (err) { $('#comparableResults').innerHTML = `<p style="color:#dc2626">${esc(err.message)}</p>`; }
  }

  async function loadComparable() {
    return loadComparableWithFilters();
  }
  function openReportModal() {
    openModal('Create Report Config', `
      <form onsubmit="WTPages.saveReport(event)">
        <div class="form-grid">
          <div class="field"><label>Name *</label><input id="rName" required></div>
          <div class="field"><label>Type</label><input id="rType" value="Portfolio"></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">Save</button></div>
      </form>`);
  }

  async function saveReport(e) {
    e.preventDefault();
    try {
      const report = await WisetrackAPI.createReport({ name: $('#rName').value.trim(), reportType: $('#rType').value.trim(), selectedColumns: 'project,status,progress,rag,milestones,issues,varianceReasons' });
      await WisetrackAPI.downloadReportCsv(report.id || report.Id);
      closeModal(); showToast('Saved'); await pageReports();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function downloadReport(id) {
    try { await WisetrackAPI.downloadReportCsv(id); showToast('Report CSV downloaded'); }
    catch (err) { showToast(err.message, 'danger'); }
  }

  // ---------- INVENTORY ----------
  async function pageInventory() {
    const el = root();
    const pid = await selectedProjectId();
    const canCreateInventory = !wtCan || wtCan('Inventory', 'edit', Number(pid));
    const canUpdateInventory = !wtCan || wtCan('Inventory', 'update', Number(pid));
    const headers = ['BOQ Version', 'Item Name', 'Unit', 'Purchase Price', 'Ordered QTY', 'Description', 'Image', 'Total Amount', 'Brand', 'Used QTY', 'Remaining QTY', 'Remark', 'Attachment', 'Action'];
    el.innerHTML = pageHead('Project Inventory', 'Inventory items come from the latest BOQ version.') +
      '<div class="card"><div class="table-wrap" style="overflow-x:auto"><table class="table"><thead><tr>' +
      headers.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody id="invBody"><tr><td colspan="14">Loading...</td></tr></tbody></table></div></div>';
    if (!pid) { $('#invBody').innerHTML = emptyRow(14, 'No project available.'); return; }
    try {
      const scopeIds = await projectScopeIds(pid);
      const batches = await Promise.all(scopeIds.map(id => Promise.all([
        WisetrackAPI.getBoqs(id), WisetrackAPI.getInventory(id).catch(() => []), WisetrackAPI.getInventoryFiles(id).catch(() => [])
      ])));
      const boqs = batches.flatMap(pair => pair[0] || []);
      const inventory = batches.flatMap(pair => pair[1] || []);
      const inventoryFiles = batches.flatMap(pair => pair[2] || []);
      const { currency } = await boqCurrencyInfo(pid);
      window.__inventoryRows = [];
      const lines = boqs.flatMap(boq => {
        const versions = boq.versions || boq.Versions || [];
        const latest = versions.slice().sort((a, b) => Number(b.versionNo || b.VersionNo || 0) - Number(a.versionNo || a.VersionNo || 0))[0];
        return (latest?.items || latest?.Items || []).map(line => ({
          ...line, _title: boq.title || boq.Title || 'BOQ',
          _version: latest.versionNo || latest.VersionNo
        }));
      });
      $('#invBody').innerHTML = lines.length ? lines.map(line => {
        const itemId = line.itemId ?? line.ItemId;
        const desc = line.description || line.Description || line.itemName || line.ItemName || '';
        const records = inventory.filter(i =>
          (itemId && String(i.itemId || i.ItemId) === String(itemId)) ||
          String(i.description || i.Description || '').trim().toLowerCase() === desc.trim().toLowerCase());
        const baselineQty = Number(line.quantity ?? line.Quantity ?? 0);
        const orderQty = Number((records[0] && (records[0].orderQuantity ?? records[0].OrderQuantity)) ?? baselineQty);
        // Used / remaining stay blank until the user records them with "Record remaining".
        const recorded = records.length > 0;
        const remaining = records.reduce((sum, i) => sum + Number(i.quantity ?? i.Quantity ?? 0), 0);
        const used = recorded ? Math.max(0, orderQty - remaining) : null;
        const itemName = line.itemName || line.ItemName || line.item?.name || line.Item?.Name || desc || '';
        const price = line.unitPrice ?? line.UnitPrice;
        const baselineAmount = line.amount ?? line.Amount ?? baselineQty * Number(price || 0);
        const amount = Number((records[0] && (records[0].totalAmount ?? records[0].TotalAmount)) ?? baselineAmount);
        const image = line.imageUrl || line.ImageUrl;
        const attachment = (records[0] && (records[0].attachmentPath || records[0].AttachmentPath)) || line.attachmentPath || line.AttachmentPath;
        const attachmentFile = inventoryFiles.find(file => (file.filePath || file.FilePath) === attachment);
        const cell = value => '<td>' + value + '</td>';
        return '<tr>' +
          cell(esc(line._title) + ' v' + esc(line._version)) +
          cell(esc(itemName || '—')) +
          cell(esc(line.unit || line.Unit || '—')) +
          cell(esc(boqMoney(price, currency))) + cell(orderQty) + cell(esc(desc || '—')) +
          cell(image ? '<a href="' + esc(image) + '" target="_blank" rel="noopener">View</a>' : '—') +
          cell(esc(boqMoney(amount, currency))) + cell(esc(line.brand || line.Brand || '—')) +
          cell(recorded ? used : '—') + cell(recorded ? '<strong>' + remaining + '</strong>' : '—') +
          cell(esc((records[0] && (records[0].remarks || records[0].Remarks)) || line.remarks || line.Remarks || '—')) +
          cell(attachment && attachmentFile ? '<button class="btn sm" onclick="WTPages.viewInventoryAttachment(' + Number(attachmentFile.id || attachmentFile.Id) + ')">' + esc((records[0] && (records[0].attachmentName || records[0].AttachmentName)) || line.attachmentName || line.AttachmentName || 'View attachment') + '</button>' : attachment ? esc((records[0] && (records[0].attachmentName || records[0].AttachmentName)) || line.attachmentName || line.AttachmentName || 'Attachment saved') : '—') +
          cell((records.length ? canUpdateInventory : canCreateInventory) ? (() => {
            const rowIndex = window.__inventoryRows.push([itemId || null, desc, (records[0] && (records[0].id || records[0].Id)) || null,
              (records[0] && (records[0].quantity ?? records[0].Quantity)) ?? '', (records[0] && (records[0].remarks || records[0].Remarks)) || '',
              attachment || '', (records[0] && (records[0].attachmentName || records[0].AttachmentName)) || '', orderQty, amount, recorded ? used : '', itemName]) - 1;
            return '<button class="btn sm" onclick="WTPages.openInventoryRow(' + rowIndex + ')">' + (records.length ? 'Edit' : 'Record remaining') + '</button>';
          })() : '—') +
          '</tr>';
      }).join('') : emptyRow(14, boqs.length ? 'No BOQ versions found for this project.' : 'No BOQ version items found.');
    } catch (e) { $('#invBody').innerHTML = errRow(14, e); }
  }
  async function pageClosure() {
    const el = root();
    const pid = await selectedProjectId();
    const canViewClosure = !wtCan || wtCan('Closure', 'view', Number(pid));
    const canUpdateClosure = !wtCan || wtCan('Closure', 'update', Number(pid));
    const canExportClosure = typeof wtCanAction !== 'function' || wtCanAction('Closure', 'export', Number(pid));
    el.innerHTML = pageHead('Project Closure', 'Complete the handover requirements before closing the selected project.',
      ` ${canExportClosure ? '<button class="btn" onclick="WTPages.generateHandoverReport()">Generate Handover Report</button>' : ''}
        ${canUpdateClosure ? '<button class="btn danger" onclick="WTPages.closeProject()">Close Project</button>' : ''}`)
      + `<div class="card" style="max-width:900px">
          <div class="card-header"><div><h3 class="card-title">Mandatory closure checklist</h3><div class="card-subtitle">Project closure is available to an authorized Project Manager.</div></div></div>
          <ol style="margin:8px 0 0;padding-left:22px;line-height:2;color:var(--text-main)">
            <li>Reconcile leftover items in <a href="inventory.html">Project Inventory</a>. If none remain, record that with quantity 0.</li>
            <li>Generate the handover report, complete it, and obtain the required signatures.</li>
            <li>Upload the signed Project Completion Report (PCR) using <b>Close Project</b>.</li>
          </ol>
        </div>`;
  }

  function openInventoryRow(index) {
    const args = window.__inventoryRows?.[Number(index)];
    if (args) openInventoryModal(...args);
  }

  async function openInventoryModal(itemId = null, description = '', inventoryId = null, quantity = '', remarks = '', attachmentPath = '', attachmentName = '', orderQuantity = '', totalAmount = '', usedQuantity = '', itemName = '') {
    const pid = await selectedProjectId();
    if (typeof wtCan === 'function' && !wtCan('Inventory', inventoryId ? 'update' : 'edit', Number(pid))) { showToast('You do not have permission for this action.', 'danger'); return; }
    const scopeIds = await projectScopeIds(pid).catch(() => [Number(pid)]);
    const boqBatches = await Promise.all(scopeIds.map(id => WisetrackAPI.getBoqs(id).catch(() => [])));
    const inventoryFiles = await WisetrackAPI.getInventoryFiles(pid).catch(() => []);
    const currentAttachmentFile = inventoryFiles.find(file => (file.filePath || file.FilePath) === attachmentPath);
    const itemChoices = new Map();
    boqBatches.flat().forEach(boq => {
      const versions = boq.versions || boq.Versions || [];
      const latest = versions.slice().sort((a, b) => Number(b.versionNo || b.VersionNo || 0) - Number(a.versionNo || a.VersionNo || 0))[0];
      (latest ? [latest] : []).forEach(version =>
      (version.items || version.Items || []).forEach(line => {
        const id = line.itemId ?? line.ItemId;
        const name = line.itemName || line.ItemName || line.item?.name || line.Item?.Name || line.description || line.Description;
        // BOQ lines that are not in Item Master (imported / custom) have no item id; key them by name so they can be chosen too.
        const key = id ? String(id) : name ? `name:${String(name).trim().toLowerCase()}` : '';
        if (key && name && !itemChoices.has(key)) itemChoices.set(key, { id: id || '', key, name, description: line.description || line.Description || name });
      })
      );
    });
    const itemOptions = [...itemChoices.values()].map(item => `<option value="${esc(item.key)}" data-item-id="${esc(item.id)}" data-description="${esc(item.description)}">${esc(item.name)}</option>`).join('');
    const modalTitle = inventoryId ? 'Update Inventory' : (itemId || itemName || description) ? 'Record Remaining' : 'Add Inventory';
    openModal(modalTitle, `
      <form onsubmit="WTPages.saveInventory(event)">
        <input type="hidden" id="invProj" value="${pid}">
        <input type="hidden" id="invItemId" value="${itemId || ''}">
        <input type="hidden" id="invName" value="${esc(description)}">
        <input type="hidden" id="invRecordId" value="${inventoryId || ''}">
        <input type="hidden" id="invAttachmentPath" value="${esc(attachmentPath)}">
        <input type="hidden" id="invAttachmentName" value="${esc(attachmentName)}">
        <p class="card-subtitle">Record all leftovers before closure. If none remain, enter “No leftover inventory” with quantity 0.</p>
        <div class="form-grid">
          <div class="field full" style="position:relative"><label>Item Name *</label><input id="invItemSearch" type="text" autocomplete="off" placeholder="Search or select an item" readonly><select id="invItemSelect" style="display:none"><option value="">-- Select item --</option>${itemOptions}</select><div id="invItemDropdown" style="display:none;position:absolute;z-index:20;top:100%;left:0;right:0;max-height:220px;overflow-y:auto;background:var(--surface,#fff);border:1px solid var(--border,#d1d5db);border-radius:8px;box-shadow:0 8px 20px rgba(0,0,0,.14)"></div></div>
          <div class="field"><label>Ordered QTY *</label><input id="invOrderQty" type="number" min="0" step="0.01" value="${orderQuantity}" readonly required></div>
          <div class="field"><label>Used QTY *</label><input id="invUsedQty" type="number" min="0" step="0.01" value="${usedQuantity ?? ''}" placeholder="Enter the quantity used" required></div>
          <div class="field"><label>Total Amount *</label><input id="invTotalAmount" type="number" min="0" step="0.01" value="${totalAmount}" readonly required></div>
          <div class="field"><label>Remark / Action</label><input id="invAct" value="${esc(remarks)}" placeholder="Transfer / Store"></div>
          <div class="field full"><label>Attachment</label><input id="invAttachment" type="file"><small id="invCurrentAttachment">${attachmentName ? `Current file: ${esc(attachmentName)}${currentAttachmentFile ? ` — <button type="button" class="btn sm" onclick="WTPages.viewInventoryAttachment(${Number(currentAttachmentFile.id || currentAttachmentFile.Id)})">View</button>` : ''}` : 'Optional file'}</small></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn primary" type="submit">${modalTitle}</button></div>
      </form>`);
    const itemSelect = $('#invItemSelect');
    const itemSearch = $('#invItemSearch');
    const itemDropdown = $('#invItemDropdown');
    if (itemId) itemSelect.value = String(itemId);
    const selectedItem = itemSelect.selectedOptions[0];
    if (selectedItem?.value) {
      itemSearch.value = selectedItem.textContent;
      $('#invName').value = selectedItem.dataset.description || selectedItem.textContent;
    } else if (itemName || description) {
      // BOQ line without an Item Master id: show its name as it appears in the BOQ.
      itemSearch.value = itemName || description;
      $('#invName').value = description || itemName;
    }
    const renderItemDropdown = (query = itemSearch.value) => {
      const search = query.trim().toLowerCase();
      const matches = [...itemSelect.options].slice(1).filter(option => option.textContent.toLowerCase().includes(search));
      itemDropdown.innerHTML = matches.length
        ? matches.map(option => `<button type="button" data-item-id="${esc(option.value)}" style="display:block;width:100%;padding:9px 12px;text-align:left;border:0;background:transparent;cursor:pointer">${esc(option.textContent)}</button>`).join('')
        : '<div style="padding:10px 12px;color:var(--text-muted)">No matching items</div>';
      itemDropdown.style.display = 'block';
    };
    itemSearch.addEventListener('focus', () => { if (!itemSearch.readOnly) renderItemDropdown(''); });
    itemSearch.addEventListener('input', () => {
      const selected = itemSelect.selectedOptions[0];
      if (selected?.value && itemSearch.value !== selected.textContent) {
        itemSelect.value = '';
        $('#invItemId').value = '';
        $('#invName').value = '';
      }
      renderItemDropdown();
    });
    itemSearch.addEventListener('blur', () => setTimeout(() => { itemDropdown.style.display = 'none'; }, 120));
    itemDropdown.addEventListener('mousedown', event => event.preventDefault());
    itemDropdown.addEventListener('click', event => {
      const optionButton = event.target.closest('[data-item-id]');
      if (!optionButton) return;
      itemSelect.value = optionButton.dataset.itemId;
      const selected = itemSelect.selectedOptions[0];
      $('#invItemId').value = selected.dataset.itemId || '';
      $('#invName').value = selected.dataset.description || selected.textContent;
      itemSearch.value = selected.textContent;
      itemDropdown.style.display = 'none';
    });
    itemSearch.addEventListener('keydown', event => {
      if (event.key === 'Escape') itemDropdown.style.display = 'none';
      if (event.key === 'Enter' && itemDropdown.querySelector('[data-item-id]')) {
        event.preventDefault(); itemDropdown.querySelector('[data-item-id]').click();
      }
    });
  }

  async function saveInventory(e) {
    e.preventDefault();
    try {
      let attachmentPath = $('#invAttachmentPath').value;
      let attachmentName = $('#invAttachmentName').value;
      const file = $('#invAttachment').files[0];
      const orderQuantity = Number($('#invOrderQty').value);
      const usedText = $('#invUsedQty').value.trim();
      const usedQuantity = Number(usedText);
      if (!$('#invName').value.trim()) { showToast('Select an item from the dropdown.', 'danger'); return; }
      if (usedText === '' || !Number.isFinite(usedQuantity) || usedQuantity < 0) { showToast('Enter the used quantity (0 or more).', 'danger'); return; }
      if (usedQuantity > orderQuantity) { showToast(`Used quantity cannot be more than the ordered quantity (${orderQuantity}).`, 'danger'); return; }
      if (file) {
        const uploaded = await WisetrackAPI.uploadFile(file, 'Inventory', Number($('#invProj').value));
        attachmentPath = uploaded.filePath || uploaded.FilePath;
        attachmentName = uploaded.fileName || uploaded.FileName || file.name;
      }
      const payload = {
        projectId: Number($('#invProj').value),
        itemId: Number($('#invItemId').value) || null,
        description: $('#invName').value.trim(),
        quantity: orderQuantity - usedQuantity,
        orderQuantity,
        totalAmount: Number($('#invTotalAmount').value),
        remarks: $('#invAct').value.trim(),
        attachmentPath, attachmentName
      };
      const recordId = Number($('#invRecordId').value);
      if (recordId) await WisetrackAPI.updateInventory(recordId, payload);
      else await WisetrackAPI.addInventory(payload);
      closeModal(); showToast('Saved'); await pageInventory();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  async function viewInventoryAttachment(fileId) {
    try { await WisetrackAPI.viewFileById(fileId); }
    catch (error) { showToast(error.message || 'Could not open inventory attachment.', 'danger'); }
  }

  // ---------- Completion report: latest progress photo of each task ----------
  const REPORT_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp)$/i;

  // Newest image uploaded against the task (task and sub-task progress updates both attach to the task).
  async function loadLatestTaskPhoto(task) {
    const files = await WisetrackAPI.getTaskFiles(task.id ?? task.Id).catch(() => []);
    const latest = (Array.isArray(files) ? files : [])
      .filter(file => String(file.contentType || file.ContentType || '').startsWith('image/') || REPORT_IMAGE_EXTENSIONS.test(file.fileName || file.FileName || ''))
      .sort((a, b) => new Date(b.uploadedAt || b.UploadedAt || 0) - new Date(a.uploadedAt || a.UploadedAt || 0))[0];
    if (!latest) return null;
    try {
      const { blob } = await WisetrackAPI.fetchFile(`/files/${latest.id ?? latest.Id}?inline=true`);
      const image = await reportImageToJpeg(blob);
      return image ? { ...image, fileName: latest.fileName || latest.FileName || 'photo', uploadedAt: latest.uploadedAt || latest.UploadedAt } : null;
    } catch (_) { return null; }
  }

  // Downscale to keep the report small and convert every format (PNG, WEBP, ...) to JPEG, which Word always renders.
  async function reportImageToJpeg(blob, maxSide = 900) {
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image could not be decoded.'));
        img.src = url;
      });
      const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), width: canvas.width, height: canvas.height };
    } catch (_) { return null; }
    finally { URL.revokeObjectURL(url); }
  }

  async function mapWithConcurrency(items, limit, worker) {
    const results = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) { const index = next++; results[index] = await worker(items[index], index); }
    }));
    return results;
  }

  function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  // Word opens MHTML (a "single file web page") saved as .doc and shows the embedded images,
  // which a plain HTML .doc with data: URIs does not do reliably.
  function buildMhtmlDocument(html, images) {
    const boundary = '----=_WisetrackReport_' + Date.now().toString(36);
    const wrap = base64 => base64.replace(/.{1,76}/g, '$&\r\n');
    const parts = [
      'MIME-Version: 1.0',
      `Content-Type: multipart/related; boundary="${boundary}"; type="text/html"`,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      'Content-Location: file:///C:/wisetrack-report/report.htm',
      '',
      wrap(utf8ToBase64(html))
    ];
    images.forEach(image => {
      parts.push(`--${boundary}`, 'Content-Type: image/jpeg', 'Content-Transfer-Encoding: base64', `Content-Location: file:///C:/wisetrack-report/${image.name}`, '', wrap(image.base64));
    });
    parts.push(`--${boundary}--`, '');
    return parts.join('\r\n');
  }

  async function generateHandoverReport() {
    const selectedId = await selectedProjectId();
    if (typeof wtCanAction === 'function' && !wtCanAction('Closure', 'export', Number(selectedId))) { showToast('You do not have permission to generate the handover report.', 'danger'); return; }
    const pid = await selectedProjectId();
    try {
      const project = await WisetrackAPI.getProject(Number(pid));
      const [tasks, milestones, issues, inventory] = await Promise.all([
        WisetrackAPI.getTasks(Number(pid)).catch(() => []),
        WisetrackAPI.getMilestones(Number(pid)).catch(() => []),
        WisetrackAPI.getIssues(Number(pid)).catch(() => []),
        WisetrackAPI.getInventory(Number(pid)).catch(() => [])
      ]);
      const accessible = (value) => Array.isArray(value) ? value : [];
      const taskRows = accessible(tasks), milestoneRows = accessible(milestones), issueRows = accessible(issues), inventoryRows = accessible(inventory);
      const openIssues = issueRows.filter(i => !/closed|resolved/i.test(i.status || ''));
      const doneTasks = taskRows.filter(t => /complete|closed/i.test(t.status || '') || Number(t.completionPercent || 0) >= 100).length;
      const htmlList = (items, empty) => items.length ? `<ul>${items.join('')}</ul>` : `<p>${empty}</p>`;
      const escDate = value => esc(value ? wtFormatDate(value) : '—');
      showToast(`Preparing report: loading the latest progress photo for ${taskRows.length} task(s)…`, 'info');
      const orderedTasks = taskRows.slice().sort((a, b) => Number(a.id ?? a.Id) - Number(b.id ?? b.Id));
      if (typeof wtApplyTaskDisplayCodes === 'function') wtApplyTaskDisplayCodes(orderedTasks);
      const photos = await mapWithConcurrency(orderedTasks, 4, task => loadLatestTaskPhoto(task));
      const embeddedImages = [];
      const milestoneName = new Map(milestoneRows.map(m => [Number(m.id ?? m.Id), m.name || m.Name]));
      const taskPhotoRows = orderedTasks.map((task, index) => {
        const photo = photos[index];
        let photoCell = '<span style="color:#64748b">No progress photo uploaded</span>';
        if (photo) {
          const name = `task-${Number(task.id ?? task.Id)}.jpg`;
          embeddedImages.push({ name, base64: photo.base64 });
          const width = Math.min(300, photo.width);
          const height = Math.round(photo.height * (width / photo.width));
          photoCell = `<img src="file:///C:/wisetrack-report/${name}" width="${width}" height="${height}" alt="${esc(photo.fileName)}"><br><span style="font-size:11px;color:#64748b">${esc(photo.fileName)} · uploaded ${esc(photo.uploadedAt ? wtFormatDateTime(photo.uploadedAt) : '—')}</span>`;
        }
        const code = typeof wtTaskCode === 'function' ? wtTaskCode(task) : (task.displayCode || '');
        return `<tr><td>${esc(code)}</td><td><b>${esc(task.title || task.Title)}</b><br><span style="font-size:11px;color:#64748b">Milestone: ${esc(milestoneName.get(Number(task.milestoneId ?? task.MilestoneId)) || '—')}</span></td><td>${esc(String(task.status || task.Status || '—').replace(/([a-z])([A-Z])/g, '$1 $2'))}</td><td>${Number(task.completionPercent ?? task.CompletionPercent ?? 0)}%</td><td>${photoCell}</td></tr>`;
      });
      const photoCount = photos.filter(Boolean).length;
      const reportHtml = `<!doctype html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><meta name="ProgId" content="Word.Document"><title>Project Completion & Handover Report</title><style>body{font:14px Arial,sans-serif;color:#111827;margin:32px;line-height:1.5}h1{color:#123d67;border-bottom:3px solid #123d67;padding-bottom:10px}h2{font-size:17px;color:#123d67;margin:22px 0 6px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #cbd5e1;padding:7px;text-align:left;vertical-align:top}th{background:#eff6ff}.signature{display:flex;gap:50px;margin-top:48px}.signature div{width:45%;border-top:1px solid #111;padding-top:6px}@media print{body{margin:15mm}}</style></head><body>
        <h1>Project Completion / Handover Report</h1><p><b>Project:</b> ${esc(project.name || project.Name)} · <b>Code:</b> ${esc(project.code || project.Code || '—')}</p>
        <p><b>Status:</b> ${esc(project.status || project.Status)} · <b>Project dates:</b> ${escDate(project.startDate || project.StartDate)} – ${escDate(project.endDate || project.EndDate)}</p>
        <h2>Project Summary & Scope</h2><p>${esc(project.description || project.Description || 'No scope description recorded.')}</p><p>${esc(project.profileNotes || project.ProfileNotes || '')}</p>
        <h2>Progress Summary</h2><p>${doneTasks} of ${taskRows.length} main tasks complete. Overall task completion: ${taskRows.length ? Math.round(taskRows.reduce((n,t) => n + Number(t.completionPercent || 0), 0) / taskRows.length) : 0}%.</p>
        <h2>Milestone Status</h2>${htmlList(milestoneRows.map(m => `<li>${esc(m.name || m.Name)} · ${esc(m.status || m.Status)} · ${Number(m.completionPercent || 0)}% · due ${escDate(m.dueDate || m.DueDate)}</li>`), 'No milestones recorded.')}
        <h2>Task Progress &amp; Latest Photos</h2><p>Latest progress photo uploaded for each task (${photoCount} of ${orderedTasks.length} tasks have a photo).</p>${taskPhotoRows.length ? `<table><thead><tr><th>ID</th><th>Task</th><th>Status</th><th>Progress</th><th>Latest progress photo</th></tr></thead><tbody>${taskPhotoRows.join('')}</tbody></table>` : '<p>No tasks recorded.</p>'}
        <h2>Open Issues / Risks</h2>${htmlList(openIssues.map(i => `<li>${esc(i.title || i.Title)} · ${esc(i.priority?.name || i.Priority?.Name || 'Priority not set')} · ${esc(i.impact || i.Impact || '')}</li>`), 'No open issues recorded.')}
        <h2>Leftover Inventory Reconciliation</h2>${inventoryRows.length ? `<table><thead><tr><th>Item</th><th>Quantity</th><th>Disposition / Remarks</th></tr></thead><tbody>${inventoryRows.map(i => `<tr><td>${esc(i.description || i.Description || i.item?.name || i.Item?.Name || '—')}</td><td>${Number(i.quantity ?? i.Quantity ?? 0)}</td><td>${esc(i.remarks || i.Remarks || '—')}</td></tr>`).join('')}</tbody></table>` : '<p>Inventory reconciliation has not been recorded.</p>'}
        <h2>Handover Notes / Outstanding Actions</h2><p>Record punch-list status, warranties, manuals, keys, training and any accepted outstanding action before signature.</p><p style="min-height:70px;border-bottom:1px solid #cbd5e1"></p>
        <div class="signature"><div>Project Manager signature / date</div><div>Client / receiving representative signature / date</div></div><p style="margin-top:30px;color:#64748b">Generated ${wtFormatDateTime()}. Review, complete notes, sign, and upload the signed copy before project closure.</p>
        </body></html>`;
      const reportBlob = new Blob([buildMhtmlDocument(reportHtml, embeddedImages)], { type: 'application/msword' });
      const reportUrl = URL.createObjectURL(reportBlob);
      const downloadLink = document.createElement('a');
      const safeProjectName = String(project.name || project.Name || 'project').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '');
      downloadLink.href = reportUrl;
      downloadLink.download = `${safeProjectName || 'project'}-handover-report.doc`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      setTimeout(() => URL.revokeObjectURL(reportUrl), 1000);
      showToast('Handover report downloaded as a Word document.', 'success');
    } catch (err) {
      showToast(`Could not generate handover report: ${err.message || 'Request failed'}`, 'danger');
    }
  }

  async function closeProject() {
    const pid = await selectedProjectId();
    if (typeof wtCan === 'function' && !wtCan('Closure', 'update', Number(pid))) { showToast('You do not have permission to close this project.', 'danger'); return; }
    openModal('Close project (PM only)', `
      <form onsubmit="WTPages.saveCloseProject(event)">
        <input type="hidden" id="clProj" value="${pid}">
        <p style="font-size:12.5px;color:var(--text-muted)">Leftover inventory must already be recorded. Signed Project Completion Report is mandatory.</p>
        <div class="form-grid">
          <div class="field full"><label>Signed PCR / handover certificate *</label><input id="clFile" type="file" required></div>
          <div class="field full"><label>Handover notes</label><textarea id="clNotes" placeholder="Punch list closed, warranties archived..."></textarea></div>
        </div>
        <div class="modalfoot" style="padding:0;margin-top:12px"><button class="btn danger" type="submit">Close project</button></div>
      </form>`);
  }

  async function saveCloseProject(e) {
    e.preventDefault();
    const pid = Number($('#clProj').value);
    const file = $('#clFile')?.files?.[0];
    if (!file) { showToast('Upload the signed completion report.', 'danger'); return; }
    try {
      const uploaded = await WisetrackAPI.uploadFile(file, 'Closure', pid);
      await WisetrackAPI.closeProject({
        projectId: pid,
        isMandatoryComplete: true,
        handoverNotes: ($('#clNotes')?.value || '').trim(),
        signedDocumentPath: uploaded.filePath || uploaded.FilePath
      });
      closeModal();
      showToast('Project closed');
      await pageClosure();
    } catch (err) { showToast(err.message, 'danger'); }
  }

  // ---------- AUDIT ----------
  async function pageAudit() {
    const el = root();
    el.innerHTML = pageHead('Audit Logs', '/api/audit') + tableWrap(['When', 'User', 'Action', 'Entity', 'Details'], 'auditBody');
    try {
      const logs = await WisetrackAPI.getAuditLogs(null, null, 500);
      const rows = Array.isArray(logs) ? logs : [];
      $('#auditBody').innerHTML = rows.length ? rows.map(l => `
        <tr>
          <td>${esc(l.createdAt || '—')}</td>
          <td>${esc(l.userName || l.userId || '—')}</td>
          <td>${esc(l.action || '—')}</td>
          <td>${esc(l.entityName || '—')} #${esc(l.entityId || '')}</td>
          <td>${esc(l.details || '—')}</td>
        </tr>`).join('') : emptyRow(5, 'No audit logs');
    } catch (e) { $('#auditBody').innerHTML = errRow(5, e); }
  }

  // ---------- SETTINGS / WORKFLOW ----------
  async function pageSettings() {
    const el = root();
    el.innerHTML = pageHead('Settings', 'Manage your profile and account security')
      + `<div class="card" style="margin-bottom:18px">
          <h3 class="card-title">Profile</h3>
          <form id="myProfileForm" onsubmit="WTPages.saveMyProfile(event)">
            <div style="display:flex;align-items:center;gap:18px;margin:18px 0">
              <div id="profileImagePreview" style="width:88px;height:88px;border-radius:50%;overflow:hidden;background:var(--primary-light);display:grid;place-items:center;font-size:26px;font-weight:800;color:var(--primary);border:2px solid var(--border-color)"></div>
              <div><label class="btn" for="profileImageInput" style="cursor:pointer">Choose profile image</label><input id="profileImageInput" type="file" accept="image/png,image/jpeg,image/webp" hidden onchange="WTPages.previewProfileImage(this)"><div style="font-size:12px;color:var(--text-muted);margin-top:6px">PNG, JPEG or WebP; up to 2 MB</div></div>
            </div>
            <div class="form-grid">
              <div class="field"><label>Name</label><input id="profileFullName" required maxlength="160"></div>
              <div class="field"><label>Email</label><input id="profileEmail" type="email" required maxlength="254"></div>
              <div class="field"><label>Phone</label><input id="profilePhone" type="tel" maxlength="40"></div>
            </div>
            <button class="btn primary" type="submit" style="margin-top:16px">Save profile</button>
          </form>
        </div>
        <div class="card" style="margin-bottom:18px">
          <h3 class="card-title">Change password</h3>
          <form onsubmit="WTPages.changeMyPassword(event)" class="form-grid" style="margin-top:14px">
            <div class="field"><label>Current password</label><input id="profileCurrentPassword" type="password" autocomplete="current-password" required></div>
            <div class="field"><label>New password</label><input id="profileNewPassword" type="password" minlength="8" autocomplete="new-password" required></div>
            <div class="field"><label>Confirm new password</label><input id="profileConfirmPassword" type="password" minlength="8" autocomplete="new-password" required></div>
            <div class="field" style="align-self:end"><button class="btn primary" type="submit">Update password</button></div>
          </form>
        </div>
        <div class="card">
          <h3 class="card-title">API connection & session</h3>
          <p><strong>API Base:</strong> <code>${esc(API_BASE)}</code></p>
          <p><strong>User:</strong> ${esc(localStorage.getItem('WISETRACK_USER_NAME'))} (${esc(localStorage.getItem('WISETRACK_USER_EMAIL'))})</p>
          <p><strong>Roles:</strong> ${esc(localStorage.getItem('WISETRACK_USER_ROLES'))}</p>
          <button class="btn danger" onclick="WisetrackAPI.logout()">Logout</button>
          <a class="btn" href="/swagger" target="_blank" style="margin-left:8px">Open Swagger</a>
        </div>`;
    el.dataset.profileImage = '';
    try {
      const profile = await WisetrackAPI.getMyProfile();
      $('#profileFullName').value = profile.fullName || '';
      $('#profileEmail').value = profile.email || '';
      $('#profilePhone').value = profile.phone || '';
      el.dataset.profileImage = profile.profileImageUrl || '';
      localStorage.setItem('WISETRACK_USER_NAME', profile.fullName || '');
      localStorage.setItem('WISETRACK_USER_EMAIL', profile.email || '');
      localStorage.setItem('WISETRACK_PROFILE_IMAGE', profile.profileImageUrl || '');
      renderProfileImage(profile.profileImageUrl || '');
    } catch (err) {
      showToast(`Profile could not be loaded: ${err.message}`, 'danger');
    }
  }

  function renderProfileImage(image) {
    const preview = document.getElementById('profileImagePreview');
    if (!preview) return;
    if (image) preview.innerHTML = `<img src="${esc(image)}" alt="Profile image" style="width:100%;height:100%;object-fit:cover">`;
    else preview.textContent = (localStorage.getItem('WISETRACK_USER_NAME') || 'U').split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
  }

  function previewProfileImage(input) {
    const file = input.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      input.value = '';
      showToast('Select a PNG, JPEG or WebP image smaller than 2 MB.', 'danger');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { document.getElementById('apiPageRoot').dataset.profileImage = reader.result; renderProfileImage(reader.result); };
    reader.readAsDataURL(file);
  }

  async function saveMyProfile(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const profile = await WisetrackAPI.updateMyProfile({
        fullName: $('#profileFullName').value.trim(), email: $('#profileEmail').value.trim(),
        phone: $('#profilePhone').value.trim() || null,
        profileImageUrl: document.getElementById('apiPageRoot').dataset.profileImage || null
      });
      localStorage.setItem('WISETRACK_USER_NAME', profile.fullName || '');
      localStorage.setItem('WISETRACK_USER_EMAIL', profile.email || '');
      localStorage.setItem('WISETRACK_PROFILE_IMAGE', profile.profileImageUrl || '');
      await applyLoggedInUser();
      showToast('Profile updated.', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
    finally { button.disabled = false; }
  }

  async function changeMyPassword(event) {
    event.preventDefault();
    const currentPassword = $('#profileCurrentPassword').value;
    const newPassword = $('#profileNewPassword').value;
    if (newPassword !== $('#profileConfirmPassword').value) { showToast('New passwords do not match.', 'danger'); return; }
    const button = event.currentTarget.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await WisetrackAPI.changeMyPassword({ currentPassword, newPassword });
      event.currentTarget.reset();
      showToast('Password updated.', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
    finally { button.disabled = false; }
  }

  async function pageWorkflow() {
    const el = root();
    el.innerHTML = pageHead(
      'Complete Application Flow Guide',
      'Requirement-mapped end-to-end runbook (PM-01 → PM-30) — how to operate Wisetrack from login to project closure',
      `<a class="btn primary" href="login.html"><i class="fa-solid fa-right-to-bracket"></i> Start at Login</a>
       <a class="btn" href="dashboard.html"><i class="fa-solid fa-chart-pie"></i> Dashboard</a>`
    ) + `
      <div class="card" style="margin-bottom:18px;border-left:5px solid #1d4ed8;">
        <h3 class="card-title" style="margin-bottom:8px;">0. Quick start — do this first</h3>
        <ol class="flow-howto">
          <li>
            <div class="h-title">Login</div>
            <div class="h-body">Open <a href="login.html">login.html</a>. Demo: <code>admin@wisetrack.local</code> / <code>Admin@123</code>
              (PM: <code>pm@wisetrack.local</code>, Site: <code>site@wisetrack.local</code>, Finance: <code>finance@wisetrack.local</code>).</div>
          </li>
          <li>
            <div class="h-title">Select a Resort in the top bar</div>
            <div class="h-body">Example: <b>Grand Palm Luxury Resort & Spa (GPLR)</b>. All modules then run in that resort context.</div>
          </li>
          <li>
            <div class="h-title">Select a Project in each module dropdown</div>
            <div class="h-body">On Tasks / Milestones / BOQ / Budget, prefer the <b>MEP sub-project</b> (<code>PRJ-GPLR-01-MEP</code>) — seeded demo data lives there. Selecting a parent rolls up child project data.</div>
          </li>
        </ol>
      </div>

      <div class="card" style="margin-bottom:18px;">
        <h3 class="card-title">Master lifecycle flowchart (run the app in this order)</h3>
        <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 8px;">Click any box to open that module.</p>
        <div class="flow-rail">
          <a class="flow-node" href="users.html"><div class="fn" style="background:#1d4ed8">1</div><div class="ft">Users & Access</div><div class="fs">Admin / user checkboxes</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="project-detail.html"><div class="fn" style="background:#6d28d9">2</div><div class="ft">Project Assign</div><div class="fs">PM-02 / PM-04</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="projects.html"><div class="fn" style="background:#7c3aed">3</div><div class="ft">N-Level Projects</div><div class="fs">PM-01 / PM-06</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="milestones.html"><div class="fn" style="background:#059669">4</div><div class="ft">Milestones</div><div class="fs">PM-15…18</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="planning.html"><div class="fn" style="background:#0d9488">5</div><div class="ft">Tasks / Sub-tasks</div><div class="fs">PM-18</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="budget.html"><div class="fn" style="background:#dc2626">6</div><div class="ft">Budget & CC</div><div class="fs">PM-07 / PM-08</div></a>
        </div>
        <div class="flow-rail">
          <a class="flow-node" href="items.html"><div class="fn" style="background:#d97706">7</div><div class="ft">Item Master</div><div class="fs">PM-12</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="daily-report.html"><div class="fn" style="background:#8b5cf6">8</div><div class="ft">Daily Updates</div><div class="fs">DSR / Excel</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="costs.html"><div class="fn" style="background:#e11d48">9</div><div class="ft">Purchase / Actual</div><div class="fs">PM-21 / PM-22</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="boq.html"><div class="fn" style="background:#ea580c">10</div><div class="ft">BOQ + Versions</div><div class="fs">PM-10…14</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="issues.html"><div class="fn" style="background:#b91c1c">11</div><div class="ft">Issues</div><div class="fs">Incident + mail</div></a>
          <span class="flow-arrow">➜</span>
          <a class="flow-node" href="reports.html"><div class="fn" style="background:#0284c7">12</div><div class="ft">Reports</div><div class="fs">PM-25…29</div></a>
        </div>
      </div>

      <div class="grid g2" style="margin-bottom:18px;">
        <div class="card">
          <h3 class="card-title">Project hierarchy (requirement rule)</h3>
          <div class="flow-hierarchy">
            <div class="fh-box" style="background:#eff6ff;border-color:#bfdbfe;">🏨 Resort (GPLR)</div>
            <div class="fh-line"></div>
            <div class="fh-box" style="background:#f5f3ff;border-color:#ddd6fe;">📦 Parent Project (Phase 1 / Spa)</div>
            <div class="fh-line"></div>
            <div class="fh-row">
              <div class="fh-box" style="background:#ecfdf5;min-width:140px;">MEP<br><small>also Parent CC</small></div>
              <div class="fh-box" style="background:#fff7ed;min-width:140px;">Civil<br><small>also Parent CC</small></div>
              <div class="fh-box" style="background:#fef2f2;min-width:140px;">Interior<br><small>also Parent CC</small></div>
            </div>
            <div class="fh-line"></div>
            <div class="fh-box" style="background:#f8fafc;">Milestone → Task → Sub-task → Daily %</div>
          </div>
          <p style="font-size:12px;color:var(--text-muted);margin:8px 0 0;">
            Each Sub-Project is a separate project <b>and</b> is treated as a Cost Center under the Parent (PM-07).
          </p>
        </div>

        <div class="card">
          <h3 class="card-title">Daily execution loop (site)</h3>
          <div class="flow-loop">
            <div style="font-size:12.5px;font-weight:800;margin-bottom:8px;color:#5b21b6;">Run this cycle every day</div>
            <div class="flow-rail" style="margin:0;">
              <div class="flow-node" style="cursor:default;"><div class="ft">Open Task</div><div class="fs">planning.html</div></div>
              <span class="flow-arrow">➜</span>
              <div class="flow-node" style="cursor:default;"><div class="ft">Update Sub-task</div><div class="fs">Status + Remark + Attach</div></div>
              <span class="flow-arrow">➜</span>
              <div class="flow-node" style="cursor:default;"><div class="ft">PM rolls %</div><div class="fs">Only owner changes %</div></div>
              <span class="flow-arrow">➜</span>
              <div class="flow-node" style="cursor:default;"><div class="ft">Exception check</div><div class="fs">No progress 7 days</div></div>
            </div>
            <p style="font-size:12px;margin:10px 0 0;color:#5b21b6;">
              Optional: bulk status upload from Excel (<a href="daily-report.html">Daily Report</a>). High-priority issues auto-email stakeholders.
            </p>
          </div>
          <div style="margin-top:12px;font-size:12.5px;line-height:1.6;">
            <b>How are sub-tasks created?</b> Tasks & Planning → <code>+ Sub-Task</code> (on the main task).<br>
            <b>How are updates captured?</b> Site team: Status dropdown + optional text + attachment + Remark.
            Main-task % completion can be changed only by the Task Owner / PM.
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:18px;">
        <h3 class="card-title">Step-by-step — how to run the full application</h3>
        <ol class="flow-howto">
          <li>
            <div class="h-title">1) Users &amp; roles (Admin)</div>
            <div class="h-body">
              Set module rights in <a href="roles.html">Roles & Permissions</a> →
              create users and assign roles in <a href="users.html">Users</a>.
              Grant project + module View/Edit during user setup (PM-03).
            </div>
          </li>
          <li>
            <div class="h-title">2) Team assignment</div>
            <div class="h-body">
              Assign users to projects in <a href="project-detail.html">Project Workspace</a> (PM-02 / PM-04).
              Users see only the projects they are assigned to.
            </div>
          </li>
          <li>
            <div class="h-title">3) N-level projects</div>
            <div class="h-body">
              Create resort + property in <a href="resorts.html">Resorts</a> →
              create Parent projects in <a href="projects.html">Projects</a> (MEP / Civil / New Development / Major Renovation) →
              add Sub-Projects underneath (PM-01, PM-06).
            </div>
          </li>
          <li>
            <div class="h-title">4) Milestones</div>
            <div class="h-body">
              <a href="milestones.html">Milestones</a>: plan backward from handover (procure → ship → install → commission → handover) (PM-15…18).
              Save / clone templates for repeated project types.
            </div>
          </li>
          <li>
            <div class="h-title">5) Tasks / sub-tasks</div>
            <div class="h-body">
              <a href="planning.html">Tasks & Planning</a>: main tasks are numbered <code>Task-1</code>, <code>Task-2</code>.
              Sub-tasks under a parent are <code>Task-1-Sub-1</code>, <code>Task-1-Sub-2</code> so ownership is obvious.
            </div>
          </li>
          <li>
            <div class="h-title">6) Budget &amp; cost centers</div>
            <div class="h-body">
              <a href="budget.html">Budgets</a>: distribute approved amount across CCs (sub-projects act as CCs on the parent) →
              revise with reasons (PM-08). 80% spend flags RAG + escalation mail (PM-07).
            </div>
          </li>
          <li>
            <div class="h-title">7) Item master</div>
            <div class="h-body">
              <a href="items.html">Item Master</a>: code, unit, purchase price, brand, image, category (PM-12).
            </div>
          </li>
          <li>
            <div class="h-title">8) Daily updates</div>
            <div class="h-body">
              Site team updates sub-task status / remark / attachment in <a href="daily-report.html">Daily Report</a>.
              % completion is changed only by the task owner. Excel CSV bulk upload is supported.
            </div>
          </li>
          <li>
            <div class="h-title">9) Purchase / actual</div>
            <div class="h-body">
              Enter costs in <a href="costs.html">Purchases & Actuals</a> (PM-21 / PM-22). Record variance reasons (PM-24).
            </div>
          </li>
          <li>
            <div class="h-title">10) BOQ + versions</div>
            <div class="h-body">
              <a href="boq.html">BOQ</a>: pick from master or flexible vendor CSV import (PM-10/11) →
              lock baseline version and track revisions (PM-13/14).
            </div>
          </li>
          <li>
            <div class="h-title">11) Issues / incidents</div>
            <div class="h-body">
              <a href="issues.html">Issues</a>: What / Where / When / Reported By / Impact / Priority.
              HIGH/CRITICAL triggers escalation email to stakeholders.
            </div>
          </li>
          <li>
            <div class="h-title">12) Reports (internal only)</div>
            <div class="h-body">
              <a href="dashboard.html">Dashboard</a> for portfolio health (PM-25/26) →
              <a href="reports.html">Reports</a>: choose columns; recipients must be internal emails only (PM-28/29).
              Record leftovers in <a href="inventory.html">Inventory</a>, then close the project from <a href="closure.html">Project Closure</a> after the signed PCR (PM-30).
            </div>
          </li>
        </ol>
      </div>

      <div class="grid g2" style="margin-bottom:18px;">
        <div class="card" style="border-left:5px solid #dc2626;">
          <h3 class="card-title">80% RAG rule (remember this)</h3>
          <p style="font-size:12.5px;line-height:1.6;color:var(--text-muted);margin:0;">
            When purchase/actual spend on a Cost Center reaches <b>≥80%</b> of allocation → Amber flag;
            ≥100% → Red. Escalation matrix emails Finance + PM.
            Check: Budgets page + Notifications inbox.
          </p>
        </div>
        <div class="card" style="border-left:5px solid #047857;">
          <h3 class="card-title">Closure checklist</h3>
          <p style="font-size:12.5px;line-height:1.6;color:var(--text-muted);margin:0;">
            ☐ Leftover inventory reconciled<br>
            ☐ Signed handover / PCR uploaded<br>
            ☐ Snags / open critical issues closed<br>
            ☐ PM clicks Close Project
          </p>
        </div>
      </div>

      <div class="card" style="margin-top:8px;">
        <div class="card-header">
          <div>
            <h3 class="card-title">Who does what (role matrix)</h3>
            <div class="card-subtitle">PM-02 / PM-03 — module access & field masking</div>
          </div>
          <a href="users.html" class="btn sm">Users ➔</a>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>ROLE</th>
                <th>JOB IN THE FLOW</th>
                <th>MODULES</th>
                <th>RESTRICTION</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Admin</strong></td>
                <td>Setup resort, users, roles, full portfolio</td>
                <td><span class="badge blue">All</span></td>
                <td>None</td>
              </tr>
              <tr>
                <td><strong>Project Manager</strong></td>
                <td>Plan milestones/tasks, approve BOQ/budget, close project</td>
                <td><span class="badge green">Projects → Closure</span></td>
                <td>Cannot edit system roles</td>
              </tr>
              <tr>
                <td><strong>Site Engineer</strong></td>
                <td>Daily sub-task updates, photos, issues</td>
                <td><span class="badge green">Tasks, DSR, Issues</span></td>
                <td>Rates / commercial fields masked</td>
              </tr>
              <tr>
                <td><strong>Finance</strong></td>
                <td>Budget, costs, RAG, variance</td>
                <td><span class="badge amber">Budget, Costs, Reports</span></td>
                <td>No milestone date edits</td>
              </tr>
              <tr>
                <td><strong>Auditor</strong></td>
                <td>Review evidence, audit, inventory before handover</td>
                <td><span class="badge blue">Milestones, Audit, Inventory</span></td>
                <td>Budgets read-only</td>
              </tr>
              <tr>
                <td><strong>Resort GM / External</strong></td>
                <td>Portfolio view, sign handover; external = authorized projects only</td>
                <td><span class="badge green">Dashboard, Reports</span></td>
                <td>No external report send; limited project visibility</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // PM-25: use the permission-filtered portfolio report as the dashboard source.
  function statusChips(rows, order, read) {
    const counts = new Map(order.map(name => [name, 0]));
    (rows || []).forEach(row => {
      const raw = String(read(row) ?? '').trim();
      const compact = raw.toLowerCase().replace(/[\s_-]/g, '');
      const known = order.find(name => name.toLowerCase().replace(/[\s_-]/g, '') === compact);
      const label = known || raw;
      if (!label) return;
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    const extras = [...counts.keys()].filter(name => !order.includes(name) && counts.get(name) > 0);
    return [...order, ...extras].map(name => `<span class="kpi-status-chip">${esc(name)} <b>${counts.get(name) || 0}</b></span>`).join('');
  }

  function statusCard(label, total, chips, tone) {
    return `<div class="kpi ${tone || ''}"><span class="kpi-label">${esc(label)}</span><span class="kpi-value">${esc(total)}</span>${chips ? `<div class="kpi-statuses">${chips}</div>` : ''}</div>`;
  }

  function workStatusLabel(row) {
    const raw = String(row.status || row.Status || 'NotStarted').replace(/[\s_-]/g, '').toLowerCase();
    if (raw === 'inprogress') return 'In Progress';
    if (raw === 'delayed') return 'Delayed';
    if (raw === 'completed' || raw === 'complete' || raw === 'done' || raw === 'closed') return 'Completed';
    return 'Not Started';
  }

  async function pageDashboard() {
    const el = root();
    el.innerHTML = pageHead('Portfolio Dashboard', 'Showing the resort selected in the top bar. Choose another resort to see its data.',
      `<a class="btn" href="reports.html">Reports</a> ${typeof wtCanCreateProjectInResort === 'function' && wtCanCreateProjectInResort(localStorage.getItem('WISETRACK_SELECTED_RESORT')) ? `<button class="btn primary" onclick="openCreateProjectModal()">+ Create Project</button>` : ''}`)
      + `<section class="dash-attention">
          <div class="dash-attention-head">
            <div>
              <h3><i class="fa-solid fa-triangle-exclamation"></i> Need Your Attention</h3>
              <p>Schedule, budget, and unresolved issues for the selected resort.</p>
            </div>
            <a class="btn sm" href="reports.html">View report</a>
          </div>
          <div id="pm25AttentionCards" class="dash-attention-grid"><p class="dash-muted">Checking the selected resort…</p></div>
        </section>
        <section class="dash-block">
          <div class="dash-block-head"><h3>Status counts</h3><p>Each card is the selected resort, split by status.</p></div>
          <div class="kpis" id="pm25StatusCards"><div class="kpi"><span class="kpi-label">Loading</span><span class="kpi-value">…</span></div></div>
        </section>
        <section class="card dash-block">
          <div class="card-header"><div><h3 class="card-title">Projects in this resort</h3><div class="card-subtitle" id="pm25ResortLabel">Authorized projects in the selected resort.</div></div></div>
          <div id="pm25Management" class="table-wrap" style="margin-top:12px"><p class="dash-muted">Loading projects…</p></div>
        </section>
        <section class="card dash-block" id="pm25UserAccessSection" style="display:none">
          <div class="card-header"><div><h3 class="card-title">Users on this resort</h3><div class="card-subtitle">People with access to the selected resort.</div></div><a class="btn sm" href="users.html">Manage users</a></div>
          <div id="pm25UserTotals" class="kpis" style="margin-top:12px"></div>
          <div class="table-wrap" style="margin-top:12px"><table class="table"><thead><tr><th>User</th><th>Status</th><th>Modules permitted</th><th>Projects permitted</th><th>Access grants</th></tr></thead><tbody id="pm25UserAccessBody"><tr><td colspan="5">Loading…</td></tr></tbody></table></div>
        </section>`;
    try {
      const [report, resortRows] = await Promise.all([
        WisetrackAPI.getPortfolioReport(),
        WisetrackAPI.getResorts().catch(() => [])
      ]);
      const selectedResortId = Number(localStorage.getItem('WISETRACK_SELECTED_RESORT') || 0);
      const resortList = Array.isArray(resortRows) ? resortRows : (resortRows?.items || resortRows?.Items || []);
      const selectedResort = resortList.find(resort => Number(resort.id ?? resort.Id) === selectedResortId);
      if (!selectedResort) {
        const message = '<p style="padding:16px;color:var(--text-muted);margin:0">Select a resort in the top bar. This dashboard shows only that resort. Choose another resort to see its data.</p>';
        $('#pm25StatusCards').innerHTML = message;
        if ($('#pm25Management')) $('#pm25Management').innerHTML = message;
        $('#pm25AttentionCards').innerHTML = message;
        return;
      }
      const resortName = selectedResort.name || selectedResort.Name || 'Selected resort';
      const resortLabel = $('#pm25ResortLabel');
      if (resortLabel) resortLabel.textContent = `${resortName}: status, next critical milestone, schedule risk, budget position, and unresolved exceptions.`;
      const asList = value => Array.isArray(value) ? value : (value?.items || value?.Items || value?.data || value?.Data || []);
      const resortProjects = asList(await WisetrackAPI.getProjects(selectedResortId).catch(() => []));
      const resortProjectIds = new Set(resortProjects.map(project => Number(project.id ?? project.Id)));
      const projects = (report?.projects || report?.Projects || (Array.isArray(report) ? report : [])).filter(project => resortProjectIds.has(Number(project.projectId ?? project.ProjectId ?? project.id ?? project.Id)));
      const resorts = [selectedResort];
      const riskCount = projects.filter(p => /high|medium|risk|overdue/i.test(p.scheduleRisk || p.ScheduleRisk || '')).length;
      const onTrack = projects.length - riskCount;
      const exceptions = projects.reduce((sum, p) => sum + Number(p.unresolvedExceptions ?? p.UnresolvedExceptions ?? p.openIssues ?? p.OpenIssues ?? 0), 0);
      const showBudget = typeof wtCanViewModule !== 'function' || wtCanViewModule('Budgets') || wtCanViewModule('Costs');
      const budgetRiskProjects = projects.filter(project => /red|amber/i.test(project.budgetRag || project.BudgetRag || ''));
      const rows = value => Array.isArray(value) ? value : (value?.items || value?.Items || value?.data || value?.Data || []);
      const canSee = (module, projectId) => typeof wtCan !== 'function' || wtCan(module, 'view', Number(projectId));
      const projectModules = await Promise.all(projects.map(async project => {
        const projectId = project.projectId ?? project.ProjectId ?? project.id ?? project.Id;
        const requests = [
          canSee('Tasks', projectId) ? WisetrackAPI.getTasks(projectId).catch(() => []) : Promise.resolve([]),
          canSee('Tasks', projectId) ? WisetrackAPI.getMilestones(projectId).catch(() => []) : Promise.resolve([]),
          canSee('Issues', projectId) ? WisetrackAPI.getIssues(projectId).catch(() => []) : Promise.resolve([]),
          canSee('BOQ', projectId) ? WisetrackAPI.getBoqs(projectId).catch(() => []) : Promise.resolve([]),
          showBudget && canSee('Budgets', projectId) ? WisetrackAPI.getBudgets(projectId).catch(() => []) : Promise.resolve([])
        ];
        return Promise.all(requests);
      }));
      const taskRows = projectModules.flatMap(batch => rows(batch[0]));
      const milestoneRows = projectModules.flatMap(batch => rows(batch[1]));
      const issueRows = projectModules.flatMap(batch => rows(batch[2]));
      const boqRows = projectModules.flatMap(batch => rows(batch[3]));
      const budgetRows = projectModules.flatMap(batch => rows(batch[4]));
      const flattenWork = node => [node, ...rows(node.subTasks || node.SubTasks || node.children || node.Children).flatMap(flattenWork)];
      const taskNodes = taskRows.flatMap(flattenWork);
      const workOrder = ['Not Started', 'In Progress', 'Delayed', 'Completed'];
      const issueOrder = ['Open', 'In Progress', 'Resolved', 'Closed'];
      const isRiskLog = row => /^risk$/i.test(String(row.logType || row.LogType || ''));
      const riskRows = issueRows.filter(isRiskLog);
      const issueOnly = issueRows.filter(row => !isRiskLog(row));
      const budgetStatus = row => /approv/i.test(String(row.status || row.Status || '')) ? 'Approved' : (String(row.status || row.Status || 'Draft').trim() || 'Draft');
      const cards = [
        statusCard('Projects', projects.length, statusChips(projects, ['Draft', 'Active', 'Inactive', 'On Hold', 'Completed', 'Closed'], project => project.status || project.Status || 'Draft') + `<span class="kpi-status-chip">On track <b>${onTrack}</b></span><span class="kpi-status-chip">Schedule risk <b>${riskCount}</b></span>`),
        statusCard('Resorts', resorts.length, statusChips(resorts, ['Active', 'Inactive'], resort => (resort.isActive ?? resort.IsActive) === false ? 'Inactive' : 'Active')),
        statusCard('Tasks', taskNodes.length, statusChips(taskNodes, workOrder, workStatusLabel)),
        statusCard('Milestones', milestoneRows.length, statusChips(milestoneRows, workOrder, workStatusLabel)),
        statusCard('Risk', riskRows.length, statusChips(riskRows, issueOrder, row => row.status || row.Status || 'Open'), 'warning'),
        statusCard('Issues', issueOnly.length, statusChips(issueOnly, issueOrder, row => row.status || row.Status || 'Open'), 'warning'),
        statusCard('BOQ', boqRows.length, statusChips(boqRows, ['Draft', 'Imported', 'Under Review', 'Submitted', 'Approved', 'Rejected', 'Completed', 'Cancelled', 'Baseline'], row => row.status || row.Status || 'Draft'))
      ];
      if (showBudget) cards.push(statusCard('Budget', budgetRows.length, statusChips(budgetRows, ['Draft', 'Approved'], budgetStatus) + `<span class="kpi-status-chip">Budget alert <b>${budgetRiskProjects.length}</b></span>`, budgetRiskProjects.length ? 'warning' : 'success'));
      $('#pm25StatusCards').innerHTML = cards.join('');
      const management = $('#pm25Management');
      if (management) {
        management.innerHTML = projects.length ? `<table class="table"><thead><tr>
            <th>Project</th><th>Status</th><th>Next critical milestone</th><th>Schedule risk</th>${showBudget ? '<th>Budget position</th>' : ''}<th>Unresolved exceptions</th>
          </tr></thead><tbody>${projects.map(row => {
            const rag = row.budgetRag || row.BudgetRag || 'Green';
            const risk = row.scheduleRisk || row.ScheduleRisk || 'Low';
            const ragCls = /red/i.test(rag) ? 'red' : /amber|yellow/i.test(rag) ? 'amber' : 'green';
            const riskCls = /high|overdue/i.test(risk) ? 'red' : /medium|risk/i.test(risk) ? 'amber' : 'green';
            const unresolved = Number(row.unresolvedExceptions ?? row.UnresolvedExceptions ?? row.openIssues ?? row.OpenIssues ?? 0);
            const budgetText = `${row.currency || row.Currency || 'USD'} ${Number(row.approvedBudget ?? row.ApprovedBudget ?? 0).toLocaleString('en-US')}`;
            return `<tr>
              <td><strong>${esc(row.name || row.Name || 'Project')}</strong></td>
              <td><span class="badge blue">${esc(row.status || row.Status || '—')}</span></td>
              <td>${esc(row.nextMilestone || row.NextMilestone || '—')}${row.nextMilestoneDueDate || row.NextMilestoneDueDate ? `<small style="display:block;color:var(--text-muted)">${esc(String(row.nextMilestoneDueDate || row.NextMilestoneDueDate).slice(0, 10))}</small>` : ''}</td>
              <td><span class="badge ${riskCls}">${esc(risk)}</span></td>
              ${showBudget ? `<td><span class="badge ${ragCls}">${esc(rag)}</span><small style="display:block;color:var(--text-muted)">${esc(budgetText)}</small></td>` : ''}
              <td>${unresolved}</td>
            </tr>`;
          }).join('')}</tbody></table>` : '<p style="color:var(--text-muted);margin:0">No authorized projects are available.</p>';
      }
      if (typeof wtIsAdmin === 'function' && wtIsAdmin()) {
        $('#pm25UserAccessSection').style.display = '';
        try {
          const users = rows(await WisetrackAPI.getUsers());
          const accessRows = await Promise.all(users.map(async user => {
            const grants = rows(await WisetrackAPI.getUserProjectPermissions(user.id ?? user.Id).catch(() => [])).filter(grant => {
              const projectId = grant.projectId ?? grant.ProjectId;
              return projectId != null && resortProjectIds.has(Number(projectId));
            });
            const modules = new Set(grants.map(grant => grant.module || grant.Module).filter(Boolean));
            const projectIds = new Set(grants.map(grant => grant.projectId ?? grant.ProjectId).filter(id => id != null));
            return { user, grants, modules, projectIds };
          }));
          const resortAccess = accessRows.filter(row => row.projectIds.size || row.user.isAdmin || row.user.IsAdmin);
          $('#pm25UserTotals').innerHTML = statusCard('Users', resortAccess.length, statusChips(resortAccess.map(row => row.user), ['Active', 'Inactive'], user => (user.isActive ?? user.IsActive) === false ? 'Inactive' : 'Active'))
            + statusCard('Modules assigned', new Set(resortAccess.flatMap(row => [...row.modules])).size, '')
            + statusCard('User-project grants', resortAccess.reduce((sum, row) => sum + row.grants.length, 0), '');
          $('#pm25UserAccessBody').innerHTML = resortAccess.length ? resortAccess.map(({ user, grants, modules, projectIds }) => '<tr><td>' + esc(user.fullName || user.FullName || user.email || user.Email || 'User') + '</td><td>' + ((user.isActive ?? user.IsActive) ? '<span class="badge green">Active</span>' : '<span class="badge">Inactive</span>') + '</td><td>' + modules.size + (modules.size ? ' · ' + esc([...modules].sort().join(', ')) : '') + '</td><td>' + projectIds.size + '</td><td>' + grants.length + '</td></tr>').join('') : '<tr><td colspan="5">No users are assigned to this resort.</td></tr>';
        } catch (_) {
          $('#pm25UserTotals').innerHTML = '<p>User totals are unavailable.</p>';
          $('#pm25UserAccessBody').innerHTML = '<tr><td colspan="5">User permission data is unavailable.</td></tr>';
        }
      }
      const riskProjects = projects.filter(project => /high|medium|risk|overdue/i.test(project.scheduleRisk || project.ScheduleRisk || ''));
      const exceptionProjects = projects.filter(project => Number(project.unresolvedExceptions ?? project.UnresolvedExceptions ?? project.openIssues ?? project.OpenIssues ?? 0) > 0);
      const attentionCard = (title, detail, icon, projectRows, count, countField) => {
        const tone = count > 0 ? 'attn-hot' : 'attn-clear';
        const names = projectRows.slice(0, 4).map(project => {
          const extra = countField ? Number(project[countField] ?? project.openIssues ?? project.OpenIssues ?? 0) : 0;
          return `<li><span>${esc(project.name || project.Name || 'Project')}</span>${countField ? `<b>${extra}</b>` : ''}</li>`;
        }).join('');
        return `<article class="attn-card ${tone}"><div class="attn-top"><span class="attn-icon"><i class="fa-solid ${icon}"></i></span><div><div class="attn-label">${esc(title)}</div><div class="attn-value">${count}</div></div></div><p>${esc(detail)}</p>${projectRows.length ? `<ul>${names}</ul>${projectRows.length > 4 ? `<small>+${projectRows.length - 4} more</small>` : ''}` : '<p class="attn-ok">Nothing needs attention.</p>'}</article>`;
      };
      $('#pm25AttentionCards').innerHTML = attentionCard('Schedule risk', 'Projects that are behind or at risk.', 'fa-calendar-xmark', riskProjects, riskCount, null) +
        attentionCard('Open alerts', 'Overdue tasks and unresolved issues.', 'fa-bell', exceptionProjects, exceptions, 'unresolvedExceptions') +
        (showBudget ? attentionCard('Budget alerts', 'Projects over or near the budget line.', 'fa-coins', budgetRiskProjects, budgetRiskProjects.length, null) : '');
    } catch (err) {
      $('#pm25StatusCards').innerHTML = `<p style="padding:16px;color:var(--danger,#b91c1c)">Dashboard counts could not be loaded: ${esc(err.message || 'Request failed')}</p>`;
      const management = $('#pm25Management');
      if (management) management.innerHTML = '<p style="color:var(--text-muted)">Portfolio management view is unavailable.</p>';
      $('#pm25AttentionCards').innerHTML = '<p style="padding:12px;color:var(--text-muted)">Attention summary is unavailable.</p>';
    }
  }

  // ---------- ROUTER ----------
  async function boot() {
    try {
      if (typeof requireAuth === 'function' && !requireAuth()) return;
      const requestedProject = new URLSearchParams(location.search).get('projectId') || new URLSearchParams(location.search).get('id');
      if (requestedProject && /^\d+$/.test(requestedProject)) localStorage.setItem('WISETRACK_SELECTED_PROJECT', requestedProject);
      if (typeof wtApplyLayout === 'function') wtApplyLayout();
      if (typeof applyLoggedInUser === 'function') await applyLoggedInUser();
      if (typeof fillResortSelector === 'function') await fillResortSelector();
      if (typeof fillProjectSelector === 'function') await fillProjectSelector();

      const page = (location.pathname.split('/').pop() || '').toLowerCase();
      if (typeof wtPageAllowed === 'function' && page && !wtPageAllowed(page) && page !== 'login.html') {
        root().innerHTML = `<div class="card" style="padding:24px">
          <h2 style="margin:0 0 8px">Access denied</h2>
          <p style="margin:0">You do not have access to this module for the selected project. Ask an administrator to assign project and module permissions.</p>
        </div>`;
        return;
      }
      const map = {
        'dashboard.html': () => pageDashboard(),
        'index.html': () => pageDashboard(),
        '': () => pageDashboard(),
        'roles.html': () => pageRoles(),
        'permissions.html': () => pagePermissions(),
        'users.html': () => pageUsers(),
        'resorts.html': () => pageResorts(),
        'projects.html': () => pageProjects(),
        'project-detail.html': () => pageProjectDetail(),
        'items.html': () => pageItems(),
        'budget.html': () => pageBudget(),
        'costs.html': () => pageCosts(),
        'drawing-upload.html': () => pageDrawings(),
        'boq.html': () => pageBoq(),
        'planning.html': () => pageTasks('planning'),
        'milestones.html': () => pageTasks('milestones'),
        'daily-report.html': () => pageTasks('daily'),
        'issues.html': () => pageIssues(),
        'notifications.html': () => pageNotifications(),
        'reports.html': () => pageReports(),
        'inventory.html': () => pageInventory(),
        'closure.html': () => pageClosure(),
        'audit-logs.html': () => pageAudit(),
        'settings.html': () => pageSettings(),
        'workflow.html': () => pageWorkflow()
      };
      const fn = map[page];
      if (fn) await fn();
      if (PROJECT_CONTEXT_PAGES.has(page)) renderProjectContextTabs(page, await selectedProjectId());
      if (typeof watchTablePagination === 'function') watchTablePagination();
      if (typeof initAllTables === 'function') initAllTables();
    } catch (err) {
      const el = root();
      el.innerHTML = `<div class="card" style="padding:24px;color:#991b1b">
        <h2 style="margin:0 0 8px">Page failed to load</h2>
        <p style="margin:0">${esc(err.message || err)}</p>
        <p style="margin:12px 0 0;font-size:12px;color:var(--text-muted)">Check login token / API, then refresh. Stale project selection is cleared on next load.</p>
      </div>`;
      if (PROJECT_CONTEXT_PAGES.has(page)) {
        renderProjectContextTabs(page, localStorage.getItem('WISETRACK_SELECTED_PROJECT'));
      }
      console.error(err);
    }
  }

  window.WTPages = {
    saveMyProfile, changeMyPassword, previewProfileImage,
    showRoleTab, openRoleModal, saveRole, deleteRole,
    openPermissionModal, savePermission, deletePermission, saveUserRoles,
    openUserModal, saveUser, togglePasswordField, deleteUser, resetUserPassword, toggleUserAdmin, switchUserPermTab, addUserPermProject, removeUserPermProject, addUserPermResort, removeUserPermResort, setUserPermResort, onUserPermToggle, onProjectFieldPermToggle, fillPermProjectSelect, searchUserProjects,
    loadPermissionPageMatrix, savePermissionPageMatrix, onPermissionPageToggle,
    openPropertyModal, openEditPropertyModal, saveProperty, updateProperty, deleteProperty, openTypeModal, openEditTypeModal, saveType, updateType, deleteType,
    refreshResorts: refreshResortsTable,
    addTeam, saveWorkspaceVariance,
    openItemModal, saveItem, deleteItem, openBrandModal, openUnitModal, openCategoryModal,
    deleteBrand, deleteUnit, deleteCategory, refreshItemsAll,
    openBudgetModal, saveBudget, previewBudgetFiles, removeBudgetFile, reviseBudget, openBudgetRevision, saveBudgetRevision, previewBudgetRevisionFiles, removeBudgetRevisionFile, openBudgetHistory, openChildBudgetHistory, openAllocationModal, saveAllocation, openCostCenterModal, saveCC, openCostCenterBudgetRevision, saveCostCenterBudgetRevision, openCostCenterBudgetHistory, importCostCenters, saveCostCenterImport, deleteCC, openAttachmentHistory, openAttachmentFile, deleteAttachment,
    deleteBudget,
    openCostImportModal, previewCostImport, changeCostImportMapping, saveCostImport,
    openDrawingModal, saveDrawing, deleteDrawing, viewDrawingFile, downloadDrawingFile, viewDrawingAttachment, previewDrawingFiles, removeDrawingSelectedFile, removeDrawingCurrentFile,
    openPurchaseModal, savePurchase, openActualModal, saveActual, deleteCost, showActualsForDate, showActualsForCc, saveVarianceExplanation, editVarianceExplanation, saveVarianceExplanationEdit, deleteVarianceExplanation,
    openTaskMaterials, setTaskMaterialField, addTaskMaterial, removeTaskMaterial, saveTaskMaterials,
    editBoqUsdRate, saveBoqUsdRate, openInventoryRow,
    boqFromMaster, saveBoqFromMaster, boqCustomItems, addBoqCustomRow, removeBoqCustomRow, calcBoqCustomRow, saveBoqCustomItems, filterBoqMasterItems, calcBoqMasterTotal, calcBoqRevisionTotals, toggleBoqMasterLine, downloadBoqAttachment, boqImport, previewBoqImportFile, changeBoqImportMapping, saveBoqImport, downloadBoqImportTemplate, viewBoq, viewBoqVersion, editBoq, saveBoqEdit, editBoqVersionRemarks, saveBoqVersionRemarks, deleteBoqVersion, deleteBoq, createBoqRevision, saveBoqRevisionItem, saveBoqRevisionItems, removeBoqRevisionItem, markBoqRevisionItemRemoved, setBoqBaseline, downloadReport,
    openMilestoneModal, saveMilestone, deleteMilestone, previewMilestoneEvidenceFiles, removeMilestoneEvidenceFile, openMilestoneTemplateModal, saveMilestoneTemplate, saveCurrentMilestonesAsTemplate, importMilestoneTemplateFile, cloneMilestoneTemplate,
    openTaskModal, openTaskImportModal, downloadTaskImportTemplate, saveTaskImport, saveTask, deleteTask, deleteSubTask, openTaskUpdateModal, onUpdateTaskChange, saveTaskUpdate, previewTaskUpdateFiles, removeTaskUpdateFile, downloadTaskEvidence, openTaskHistory, openTaskDetails, loadDailyTaskReport,
    openDependencyModal, saveDependency, focusDependency,
    openCreateSubTaskModal: (p, s, editId) => openCreateSubTaskModal(p, s, editId),
    saveSubTask: (e) => handleCreateSubTask(e),
    refreshPlanning: () => pageTasks('planning'),
    openIssueModal, saveIssue, deleteIssue, commentIssue, escalateIssue,
    openNotifyModal, saveNotify, openEscRuleModal, saveEscRule, setEscRuleActive,
    openScheduledNotificationModal, loadScheduledTargets, loadScheduledRecipients, saveScheduledNotification, cancelScheduledNotification, changeInboxPage,
    refreshNotifications: () => pageNotifications(),
    loadPortfolio, loadComparable, runComparable, openReportModal, saveReport,
    openMonthlyReport, generateMonthlyReport, printMonthlyReport,
    openMasterReport, generateMasterReport, downloadMasterReport, printMasterReport, showMasterTab, openMasterFilter, closeMasterFilter, applyMasterFilter, resetMasterFilter,
    openReportExportModal: (t) => typeof openReportExportModal === 'function' && openReportExportModal(t),
    openAddDailyReportModal: (s) => typeof openAddDailyReportModal === 'function' && openAddDailyReportModal(s),
    openInventoryModal, saveInventory, viewInventoryAttachment, generateHandoverReport, closeProject, saveCloseProject,
    boot
  };

  document.addEventListener('DOMContentLoaded', boot);
})();
