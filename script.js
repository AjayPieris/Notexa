/* Neon Notes - Front-end only notes app with simple local user auth
 * SECURITY NOTICE: This is for demonstration. Never store real passwords locally in plain form.
 * A SHA-256 hash is used here but localStorage is easily inspectable.
 */

const qs = sel => document.querySelector(sel);
const qsa = sel => Array.from(document.querySelectorAll(sel));

/* ---------- Storage & Utility Layer ---------- */
const storage = {
  getUsers() {
    return JSON.parse(localStorage.getItem('nn_users') || '{}');
  },
  saveUsers(users) {
    localStorage.setItem('nn_users', JSON.stringify(users));
  },
  setCurrentUser(username) {
    localStorage.setItem('nn_currentUser', username);
  },
  getCurrentUser() {
    return localStorage.getItem('nn_currentUser') || null;
  },
  clearCurrentUser() {
    localStorage.removeItem('nn_currentUser');
  },
  getUserNotes(username) {
    return JSON.parse(localStorage.getItem(`nn_notes_${username}`) || '[]');
  },
  saveUserNotes(username, notes) {
    localStorage.setItem(`nn_notes_${username}`, JSON.stringify(notes));
  },
  getPrefs(username) {
    return JSON.parse(localStorage.getItem(`nn_prefs_${username}`) || '{}');
  },
  savePrefs(username, prefs) {
    localStorage.setItem(`nn_prefs_${username}`, JSON.stringify(prefs));
  }
};

async function hashPassword(pw) {
  const enc = new TextEncoder().encode(pw);
  const digest = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2,'0')).join('');
}

function uid() {
  return 'n_' + Math.random().toString(36).slice(2,11);
}

function nowISO() {
  return new Date().toISOString();
}

function formatSince(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return d.toLocaleDateString();
}

function debounce(fn, ms=400) {
  let t; return (...args) => {
    clearTimeout(t);
    t = setTimeout(()=>fn(...args), ms);
  };
}

/* ---------- Auth UI ---------- */
const auth = {
  init() {
    this.loginForm = qs('#login-form');
    this.registerForm = qs('#register-form');
    this.tabLogin = qs('#tab-login');
    this.tabRegister = qs('#tab-register');
    this.switchLinks = qsa('[data-switch]');
    this.demoFill = qs('#demo-fill');

    this.loginForm.addEventListener('submit', e => this.handleLogin(e));
    this.registerForm.addEventListener('submit', e => this.handleRegister(e));

    this.tabLogin.addEventListener('click', ()=> this.showTab('login'));
    this.tabRegister.addEventListener('click', ()=> this.showTab('register'));
    this.switchLinks.forEach(a => a.addEventListener('click',(e)=>{
      e.preventDefault(); this.showTab(a.dataset.switch);
    }));
    this.demoFill.addEventListener('click', ()=>{
      this.showTab('register');
      this.registerForm.username.value = 'demoUser';
      this.registerForm.password.value = 'demoPass123';
      this.registerForm.confirm.value = 'demoPass123';
      toast('Demo credentials filled. Register!');
    });
  },
  showTab(tab) {
    const l = tab === 'login';
    this.tabLogin.classList.toggle('active', l);
    this.tabRegister.classList.toggle('active', !l);
    this.loginForm.classList.toggle('hidden', !l);
    this.registerForm.classList.toggle('hidden', l);
    this.tabLogin.setAttribute('aria-selected', l);
    this.tabRegister.setAttribute('aria-selected', !l);
    (l? this.loginForm : this.registerForm).querySelector('input').focus();
  },
  async handleRegister(e) {
    e.preventDefault();
    const msgEl = this.registerForm.querySelector('.form-msg');
    msgEl.textContent = '';
    const username = this.registerForm.username.value.trim();
    const pw = this.registerForm.password.value;
    const pw2 = this.registerForm.confirm.value;
    if (pw !== pw2) {
      msgEl.textContent = 'Passwords do not match.';
      return;
    }
    const users = storage.getUsers();
    if (users[username]) {
      msgEl.textContent = 'Username already exists.';
      return;
    }
    const hash = await hashPassword(pw);
    users[username] = { username, passwordHash: hash, createdAt: nowISO() };
    storage.saveUsers(users);
    storage.setCurrentUser(username);
    toast('Account created!');
    app.loadUser();
  },
  async handleLogin(e) {
    e.preventDefault();
    const msgEl = this.loginForm.querySelector('.form-msg');
    msgEl.textContent = '';
    const username = this.loginForm.username.value.trim();
    const pw = this.loginForm.password.value;
    const users = storage.getUsers();
    const user = users[username];
    if (!user) {
      msgEl.textContent = 'User not found.';
      return;
    }
    const hash = await hashPassword(pw);
    if (hash !== user.passwordHash) {
      msgEl.textContent = 'Invalid password.';
      return;
    }
    storage.setCurrentUser(username);
    toast('Welcome back!');
    app.loadUser();
  }
};

