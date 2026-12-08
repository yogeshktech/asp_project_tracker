// WISETRACK API LAYER — connects frontend to live ASP.NET Core backend
const API_BASE = (function () {
  const { hostname, origin, protocol } = window.location;
  const customBase = localStorage.getItem('WISETRACK_API_BASE');
  const isAppPath = location.pathname === '/app' || location.pathname.startsWith('/app/');

  // When served locally by ASP.NET Core, use the API on the same local origin.
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return `${origin}/api`;
  }

  // The deployed app and API share an origin. Prefer it over a stale browser
  // override so page data requests go to the API serving this frontend.
  if (protocol === 'http:' || protocol === 'https:') {
    if (
      hostname === 'demo-project-tracker.workarya.com' ||
      hostname === 'demo-project-tracker.rikaenterprises.com' ||
      isAppPath
    ) {
      return `${origin}/api`;
    }
  }

  if (customBase) return customBase.replace(/\/+$/, '');

  return 'https://demo-project-tracker.rikaenterprises.com/api';
})();

const WisetrackAPI = {
  _token: () => localStorage.getItem('WISETRACK_TOKEN') || '',

  _headers(json = true) {
    const h = {};   
    const token = this._token();
    if (token) h['Authorization'] = `Bearer ${token}`;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  },

  async _fetch(url, options = {}) {
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), isForm ? 120000 : 20000);
    if (options.signal) options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    let res;
    try {
      res = await fetch(`${API_BASE}${url}`, {
        ...options,
        signal: controller.signal,
        headers: { ...this._headers(!isForm), ...(options.headers || {}) }
      });

      if (res.status === 401) {
        localStorage.removeItem('WISETRACK_TOKEN');
        if (!location.pathname.endsWith('login.html')) {
          location.href = 'login.html';
        }
        throw new Error('Unauthorized — please login again');
      }

      if (res.status === 204) return null;

      let data;
      try { data = await res.json(); }
      catch (error) {
        if (error.name === 'AbortError') throw error;
        data = null;
      }
      if (!res.ok) {
        let msg = data?.message;
        if (!msg && data?.errors && typeof data.errors === 'object') {
          msg = Object.entries(data.errors)
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
            .join(' | ');
        }
        if (!msg) msg = data?.title || `API error ${res.status}`;
        throw new Error(msg);
      }
      return data;
    } catch (error) {
      if (controller.signal.aborted && !options.signal?.aborted) {
        throw new Error('API request timed out after 20 seconds. Please retry.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  },

  async fetchFile(url) {
    const response = await fetch(`${API_BASE}${url}`, { headers: this._headers(false) });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message || (response.status === 404 ? 'Attachment not found.' : 'Could not open attachment.'));
    }
    const disposition = response.headers.get('content-disposition') || '';
    const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
    const fileName = (encodedName ? decodeURIComponent(encodedName) : plainName) || 'attachment';
    return { blob: await response.blob(), fileName, contentType: response.headers.get('content-type') || 'application/octet-stream' };
  },

  async openFile(url, fileName = null) {
    const { blob, fileName: serverName } = await this.fetchFile(url);
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = blobUrl; link.download = fileName || serverName || 'attachment';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  },
  async viewFileById(id) {
    const tab = window.open('about:blank', '_blank');
    try {
      const { blob } = await this.fetchFile(`/files/${id}?inline=true`);
      const blobUrl = URL.createObjectURL(blob);
      if (tab) {
        tab.location.href = blobUrl;
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      } else {
        const link = document.createElement('a'); link.href = blobUrl; link.target = '_blank'; link.rel = 'noopener';
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      }
    } catch (error) {
      tab?.close();
      throw error;
    }
  },
  async viewFile(path) {
    const tab = window.open('about:blank', '_blank');
    try {
      const { blob } = await this.fetchFile(path);
      const blobUrl = URL.createObjectURL(blob);
      if (tab) {
        tab.location.href = blobUrl;
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      } else {
        const link = document.createElement('a'); link.href = blobUrl; link.target = '_blank'; link.rel = 'noopener';
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      }
    } catch (error) { tab?.close(); throw error; }
  },

  get(url) { return this._fetch(url); },
  post(url, body) { return this._fetch(url, { method: 'POST', body: JSON.stringify(body) }); },
  put(url, body) { return this._fetch(url, { method: 'PUT', body: JSON.stringify(body) }); },
  del(url) { return this._fetch(url, { method: 'DELETE' }); },

  async login(email, password) {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'Login failed');

    localStorage.setItem('WISETRACK_TOKEN', data.token);
    localStorage.setItem('WISETRACK_USER_ID', String(data.userId));
    localStorage.setItem('WISETRACK_USER_NAME', data.fullName || '');
    localStorage.setItem('WISETRACK_USER_EMAIL', data.email || email);
    localStorage.setItem('WISETRACK_PROFILE_IMAGE', data.profileImageUrl || '');
    localStorage.setItem('WISETRACK_USER_ROLES', JSON.stringify(data.isAdmin ? ['Admin'] : ['User']));
    localStorage.setItem('WISETRACK_IS_ADMIN', data.isAdmin ? 'true' : 'false');
    localStorage.setItem('WISETRACK_PERMISSIONS', JSON.stringify(data.permissions || []));
    return data;
  },

  logout() {
    localStorage.removeItem('WISETRACK_TOKEN');
    localStorage.removeItem('WISETRACK_USER_ID');
    localStorage.removeItem('WISETRACK_USER_NAME');
    localStorage.removeItem('WISETRACK_USER_EMAIL');
    localStorage.removeItem('WISETRACK_PROFILE_IMAGE');
    localStorage.removeItem('WISETRACK_USER_ROLES');
    localStorage.removeItem('WISETRACK_IS_ADMIN');
    localStorage.removeItem('WISETRACK_PERMISSIONS');
    location.href = 'login.html';
  },

  isLoggedIn() { return !!localStorage.getItem('WISETRACK_TOKEN'); },

  // Roles
  getRoles() { return this.get('/roles'); },
  getRole(id) { return this.get(`/roles/${id}`); },
  createRole(data) { return this.post('/roles', data); },
  updateRole(id, data) { return this.put(`/roles/${id}`, data); },
  deleteRole(id) { return this.del(`/roles/${id}`); },
  setRolePermissions(id, permissionIds) { return this.put(`/roles/${id}/permissions`, { permissionIds }); },
  assignUserRoles(userId, roleIds) { return this.put(`/roles/users/${userId}`, { roleIds }); },
  getPermissions() { return this.get('/roles/permissions/all'); },
  createPermission(data) { return this.post('/roles/permissions', data); },
  updatePermission(id, data) { return this.put(`/roles/permissions/${id}`, data); },
  deletePermission(id) { return this.del(`/roles/permissions/${id}`); },

  // Users
  getUsers() { return this.get('/users'); },
  // Lightweight list (id, fullName, email) usable by non-admin users for owner/team pickers.
  getUserLookup() { return this.get('/users/lookup'); },
  getUser(id) { return this.get(`/users/${id}`); },
  createUser(data) { return this.post('/users', data); },
  updateUser(id, data) { return this.put(`/users/${id}`, data); },
  deleteUser(id) { return this.del(`/users/${id}`); },
  resetUserPassword(id, newPassword) { return this.put(`/users/${id}/password`, { newPassword }); },
  setProjectPermission(data) { return this.post('/users/project-permissions', data); },
  getUserProjectPermissions(userId) { return this.get(`/users/${userId}/project-permissions`); },
  getUserAccess(userId) { return this.get(`/users/${userId}/access`); },
  getMyAccess() { return this.get('/users/me/access'); },
  getMyProfile() { return this.get('/users/me'); },
  updateMyProfile(data) { return this.put('/users/me', data); },
  changeMyPassword(data) { return this.put('/users/me/password', data); },
  replaceUserAccess(userId, data) { return this.put(`/users/${userId}/access`, data); },

  async uploadFile(file, module, relatedId) {
    const fd = new FormData();
    fd.append('file', file);
    if (module) fd.append('module', module);
    if (relatedId) fd.append('relatedId', String(relatedId));
    const res = await fetch(`${API_BASE}/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this._token()}` },
      body: fd
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || `Upload failed (${res.status})`);
    return data;
  },
  getProjectFiles(projectId) { return this.get(`/files?module=Project&relatedId=${projectId}`); },
  getTaskFiles(taskId) { return this.get(`/files?module=Tasks&relatedId=${taskId}`); },
  getMilestoneFiles(milestoneId) { return this.get(`/files?module=Milestones&relatedId=${milestoneId}`); },
  getInventoryFiles(projectId) { return this.get(`/files?module=Inventory&relatedId=${projectId}`); },
  downloadFileById(id) { return this.downloadFile(`/files/${id}`); },
  async downloadFile(path) {
    const res = await fetch(`${API_BASE}${path}`, { headers: this._headers(false) });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const blob = await res.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a');
    const disposition = res.headers.get('Content-Disposition') || '';
    const fileName = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
    a.href = url; a.download = decodeURIComponent(fileName?.[1] || fileName?.[2] || 'project-attachment'); a.click(); URL.revokeObjectURL(url);
  },
  downloadProjectFile(id) { return this.downloadFile(`/files/${id}`); },

  // Resorts
  getResorts() { return this.get('/projects/resorts'); },
  getResort(id) { return this.get(`/projects/resorts/${id}`); },
  createResort(data) { return this.post('/projects/resorts', data); },
  updateResort(id, data) { return this.put(`/projects/resorts/${id}`, data); },
  deleteResort(id) { return this.del(`/projects/resorts/${id}`); },

  // Properties
  getProperties(resortId) { return this.get(`/projects/properties${resortId ? '?resortId=' + resortId : ''}`); },
  createProperty(data) { return this.post('/projects/properties', data); },
  updateProperty(id, data) { return this.put(`/projects/properties/${id}`, data); },
  deleteProperty(id) { return this.del(`/projects/properties/${id}`); },

  // Project Types
  getProjectTypes() { return this.get('/projects/types'); },
  createProjectType(data) { return this.post('/projects/types', data); },
  updateProjectType(id, data) { return this.put(`/projects/types/${id}`, data); },
  deleteProjectType(id) { return this.del(`/projects/types/${id}`); },

  // Projects
  getProjects(resortId, parentId) {
    const q = new URLSearchParams();
    if (resortId) q.set('resortId', resortId);
    if (parentId) q.set('parentId', parentId);
    const s = q.toString();
    return this.get('/projects' + (s ? '?' + s : ''));
  },
  getProjectHierarchy(resortId) { return this.get(`/projects/hierarchy/${resortId}`); },
  getProject(id) { return this.get(`/projects/${id}`); },
  getProjectTeam(projectId) { return this.get(`/projects/${projectId}/team`); },
  getProjectBudgetAllocationSummary(projectId) { return this.get(`/budgets/project-allocations/${projectId}`); },
  allocateProjectBudget(fromProjectId, data) { return this.post(`/budgets/project-allocations/${fromProjectId}`, data); },
  createProject(data) { return this.post('/projects', data); },
  updateProject(id, data) { return this.put(`/projects/${id}`, data); },
  deleteProject(id) { return this.del(`/projects/${id}`); },
  assignTeamMember(projectId, data) { return this.post(`/projects/${projectId}/team`, data); },
  removeTeamMember(projectId, userId) { return this.del(`/projects/${projectId}/team/${userId}`); },

  // Budgets
  getBudgets(projectId) { return this.get(`/budgets/project/${projectId}`); },
  createBudget(data) { return this._fetch('/budgets', { method: 'POST', body: data }); },
  updateBudget(id, data) { return this._fetch(`/budgets/${id}`, { method: 'PUT', body: data }); },
  deleteBudgetAttachment(id, attachmentId) { return this.del(`/budgets/${id}/attachments/${attachmentId}`); },
  deleteBudget(id) { return this.del(`/budgets/${id}`); },
  reviseBudget(id, data) { return this._fetch(`/budgets/${id}/revise`, { method: 'POST', body: data }); },
  getCostCenters(projectId) { return this.get(`/budgets/cost-centers${projectId ? '?projectId=' + projectId : ''}`); },
  importCostCenters(projectId, data) { return this._fetch(`/budgets/cost-centers/import?projectId=${projectId}`, { method: 'POST', body: data }); },
  reviseCostCenterBudget(id, data) { return this.post(`/budgets/cost-centers/${id}/revise-budget`, data); },
  getCostCenterBudgetHistory(id) { return this.get(`/budgets/cost-centers/${id}/budget-history`); },
  createCostCenter(data) { return this._fetch('/budgets/cost-centers', { method: 'POST', body: data }); },
  updateCostCenter(id, data) { return this._fetch(`/budgets/cost-centers/${id}`, { method: 'PUT', body: data }); },
  deleteCostCenterAttachment(id, attachmentId) { return this.del(`/budgets/cost-centers/${id}/attachments/${attachmentId}`); },
  deleteCostCenter(id) { return this.del(`/budgets/cost-centers/${id}`); },
  allocateBudget(data) { return this.post('/budgets/allocations', data); },

  // Items
  getItems() { return this.get('/items'); },
  getItem(id) { return this.get(`/items/${id}`); },
  createItem(data) { return this.post('/items', data); },
  updateItem(id, data) { return this.put(`/items/${id}`, data); },
  deleteItem(id) { return this.del(`/items/${id}`); },
  getBrands() { return this.get('/items/brands'); },
  createBrand(name) { return this.post('/items/brands', { name }); },
  updateBrand(id, name) { return this.put(`/items/brands/${id}`, { name }); },
  deleteBrand(id) { return this.del(`/items/brands/${id}`); },
  getUnits() { return this.get('/items/units'); },
  createUnit(code, name) { return this.post('/items/units', { code, name }); },
  updateUnit(id, code, name) { return this.put(`/items/units/${id}`, { code, name }); },
  deleteUnit(id) { return this.del(`/items/units/${id}`); },
  getCategories() { return this.get('/items/categories'); },
  createCategory(name, parentId) { return this.post('/items/categories', { name, parentId }); },
  updateCategory(id, data) { return this.put(`/items/categories/${id}`, data); },
  deleteCategory(id) { return this.del(`/items/categories/${id}`); },

  // BOQ
  getBoqs(projectId) { return this.get(`/boq/project/${projectId}`); },
  getBoq(id) { return this.get(`/boq/${id}`); },
  deleteBoq(id) { return this.del(`/boq/${id}`); },
  updateBoq(id, data) { return this.put(`/boq/${id}`, data); },
  getBoqStatusHistory(id) { return this.get(`/boq/${id}/status-history`); },
  createBoqRevision(id, remarks, sourceVersionId = null) { return this.post(`/boq/${id}/versions`, { remarks, sourceVersionId }); },
  updateBoqVersionRemarks(id, versionId, remarks) { return this.put(`/boq/${id}/versions/${versionId}/remarks`, { remarks }); },
  deleteBoqVersion(id, versionId) { return this.del(`/boq/${id}/versions/${versionId}`); },
  setBoqBaseline(id, versionId) { return this.post(`/boq/${id}/versions/${versionId}/baseline`, {}); },
  updateBoqRevisionItem(id, versionId, itemId, data) { return this.put(`/boq/${id}/versions/${versionId}/items/${itemId}`, data); },
  updateBoqRevisionItems(id, versionId, lines) { return this.put(`/boq/${id}/versions/${versionId}/items`, lines); },
  removeBoqRevisionItem(id, versionId, itemId) { return this.del(`/boq/${id}/versions/${versionId}/items/${itemId}`); },
  getBoqCurrency(projectId) { return this.get(`/boq/currency/${projectId}`); },
  setBoqUsdRate(projectId, usdExchangeRate) { return this.put(`/boq/currency/${projectId}`, { usdExchangeRate }); },
  importBoq(data) { return this.post('/boq/import', data); },
  importBoqFile(data) { return this._fetch('/boq/import-file', { method: 'POST', body: data }); },
  previewBoqImportFile(data) { return this._fetch('/boq/import-file/preview', { method: 'POST', body: data }); },
  createBoqFromMaster(projectId, lines, boqId = null, revisionNotes = null, sourceVersionId = null) { return this.post('/boq/from-master', { projectId, boqId, revisionNotes, sourceVersionId, lines }); },
  uploadBoqAttachment(projectId, file) {
    const form = new FormData(); form.append('projectId', projectId); form.append('file', file);
    return this._fetch('/boq/attachments', { method: 'POST', body: form });
  },
  async downloadBoqAttachment(path) {
    const res = await fetch(`${API_BASE}${path}`, { headers: this._headers(false) });
    if (!res.ok) throw new Error(res.status === 403 ? 'You do not have access to this BOQ attachment.' : 'Attachment download failed.');
    return res.blob();
  },

  // Tasks
  getMilestones(projectId) { return this.get(`/tasks/milestones/${projectId}`); },
  createMilestone(data) { return this.post('/tasks/milestones', data); },
  updateMilestone(id, data) { return this.put(`/tasks/milestones/${id}`, data); },
  deleteMilestone(id) { return this.del(`/tasks/milestones/${id}`); },
  getTasks(projectId) { return this.get(`/tasks/project/${projectId}`); },
  getTaskMaterials(taskId) { return this.get(`/tasks/${taskId}/materials`); },
  getTaskMaterialOptions(projectId) { return this.get(`/tasks/material-options?projectId=${projectId}`); },
  saveTaskMaterials(taskId, materials) { return this.put(`/tasks/${taskId}/materials`, { materials }); },
  getTaskHistory(taskId, subTaskId) { return this.get(`/tasks/history/${taskId}${subTaskId ? `?subTaskId=${subTaskId}` : ''}`); },
  createTask(data) { return this.post('/tasks', data); },
  importTasks(data) { return this.post('/tasks/import', data); },
  updateTask(id, data) { return this.put(`/tasks/${id}`, data); },
  deleteTask(id) { return this.del(`/tasks/${id}`); },
  setTaskDependency(id, data) { return this.put(`/tasks/${id}/dependency`, data); },
  createSubTask(data) { return this.post('/tasks/subtasks', data); },
  deleteSubTask(id) { return this.del(`/tasks/subtasks/${id}`); },
  updateSubTask(id, data) { return this.put(`/tasks/subtasks/${id}`, data); },
  setSubTaskDependency(id, data) { return this.put(`/tasks/subtasks/${id}/dependency`, data); },
  addTaskUpdate(data) { return this.post('/tasks/updates', data); },
  bulkImportUpdates(data) { return this.post('/tasks/bulk-import', data); },
  getExceptions(projectId) { return this.get(`/tasks/exceptions/${projectId}`); },
  getDailyTaskReport(projectId, date) { return this.get(`/tasks/daily-report/${projectId}${date ? '?date=' + date : ''}`); },

  // Costs
  getPurchases(projectId) { return this.get(`/costs/purchases/${projectId}`); },
  addPurchase(data) { return this.post('/costs/purchases', data); },
  updatePurchase(id, data) { return this.put(`/costs/purchases/${id}`, data); },
  deletePurchase(id) { return this.del(`/costs/purchases/${id}`); },
  getActuals(projectId) { return this.get(`/costs/actuals/${projectId}`); },
  addActual(data) { return this.post('/costs/actuals', data); },
  updateActual(id, data) { return this.put(`/costs/actuals/${id}`, data); },
  deleteActual(id) { return this.del(`/costs/actuals/${id}`); },
  importCosts(data) { return this.post('/costs/import', data); },
  getVariance(projectId) { return this.get(`/costs/variance/${projectId}`); },

  // Project drawings
  getDrawings(projectId) { return this.get(`/drawings?projectId=${projectId}`); },
  createDrawing(data) { return this._fetch('/drawings', { method: 'POST', body: data }); },
  updateDrawing(id, data) { return this._fetch(`/drawings/${id}`, { method: 'PUT', body: data }); },
  deleteDrawing(id) { return this.del(`/drawings/${id}`); },

  // Issues
  getIssuePriorities() { return this.get('/issues/priorities'); },
  getIssues(projectId) { return this.get(`/issues/project/${projectId}`); },
  getIssue(id) { return this.get(`/issues/${id}`); },
  createIssue(data) { return this.post('/issues', data); },
  updateIssue(id, data) { return this.put(`/issues/${id}`, data); },
  deleteIssue(id) { return this.del(`/issues/${id}`); },
  addIssueComment(issueId, comment) { return this.post(`/issues/${issueId}/comments`, { comment }); },
  escalateIssue(id) { return this.post(`/issues/${id}/escalate`); },

  // Notifications
  sendNotification(data) { return this.post('/notifications', data); },
  getNotificationRecipients() { return this.get('/notifications/recipients'); },
  getInbox(page = 1, pageSize = 25) { return this.get(`/notifications/inbox?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}`); },
  markRead(recipientId) { return this.post(`/notifications/${recipientId}/read`); },
  getEscalationRules() { return this.get('/notifications/escalation-rules'); },
  createEscalationRule(data) { return this.post('/notifications/escalation-rules', data); },
  updateEscalationRule(id, data) { return this.put(`/notifications/escalation-rules/${id}`, data); },
  getScheduledNotifications(projectId) { return this.get(`/notifications/scheduled${projectId ? '?projectId=' + encodeURIComponent(projectId) : ''}`); },
  createScheduledNotification(data) { return this.post('/notifications/scheduled', data); },
  cancelScheduledNotification(id) { return this.del(`/notifications/scheduled/${id}`); },

  // Reports
  getReports() { return this.get('/reports'); },
  createReport(data) { return this.post('/reports', data); },
  async downloadReportCsv(id) {
    const res = await fetch(`${API_BASE}/reports/${id}/export.csv`, { headers: this._headers(false) });
    if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body.message || 'Report export failed'); }
    const blob = await res.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `wisetrack-report-${id}.csv`; a.click(); URL.revokeObjectURL(url);
  },
  getPortfolioReport() { return this.get('/reports/portfolio'); },
  getDailyReport(projectId, date, cumulative = false) {
    const q = new URLSearchParams();
    if (date) q.set('date', date);
    if (cumulative) q.set('cumulative', 'true');
    return this.get(`/reports/daily/${projectId}${q.size ? '?' + q.toString() : ''}`);
  },
  getComparableProjects(filter) { return this.post('/reports/comparable', filter); },

  // Dashboard
  getDashboard() { return this.get('/dashboard'); },

  // Closure
  getInventory(projectId) { return this.get(`/closure/inventory/${projectId}`); },
  addInventory(data) { return this.post('/closure/inventory', data); },
  updateInventory(id, data) { return this.put(`/closure/inventory/${id}`, data); },
  closeProject(data) { return this.post('/closure/close', data); },

  // Audit
  getAuditLogs(entityName, entityId, take = 100) {
    const q = new URLSearchParams();
    if (entityName) q.set('entityName', entityName);
    if (entityId) q.set('entityId', entityId);
    q.set('take', String(take));
    return this.get('/audit?' + q.toString());
  },

  addVarianceExplanation(data) { return this.post('/projects/variance-explanations', data); },
  getVarianceExplanations(projectId) { return this.get(`/projects/${projectId}/variance-explanations`); },
  updateVarianceExplanation(id, data) { return this.put(`/projects/variance-explanations/${id}`, data); },
  deleteVarianceExplanation(id) { return this.del(`/projects/variance-explanations/${id}`); },
  getTemplates() { return this.get('/projects/milestone-templates'); },
  saveTemplate(data) { return this.post('/projects/milestone-templates', data); },
  cloneTemplate(data) { return this.post('/projects/milestone-templates/clone', data); },
};

// Load the shared Toastr library asynchronously so toast messages work on every app page.
// The existing showToast helpers retain their in-app fallback if a CDN is unavailable.
(function loadWisetrackToastr() {
  const cssUrl = 'https://cdnjs.cloudflare.com/ajax/libs/toastr.js/2.1.4/toastr.min.css';
  const jqueryUrl = 'https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js';
  const toastrUrl = 'https://cdnjs.cloudflare.com/ajax/libs/toastr.js/2.1.4/toastr.min.js';

  if (!document.querySelector('link[data-wt-toastr-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssUrl;
    link.dataset.wtToastrCss = 'true';
    document.head.appendChild(link);
  }

  const loadScript = (url, marker) => new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-wt-library="${marker}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.dataset.wtLibrary = marker;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${marker}`));
    document.head.appendChild(script);
  });

  window.WT_TOASTR_READY = (window.jQuery ? Promise.resolve() : loadScript(jqueryUrl, 'jquery'))
    .then(() => window.toastr ? undefined : loadScript(toastrUrl, 'toastr'))
    .catch(error => {
      console.warn('Toastr unavailable; using Wisetrack toast fallback.', error);
    });
})();