/* ---------- Notes App State ---------- */
const app = {
  notes: [],
  filteredNotes: [],
  selectedNote: null,
  tagFilter: null,
  searchTerm: '',
  currentUser: null,
  autosaveTimer: null,
  dirty: false,
  prefs: {},
  init() {
    this.cacheEls();
    this.bindEvents();
    auth.init();
    const existing = storage.getCurrentUser();
    if (existing) {
      this.loadUser();
    } else {
      this.showAuth();
    }
    this.updateOfflineStatus();
    window.addEventListener('online', ()=>this.updateOfflineStatus());
    window.addEventListener('offline', ()=>this.updateOfflineStatus());
  },
  cacheEls() {
    this.authShell = qs('#auth-shell');
    this.appShell = qs('#app-shell');
    this.userBadge = qs('#user-badge');
    this.notesContainer = qs('#notes-container');
    this.editorForm = qs('#editor');
    this.emptyEditor = qs('#empty-editor');
    this.noteTitle = qs('#note-title');
    this.noteContent = qs('#note-content');
    this.noteTags = qs('#note-tags');
    this.pinBtn = qs('#pin-btn');
    this.colorPicker = qs('#color-picker');
    this.deleteBtn = qs('#delete-btn');
    this.searchInput = qs('#search');
    this.searchCount = qs('#search-count');
    this.newNoteBtn = qs('#new-note');
    this.tagList = qs('#tag-list');
    this.pinnedList = qs('#pinned-list');
    this.clearFilterBtn = qs('#clear-filter');
    this.logoutBtn = qs('#logout-btn');
    this.saveStatus = qs('#save-status');
    this.wordCount = qs('#word-count');
    this.toggleThemeBtn = qs('#toggle-theme');
    this.menuBtn = qs('#menu-btn');
    this.menu = qs('#menu');
    this.exportBtn = qs('#export-notes');
    this.importInput = qs('#import-notes');
    this.offlineStatus = qs('#offline-status');
  },
  bindEvents() {
    this.newNoteBtn.addEventListener('click', ()=> this.createNote());
    this.searchInput.addEventListener('input', debounce(()=> {
      this.searchTerm = this.searchInput.value.trim();
      this.filterNotes();
    }, 150));
    this.clearFilterBtn.addEventListener('click', ()=>{
      this.tagFilter = null;
      this.filterNotes();
      this.refreshTags();
    });
    this.pinBtn.addEventListener('click', ()=>{
      if (!this.selectedNote) return;
      this.selectedNote.pinned = !this.selectedNote.pinned;
      this.pinBtn.classList.toggle('active', this.selectedNote.pinned);
      this.saveNoteMeta();
      this.renderNotes();
      this.refreshPinnedList();
    });
    this.colorPicker.addEventListener('input', ()=>{
      if (!this.selectedNote) return;
      this.selectedNote.color = this.colorPicker.value;
      this.saveNoteMeta();
      this.renderNotes();
      this.applyEditorColor();
    });
    this.deleteBtn.addEventListener('click', ()=>{
      if (!this.selectedNote) return;
      if (confirm('Delete this note?')) {
        this.notes = this.notes.filter(n=> n.id !== this.selectedNote.id);
        this.persist();
        this.selectedNote = null;
        this.updateEditorVisibility();
        this.renderNotes();
        this.refreshPinnedList();
        toast('Note deleted');
      }
    });
    this.noteTitle.addEventListener('input', ()=> this.handleEdit());
    this.noteContent.addEventListener('input', ()=>{
      this.updateWordCount();
      this.handleEdit();
    });
    this.noteTags.addEventListener('input', ()=> this.handleEdit());
    window.addEventListener('keydown', e=>{
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        this.createNote();
      }
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        this.searchInput.focus();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='s') {
        e.preventDefault();
        this.forceSave();
      }
    });
    this.logoutBtn.addEventListener('click', ()=>{
      storage.clearCurrentUser();
      this.currentUser = null;
      this.showAuth();
    });
    this.toggleThemeBtn.addEventListener('click', ()=> this.toggleTheme());
    document.addEventListener('click', e=>{
      if (this.menu.contains(e.target) || this.menuBtn.contains(e.target)) return;
      this.menu.classList.remove('show');
      this.menuBtn.setAttribute('aria-expanded','false');
    });
    this.menuBtn.addEventListener('click', ()=>{
      const show = !this.menu.classList.contains('show');
      this.menu.classList.toggle('show', show);
      this.menuBtn.setAttribute('aria-expanded', show+'');
    });
    this.exportBtn.addEventListener('click', ()=> this.exportNotes());
    this.importInput.addEventListener('change', (e)=> this.importNotes(e));
  },
  loadUser() {
    const username = storage.getCurrentUser();
    if (!username) return;
    this.currentUser = username;
    this.notes = storage.getUserNotes(username);
    this.prefs = storage.getPrefs(username) || {};
    this.applyThemePref();
    this.userBadge.innerHTML = `<span>@${username}</span>`;
    this.renderNotes();
    this.refreshTags();
    this.refreshPinnedList();
    this.showApp();
  },
  showAuth() {
    this.authShell.classList.add('active');
    this.appShell.classList.remove('active');
  },
  showApp() {
    this.authShell.classList.remove('active');
    this.appShell.classList.add('active');
  },
  createNote() {
    const note = {
      id: uid(),
      title: 'New Note',
      content: '',
      tags: [],
      color: this.randomColor(),
      pinned: false,
      createdAt: nowISO(),
      updatedAt: nowISO()
    };
    this.notes.unshift(note);
    this.persist();
    this.renderNotes();
    this.selectNote(note.id);
    toast('Note created');
    this.noteTitle.focus();
  },
  randomColor() {
    // generate pastel variant
    const h = Math.floor(Math.random()*360);
    return `hsl(${h} 65% 50%)`;
  },
  selectNote(id) {
    this.selectedNote = this.notes.find(n=> n.id === id) || null;
    this.updateEditorVisibility();
    qsa('.note-card').forEach(el=> {
      el.dataset.selected = (el.dataset.id === id)+'';
    });
    if (this.selectedNote) {
      this.populateEditor();
    }
  },
  updateEditorVisibility() {
    if (!this.selectedNote) {
      this.editorForm.classList.add('hidden');
      this.emptyEditor.style.display = 'flex';
    } else {
      this.emptyEditor.style.display = 'none';
      this.editorForm.classList.remove('hidden');
    }
  },
  populateEditor() {
    const n = this.selectedNote;
    this.noteTitle.value = n.title;
    this.noteContent.value = n.content;
    this.noteTags.value = n.tags.join(', ');
    this.pinBtn.classList.toggle('active', n.pinned);
    this.colorPicker.value = this.ensureHexColor(n.color);
    this.applyEditorColor();
    this.updateWordCount();
    this.saveStatus.textContent = 'Loaded';
  },
  ensureHexColor(c) {
    // Convert hsl to hex if necessary (very basic)
    if (c.startsWith('#')) return c;
    // naive parse hsl(h s% l%)
    try {
      const m = c.match(/hsl\\((\\d+)\\s+(\\d+)%\\s+(\\d+)%\\)/i);
      if (m) {
        let [_,h,s,l] = m; h=+h; s=+s/100; l=+l/100;
        const a = s * Math.min(l,1-l);
        const f = n => {
          const k = (n + h/30) % 12;
            const color = l - a * Math.max(Math.min(k-3, 9-k, 1), -1);
            return Math.round(255 * color).toString(16).padStart(2,'0');
        };
        return '#'+f(0)+f(8)+f(4);
      }
    } catch {}
    return '#4da3ff';
  },
  applyEditorColor() {
    if (!this.selectedNote) return;
    const col = this.selectedNote.color;
    this.editorForm.style.setProperty('--note-color', col);
    this.editorForm.style.boxShadow = `0 0 0 1px var(--border), 0 0 0 2px ${col}33, 0 0 40px -10px ${col}55`;
  },
  handleEdit() {
    if (!this.selectedNote) return;
    this.dirty = true;
    this.saveStatus.textContent = 'Editing...';
    this.selectedNote.title = this.noteTitle.value || 'Untitled';
    this.selectedNote.content = this.noteContent.value;
    this.selectedNote.tags = this.noteTags.value.split(',').map(t=>t.trim()).filter(Boolean);
    this.selectedNote.updatedAt = nowISO();
    this.renderNotes(); // partial update
    this.refreshTags();
    this.refreshPinnedList();
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(()=> this.autoSave(), 700);
  },
  autoSave() {
    if (!this.dirty) return;
    this.persist();
    this.saveStatus.textContent = 'Saved ✔';
    this.dirty = false;
  },
  forceSave() {
    this.autoSave();
    toast('Saved');
  },
  saveNoteMeta() {
    this.selectedNote.updatedAt = nowISO();
    this.persist();
  },
  persist() {
    if (!this.currentUser) return;
    storage.saveUserNotes(this.currentUser, this.notes);
  },
  filterNotes() {
    const term = this.searchTerm.toLowerCase();
    this.filteredNotes = this.notes.filter(n=>{
      if (this.tagFilter && !n.tags.includes(this.tagFilter)) return false;
      if (!term) return true;
      return n.title.toLowerCase().includes(term)
        || n.content.toLowerCase().includes(term)
        || n.tags.some(t=> t.toLowerCase().includes(term.replace(/^#/,'').trim()));
    });
    this.renderNotes();
  },
  renderNotes() {
    const arr = this.filteredNotes.length ? this.filteredNotes : (this.searchTerm || this.tagFilter ? [] : this.notes);
    const list = arr.length ? arr : (this.searchTerm || this.tagFilter ? [] : this.notes);
    const toRender = this.filteredNotes.length ? this.filteredNotes : this.notes;
    const termActive = !!(this.searchTerm || this.tagFilter);
    const final = termActive ? this.filteredNotes : this.notes;
    const notes = final;
    // Sort pinned at top
    notes.sort((a,b)=> (b.pinned - a.pinned) || (new Date(b.updatedAt) - new Date(a.updatedAt)));
    this.notesContainer.innerHTML = '';
    notes.forEach(n=>{
      const card = this.buildNoteCard(n);
      this.notesContainer.appendChild(card);
    });
    const count = this.filteredNotes.length || (this.searchTerm||this.tagFilter ? 0 : this.notes.length);
    if (this.searchTerm || this.tagFilter) {
      this.searchCount.textContent = `${this.filteredNotes.length} result${this.filteredNotes.length!==1?'s':''}`;
    } else {
      this.searchCount.textContent = `${this.notes.length} note${this.notes.length!==1?'s':''}`;
    }
  },
  buildNoteCard(note) {
    const tpl = qs('#note-card-template').content.cloneNode(true);
    const card = tpl.querySelector('.note-card');
    card.dataset.id = note.id;
    card.dataset.pinned = note.pinned;
    card.style.background = `linear-gradient(160deg,${note.color}22,rgba(255,255,255,0.05))`;
    card.querySelector('.title').textContent = note.title;
    card.querySelector('.snippet').textContent = note.content.slice(0,280);
    const tagUl = card.querySelector('.tags');
    note.tags.slice(0,4).forEach(t=>{
      const li = document.createElement('li');
      li.textContent = '#'+t;
      tagUl.appendChild(li);
    });
    card.querySelector('.updated').textContent = formatSince(note.updatedAt);
    card.addEventListener('click', (e)=>{
      if (e.target.closest('.pin')) return;
      this.selectNote(note.id);
    });
    const pinBtn = card.querySelector('.pin');
    pinBtn.addEventListener('click', e=>{
      e.stopPropagation();
      note.pinned = !note.pinned;
      this.persist();
      this.renderNotes();
      this.refreshPinnedList();
      if (this.selectedNote && this.selectedNote.id === note.id) {
        this.pinBtn.classList.toggle('active', note.pinned);
      }
    });
    // Drag & drop
    card.addEventListener('dragstart', e=>{
      e.dataTransfer.setData('text/plain', note.id);
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', ()=>{
      card.classList.remove('dragging');
    });
    card.addEventListener('dragover', e=>{
      e.preventDefault();
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', ()=>{
      card.classList.remove('drag-over');
    });
    card.addEventListener('drop', e=>{
      e.preventDefault();
      card.classList.remove('drag-over');
      const draggedId = e.dataTransfer.getData('text/plain');
      if (draggedId === note.id) return;
      this.reorderNotes(draggedId, note.id);
    });
    return card;
  },
  reorderNotes(draggedId, targetId) {
    const fromIdx = this.notes.findIndex(n=> n.id === draggedId);
    const toIdx = this.notes.findIndex(n=> n.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = this.notes.splice(fromIdx,1);
    this.notes.splice(toIdx,0,moved);
    this.persist();
    this.renderNotes();
  },
  refreshTags() {
    const tagCounts = {};
    this.notes.forEach(n=> {
      n.tags.forEach(t=> {
        tagCounts[t] = (tagCounts[t]||0)+1;
      });
    });
    this.tagList.innerHTML = '';
    Object.entries(tagCounts).sort((a,b)=> b[1]-a[1]).slice(0,60).forEach(([tag,count])=>{
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.textContent = `#${tag}`;
      if (this.tagFilter === tag) btn.classList.add('active');
      const cnt = document.createElement('span');
      cnt.textContent = count;
      btn.appendChild(cnt);
      btn.addEventListener('click', ()=>{
        this.tagFilter = (this.tagFilter === tag) ? null : tag;
        this.filterNotes();
        this.refreshTags();
      });
      li.appendChild(btn);
      this.tagList.appendChild(li);
    });
  },
  refreshPinnedList() {
    this.pinnedList.innerHTML = '';
    this.notes.filter(n=> n.pinned).slice(0,30).forEach(n=>{
      const li = document.createElement('li');
      li.textContent = n.title.slice(0,30);
      const dot = document.createElement('span');
      dot.style.background = n.color;
      dot.style.width = '8px';
      dot.style.height = '8px';
      dot.style.borderRadius = '50%';
      dot.style.flexShrink='0';
      li.appendChild(dot);
      li.addEventListener('click', ()=> this.selectNote(n.id));
      this.pinnedList.appendChild(li);
    });
  },
  updateWordCount() {
    const text = this.noteContent.value;
    const words = text.trim().split(/\\s+/).filter(Boolean).length;
    const chars = text.length;
    this.wordCount.textContent = `${words}w • ${chars}c`;
  },
  exportNotes() {
    if (!this.currentUser) return;
    const data = {
      user: this.currentUser,
      exportedAt: nowISO(),
      notes: this.notes
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `neon-notes-${this.currentUser}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=> URL.revokeObjectURL(url), 1000);
    toast('Notes exported');
  },
  importNotes(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.notes || data)) {
          throw new Error('Invalid file');
        }
        const imported = data.notes || data;
        const existingIds = new Set(this.notes.map(n=> n.id));
        let merged = 0;
        imported.forEach(n=>{
          if (!n.id || existingIds.has(n.id)) {
            // assign new ID to avoid collision
            n.id = uid();
          }
          this.notes.push(n);
          merged++;
        });
        this.persist();
        this.renderNotes();
        this.refreshTags();
        this.refreshPinnedList();
        toast(`Imported ${merged} notes`);
      } catch(err) {
        console.error(err);
        toast('Import failed');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file);
  },
  toggleTheme() {
    const root = document.documentElement;
    const light = root.classList.toggle('light');
    this.prefs.theme = light ? 'light' : 'dark';
    if (this.currentUser) storage.savePrefs(this.currentUser, this.prefs);
  },
  applyThemePref() {
    if (this.prefs.theme === 'light') {
      document.documentElement.classList.add('light');
    } else {
      document.documentElement.classList.remove('light');
    }
  },
  updateOfflineStatus() {
    const online = navigator.onLine;
    this.offlineStatus.textContent = online ? 'Online' : 'Offline';
    this.offlineStatus.className = online ? 'badge online' : 'badge offline';
  }
};

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, timeout=2800) {
  const el = qs('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=> {
    el.classList.remove('show');
  }, timeout);
}

/* ---------- Initialize ---------- */
app.init();

/* Accessibility enhancements */
document.addEventListener('keyup', e=>{
  if (e.key === 'Escape') {
    app.menu.classList.remove('show');
  }
});

/* Expose for debugging */
window.NeonNotesApp = app;