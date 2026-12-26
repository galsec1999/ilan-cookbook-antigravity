/* המטבח של אילן — אפליקציית ספר מתכונים עברית (PWA) */
(() => {
  'use strict';

  const PAGE_SIZE = 48;
  const STORAGE_KEY = 'ilan_cb_personal_v1';
  const IDB_NAME = 'ilan_cookbook_idb_v1';
  const IDB_STORE = 'custom_recipes';
  const PUBLIC_BASE_URL = 'https://galsec1999.github.io/ilan-cookbook-antigravity/';

  const CUISINE_LABELS = {
    japanese: 'יפני',
    chinese: 'סיני',
    israeli: 'ישראלי ועדות',
    indian: 'הודי וחריף',
    world: 'מטבחים בעולם',
  };

  const SPICE_META = {
    0: { label: 'עדין (ללא חריפות)', short: '', tagClass: '' },
    1: { label: 'פיקנטי עדין', short: '🌶️ פיקנטי', tagClass: 'card-tag-spice-1' },
    2: { label: 'חריף', short: '🌶️🌶️ חריף', tagClass: 'card-tag-spice-2' },
    3: { label: 'חריף אש', short: '🔥 חריף אש', tagClass: 'card-tag-spice-3' },
  };

  function getRecipeDisplayVisual(r) {
    const fallbackImg = r.image || './assets/images/stew-pot.webp';
    // Show real YouTube food photo on cards when exactMatch is true; show crisp single-dish watercolor when close technique match so the grid stays visually rich & distinct
    const hasExactYtThumb = Boolean(r.video && r.video.verified && r.video.exactMatch && r.video.thumb && !r.isLocal);
    if (hasExactYtThumb) {
      return {
        src: r.video.thumb,
        fallback: fallbackImg,
        isVideoThumb: true,
        badgeText: `תמונה מהסרטון · ${r.video.creator || 'YouTube'}`,
        alt: `תמונת תצוגה מתוך הסרטון של ${r.video.creator || 'YouTube'} — ${r.title}`,
      };
    }
    return {
      src: fallbackImg,
      fallback: './assets/images/stew-pot.webp',
      isVideoThumb: false,
      badgeText: r.imageKind || 'איור מנה להמחשה',
      alt: r.imageAlt || r.title,
    };
  }

  // --- Application State ---
  const state = {
    baseRecipes: [],
    publicAdditions: [],
    customRecipes: [],
    chapters: [],
    chapterMap: new Map(),
    guides: [],
    glossary: [],
    glossaryMap: new Map(),
    glossaryRegex: null,
    report: null,

    // UI & Filters
    activeView: 'recipes',
    previousView: 'recipes',
    savedScrollY: 0,
    activeRecipeId: null,
    activeCuisine: 'all',
    searchQuery: '',
    selectedChapter: '',
    spiceFilter: 'all',
    sortBy: 'default',
    quickFilters: new Set(),
    visibleCount: PAGE_SIZE,
    activeGuideId: 'guide-pantry',
    shopGroupByAisle: true,

    // Personal (device-only, never shared in public links)
    personal: {
      favorites: [],
      notes: {},
      ratings: {},
      checkedSteps: {},
      checkedIngredients: {},
      shopping: [],
      mealPlan: { name: 'הארוחה שלי', items: [] },
      fontScale: 1,
    },

    // Modals / Helpers
    editingImageDataUrl: null,
    cookingMode: { open: false, recipe: null, stepIdx: 0, timerId: null, timerSec: 0, wakeLock: null },
    glossaryReturnTarget: null,
    pendingImportData: null,
    deferredInstallPrompt: null,
    waitingWorker: null,
    activeSpeakBtn: null,
  };

  // --- Utility Helpers ---
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function showToast(msg, duration = 2800) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function confirmDialog(title, message) {
    return new Promise((resolve) => {
      const modal = $('#modal-confirm');
      $('#confirm-title').textContent = title;
      $('#confirm-message').textContent = message;
      modal.classList.remove('hidden');

      const cleanup = (val) => {
        modal.classList.add('hidden');
        $('#confirm-ok').removeEventListener('click', onOk);
        $('#confirm-cancel').removeEventListener('click', onCancel);
        resolve(val);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);
      $('#confirm-ok').addEventListener('click', onOk);
      $('#confirm-cancel').addEventListener('click', onCancel);
    });
  }

  function getCanonicalBaseUrl() {
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      return location.origin + location.pathname;
    }
    return PUBLIC_BASE_URL;
  }

  function getPublicShareUrl(recipeId) {
    const base = getCanonicalBaseUrl();
    return recipeId ? `${base}?recipe=${encodeURIComponent(recipeId)}` : base;
  }

  function generateQrSvgString(text) {
    try {
      if (typeof window.qrcode !== 'function') return '';
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ scalable: true, margin: 2 });
    } catch (_) {
      return '';
    }
  }

  // --- Persistence: localStorage + IndexedDB ---
  function loadPersonalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const rawMeal = parsed.mealPlan && typeof parsed.mealPlan === 'object' ? parsed.mealPlan : null;
        state.personal = {
          favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
          notes: parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
          ratings: parsed.ratings && typeof parsed.ratings === 'object' ? parsed.ratings : {},
          checkedSteps: parsed.checkedSteps && typeof parsed.checkedSteps === 'object' ? parsed.checkedSteps : {},
          checkedIngredients: parsed.checkedIngredients && typeof parsed.checkedIngredients === 'object' ? parsed.checkedIngredients : {},
          shopping: Array.isArray(parsed.shopping) ? parsed.shopping : [],
          mealPlan: {
            name: (rawMeal && typeof rawMeal.name === 'string' && rawMeal.name.trim()) ? rawMeal.name : 'הארוחה שלי',
            items: (rawMeal && Array.isArray(rawMeal.items))
              ? rawMeal.items.filter((x) => x && typeof x.id === 'string').map((x) => ({ id: x.id, scale: Number(x.scale) || 1 }))
              : [],
          },
          fontScale: typeof parsed.fontScale === 'number' ? Math.min(1.4, Math.max(0.85, parsed.fontScale)) : 1,
        };
      }
    } catch (_) { /* ignore storage restrictions */ }
    applyFontScale();
  }

  function savePersonalState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.personal));
    } catch (_) {
      showToast('לא ניתן לשמור הגדרות מקומיות בדפדפן זה');
    }
    updateBadges();
  }

  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('No IDB'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadCustomRecipes() {
    try {
      const db = await openIdb();
      const items = await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      state.customRecipes = items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    } catch (_) {
      // Fallback to localStorage
      try {
        const raw = localStorage.getItem('ilan_cb_custom_fallback');
        state.customRecipes = raw ? JSON.parse(raw) : [];
      } catch (__) {
        state.customRecipes = [];
      }
    }
  }

  async function saveCustomRecipeToDb(recipe) {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(recipe);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      const list = state.customRecipes.filter((r) => r.id !== recipe.id);
      list.unshift(recipe);
      localStorage.setItem('ilan_cb_custom_fallback', JSON.stringify(list));
    }
  }

  async function deleteCustomRecipeFromDb(id) {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      const list = state.customRecipes.filter((r) => r.id !== id);
      localStorage.setItem('ilan_cb_custom_fallback', JSON.stringify(list));
    }
  }

  async function clearAllCustomRecipesInDb() {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      localStorage.removeItem('ilan_cb_custom_fallback');
    }
  }

  function getAllRecipes() {
    return [...state.customRecipes, ...state.publicAdditions, ...state.baseRecipes];
  }

  function findRecipeById(id) {
    return getAllRecipes().find((r) => r.id === id) || null;
  }

  // --- Glossary Inline Linking (Item 12) ---
  function prepareGlossaryLinker() {
    state.glossaryMap.clear();
    const terms = [];
    for (const g of state.glossary) {
      state.glossaryMap.set(g.term, g);
      terms.push(g.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    }
    terms.sort((a, b) => b.length - a.length);
    state.glossaryRegex = terms.length ? new RegExp(`(${terms.join('|')})`, 'g') : null;
  }

  function linkGlossaryTerms(plainText, stepAnchorId) {
    const safe = esc(plainText);
    if (!state.glossaryRegex) return safe;
    const seen = new Set();
    return safe.replace(state.glossaryRegex, (match) => {
      if (seen.has(match) || !state.glossaryMap.has(match)) return match;
      seen.add(match);
      const g = state.glossaryMap.get(match);
      return `<button type="button" class="glossary-link" data-glossary-id="${esc(g.id)}" data-return-step="${esc(stepAnchorId || '')}" title="לחץ להסבר על ${esc(match)}">${match}</button>`;
    });
  }

  function openGlossaryModal(glossaryId, returnStepId) {
    const g = state.glossary.find((item) => item.id === glossaryId);
    if (!g) return;
    state.glossaryReturnTarget = returnStepId || null;
    $('#glossary-modal-title').textContent = `מונח בישול: ${g.term}`;
    $('#glossary-modal-body').innerHTML = `
      <p><strong>${esc(g.short)}</strong></p>
      <p>${esc(g.detail)}</p>
    `;
    const retBtn = $('#btn-glossary-return');
    retBtn.textContent = returnStepId ? '↩ חזרה לאותו שלב במתכון' : 'סגור';
    $('#modal-glossary').classList.remove('hidden');
  }

  // --- Font Scale (Item 16) ---
  function applyFontScale() {
    document.documentElement.style.setProperty('--font-scale', String(state.personal.fontScale));
  }

  function changeFontScale(delta) {
    const next = delta === 0 ? 1 : Math.round((state.personal.fontScale + delta) * 100) / 100;
    state.personal.fontScale = Math.min(1.4, Math.max(0.85, next));
    applyFontScale();
    savePersonalState();
    showToast(`גודל טקסט: ${Math.round(state.personal.fontScale * 100)}%`);
  }

  // --- Filtering & Sorting Across Entire 1,001-Recipe Cookbook ---
  function getFilteredRecipes() {
    const q = state.searchQuery.trim().toLowerCase();
    const list = getAllRecipes().filter((r) => {
      const spice = Number(r.spiceLevel || 0);

      if (state.activeCuisine === 'custom') {
        if (!r.isLocal) return false;
      } else if (state.activeCuisine !== 'all') {
        if (r.cuisine !== state.activeCuisine) return false;
      }

      if (state.selectedChapter && !(r.chapters || []).includes(state.selectedChapter)) {
        return false;
      }

      // Dedicated Spice Level Filter
      if (state.spiceFilter === '0' && spice !== 0) return false;
      if (state.spiceFilter === '1+' && spice < 1) return false;
      if (state.spiceFilter === '2+' && spice < 2) return false;
      if (state.spiceFilter === '3' && spice < 3) return false;

      if (state.quickFilters.has('spicy') && spice < 2) return false;
      if (state.quickFilters.has('fiery') && spice < 3) return false;
      if (state.quickFilters.has('quick') && (r.prepMin + r.cookMin) > 20) return false;
      if (state.quickFilters.has('airfryer') && !(r.chapters || []).includes('ch-airfryer')) return false;
      if (state.quickFilters.has('onepot') && !(r.chapters || []).includes('ch-one-pot')) return false;
      if (state.quickFilters.has('veg') && !(r.chapters || []).includes('ch-veg')) return false;
      if (state.quickFilters.has('fish') && !(r.chapters || []).includes('ch-fish')) return false;
      if (state.quickFilters.has('video') && !(r.video && r.video.verified && r.video.url)) return false;
      if (state.quickFilters.has('exact-video') && !(r.video && r.video.verified && r.video.exactMatch && r.video.url)) return false;

      if (q) {
        const hay = [
          r.title,
          r.subtitle,
          r.subCuisine,
          CUISINE_LABELS[r.cuisine] || '',
          r.spiceLabel || (SPICE_META[spice]?.label || ''),
          spice >= 2 ? 'חריף חריפה חריפים' : '',
          spice >= 3 ? 'חריף אש לוהט' : '',
          r.equipment || '',
          ...(r.ingredients || []).flatMap((g) => g.items || []),
          ...(r.chapters || []).map((cid) => state.chapterMap.get(cid)?.title || ''),
        ].join(' ').toLowerCase();
        const tokens = q.split(/\s+/).filter(Boolean);
        for (const tok of tokens) {
          if (!hay.includes(tok)) return false;
        }
      }
      return true;
    });

    // Dedicated Sorting (Spice Desc/Asc, Exact Video First, Fastest, Alphabetical)
    if (state.sortBy === 'spice-desc') {
      list.sort((a, b) => (Number(b.spiceLevel || 0) - Number(a.spiceLevel || 0)) || ((b.video?.exactMatch ? 1 : 0) - (a.video?.exactMatch ? 1 : 0)));
    } else if (state.sortBy === 'spice-asc') {
      list.sort((a, b) => Number(a.spiceLevel || 0) - Number(b.spiceLevel || 0));
    } else if (state.sortBy === 'video-first') {
      list.sort((a, b) => ((b.video?.exactMatch ? 1 : 0) - (a.video?.exactMatch ? 1 : 0)) || (Number(b.spiceLevel || 0) - Number(a.spiceLevel || 0)));
    } else if (state.sortBy === 'time-asc') {
      list.sort((a, b) => ((a.prepMin || 0) + (a.cookMin || 0)) - ((b.prepMin || 0) + (b.cookMin || 0)));
    } else if (state.sortBy === 'title-asc') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'he'));
    }

    return list;
  }

  // --- Rendering: Counts & Badges ---
  function updateBadges() {
    const all = getAllRecipes();
    const baseCount = state.baseRecipes.length;
    const pubCount = state.publicAdditions.length;
    const customCount = state.customRecipes.length;
    const counts = { japanese: 0, chinese: 0, israeli: 0, indian: 0, world: 0 };
    for (const r of [...state.baseRecipes, ...state.publicAdditions, ...state.customRecipes]) {
      if (counts[r.cuisine] !== undefined) counts[r.cuisine] += 1;
    }

    $('#cnt-all').textContent = all.length;
    $('#cnt-japanese').textContent = counts.japanese;
    $('#cnt-chinese').textContent = counts.chinese;
    $('#cnt-israeli').textContent = counts.israeli;
    if ($('#cnt-indian')) $('#cnt-indian').textContent = counts.indian;
    $('#cnt-world').textContent = counts.world;
    $('#cnt-custom').textContent = customCount;
    $('#header-count-sub').textContent = `${baseCount + pubCount}${customCount ? ` + ${customCount} אישיים` : ''} מתכונים · 100% עם סרטון`;

    const favCount = state.personal.favorites.length;
    if ($('#fav-count-desktop')) $('#fav-count-desktop').textContent = favCount;
    if ($('#cnt-favs-bar')) $('#cnt-favs-bar').textContent = favCount;

    const mealCount = (state.personal.mealPlan?.items || []).length;
    if ($('#meal-count-desktop')) $('#meal-count-desktop').textContent = mealCount;
    const mealMob = $('#meal-badge-mob');
    if (mealMob) {
      mealMob.textContent = mealCount;
      mealMob.classList.toggle('hidden', mealCount === 0);
    }

    const remainingShop = state.personal.shopping.filter((i) => !i.bought).length;
    if ($('#shop-count-desktop')) $('#shop-count-desktop').textContent = remainingShop;
    const mobBadge = $('#shop-badge-mob');
    if (mobBadge) {
      mobBadge.textContent = remainingShop;
      mobBadge.classList.toggle('hidden', remainingShop === 0);
    }
  }

  function isInMealPlan(recipeId) {
    return (state.personal.mealPlan?.items || []).some((x) => x.id === recipeId);
  }

  // --- Rendering: Recipe Card ---
  function renderRecipeCardHtml(r) {
    const isFav = state.personal.favorites.includes(r.id);
    const inMeal = isInMealPlan(r.id);
    const rating = state.personal.ratings[r.id] || 0;
    const hasVideo = Boolean(r.video && r.video.verified && r.video.url);
    const timeText = r.totalMin > 0 ? `${r.totalMin} דק׳` : `${(r.prepMin || 0) + (r.cookMin || 0)} דק׳`;
    const kcal = r.nutrition && r.nutrition.kcal ? `${r.nutrition.kcal} קל׳` : 'קלוריות: לא ידוע';
    const spice = Number(r.spiceLevel || 0);
    const spiceMeta = SPICE_META[spice] || SPICE_META[0];
    const vis = getRecipeDisplayVisual(r);

    return `
      <article class="recipe-card" data-recipe-id="${esc(r.id)}">
        <div class="card-media" data-open-recipe="${esc(r.id)}">
          <img src="${esc(vis.src)}" class="${vis.isVideoThumb ? 'yt-thumb-crop' : ''}" data-fallback="${esc(vis.fallback)}" onerror="if(this.dataset.fallback && this.src !== this.dataset.fallback){this.onerror=null;this.classList.remove('yt-thumb-crop');this.src=this.dataset.fallback;}" alt="${esc(vis.alt)}" loading="lazy" width="480" height="360">
          <div class="card-badge-row">
            <div class="card-badge-stack">
              ${r.isLocal ? '<span class="card-tag card-tag-custom">מתכון אישי</span>' : ''}
              ${spice >= 1 ? `<span class="card-tag ${spiceMeta.tagClass}">${esc(spiceMeta.short)}</span>` : ''}
              ${hasVideo ? `<span class="card-tag card-tag-video">${r.video.exactMatch ? '▶ סרטון ישיר' : '▶ סרטון תואם'}</span>` : ''}
              ${r.isSignature ? '<span class="card-tag">★ פתיחת הספר</span>' : ''}
            </div>
            <button type="button" class="card-fav-btn" data-toggle-fav="${esc(r.id)}" aria-label="${isFav ? 'הסר מהמועדפים' : 'שמור במועדפים'}" title="${isFav ? 'הסר מהמועדפים' : 'שמור במועדפים'}">${isFav ? '❤️' : '🤍'}</button>
          </div>
          <span class="card-illus-note ${vis.isVideoThumb ? 'is-video-thumb' : ''}">${esc(vis.badgeText)}</span>
        </div>
        <div class="card-body" data-open-recipe="${esc(r.id)}">
          <div class="card-cuisine">${esc(CUISINE_LABELS[r.cuisine] || r.cuisine)} · ${esc(r.subCuisine || '')}</div>
          <h3 class="card-title">${esc(r.title)}</h3>
          <p class="card-sub">${esc(r.subtitle || '')}</p>
          <div class="card-meta">
            <span>⏱ ${esc(timeText)}</span>
            <span>🍽 ${esc(r.servings || 4)} מנות</span>
            <span>🔥 ${esc(kcal)}</span>
            ${rating ? `<span>⭐ ${rating}/5</span>` : ''}
          </div>
        </div>
        <div class="card-action-bar">
          ${hasVideo
            ? `<a href="${esc(r.video.url)}" target="_blank" rel="noopener noreferrer" class="card-act-btn card-act-video" aria-label="צפייה בסרטון ההדרכה עבור ${esc(r.title)}" onclick="event.stopPropagation()">▶ צפה בסרטון</a>`
            : `<button type="button" class="card-act-btn card-act-video" data-open-recipe="${esc(r.id)}">📖 פתח מתכון</button>`}
          <button type="button" class="card-act-btn card-act-meal ${inMeal ? 'in-meal' : ''}" data-toggle-meal="${esc(r.id)}" aria-pressed="${inMeal ? 'true' : 'false'}" aria-label="${inMeal ? 'הסר מהארוחה שלי' : 'הוסף לארוחה שלי'}">${inMeal ? '✓ בארוחה' : '+ לארוחה'}</button>
        </div>
      </article>
    `;
  }

  function renderRecipesGrid() {
    const filtered = getFilteredRecipes();
    const slice = filtered.slice(0, state.visibleCount);
    const grid = $('#recipes-grid');

    // Hide signature hero when actively filtering/searching/sorting so results are immediately visible
    const isFiltering = Boolean(
      state.searchQuery.trim()
      || state.selectedChapter
      || state.spiceFilter !== 'all'
      || state.sortBy !== 'default'
      || state.quickFilters.size > 0
      || state.activeCuisine !== 'all'
    );
    $('#hero-kaito').classList.toggle('hidden', isFiltering);

    if (slice.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h3>לא נמצאו מתכונים התואמים לסינון הנוכחי</h3>
          <p>נסו מילת חיפוש אחרת או לחצו על ״איפוס מסננים״ כדי להציג שוב את כל ${getAllRecipes().length} המתכונים.</p>
          <button type="button" class="btn btn-primary" id="btn-empty-reset">איפוס מסננים</button>
        </div>
      `;
      $('#btn-empty-reset')?.addEventListener('click', resetFilters);
    } else {
      grid.innerHTML = slice.map(renderRecipeCardHtml).join('');
    }

    const totalAll = getAllRecipes().length;
    $('#results-summary').textContent = `נמצאו ${filtered.length} מתכונים מתוך ${totalAll} · מוצגים כעת ${slice.length}`;

    const loadMoreBtn = $('#btn-load-more');
    const remaining = filtered.length - slice.length;
    if (remaining > 0) {
      const nextBatch = Math.min(PAGE_SIZE, remaining);
      loadMoreBtn.textContent = `הצג עוד ${nextBatch} מתכונים (נשארו ${remaining})`;
      loadMoreBtn.classList.remove('hidden');
      $('#pagination-info').textContent = `מוצגים ${slice.length} מתוך ${filtered.length}`;
    } else {
      loadMoreBtn.classList.add('hidden');
      $('#pagination-info').textContent = filtered.length ? `הוצגו כל ${filtered.length} התוצאות` : '';
    }
  }

  // --- Rendering: Recipe Detail View ---
  function openRecipe(recipeId, { pushUrl = true } = {}) {
    const r = findRecipeById(recipeId);
    if (!r) {
      showToast('המתכון המבוקש לא נמצא');
      return;
    }

    if (state.activeView !== 'detail') {
      state.previousView = state.activeView;
      state.savedScrollY = window.scrollY;
    }
    state.activeRecipeId = r.id;
    switchView('detail', { skipScrollReset: false });

    if (pushUrl && !r.isLocal) {
      const nextUrl = `?recipe=${encodeURIComponent(r.id)}`;
      if (location.search !== nextUrl) {
        history.pushState({ recipeId: r.id }, '', nextUrl);
      }
    }

    renderRecipeDetail(r);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function closeRecipeDetail() {
    state.activeRecipeId = null;
    if (location.search.includes('recipe=')) {
      history.pushState({}, '', location.pathname);
    }
    switchView(state.previousView || 'recipes', { skipScrollReset: true });
    requestAnimationFrame(() => {
      window.scrollTo({ top: state.savedScrollY || 0, behavior: 'instant' });
    });
  }

  function renderRecipeDetail(r) {
    const isFav = state.personal.favorites.includes(r.id);
    const rating = state.personal.ratings[r.id] || 0;
    const note = state.personal.notes[r.id] || '';
    const doneSteps = new Set(state.personal.checkedSteps[r.id] || []);
    const doneIngs = new Set(state.personal.checkedIngredients[r.id] || []);

    const chapChips = (r.chapters || []).map((cid) => {
      const ch = state.chapterMap.get(cid);
      return ch ? `<button type="button" class="tag-chip" data-jump-chapter="${esc(cid)}">${esc(ch.icon)} ${esc(ch.title)}</button>` : '';
    }).join('');

    let ingIdx = 0;
    const ingHtml = (r.ingredients || []).map((grp) => `
      <div class="ing-group-title">${esc(grp.group)}</div>
      <ul class="check-list">
        ${(grp.items || []).map((item) => {
          const key = `i${ingIdx++}`;
          const checked = doneIngs.has(key);
          return `
            <li class="${checked ? 'checked' : ''}">
              <input type="checkbox" data-ing-key="${key}" ${checked ? 'checked' : ''} aria-label="סימון מצרך">
              <span>${linkGlossaryTerms(item, 'sec-ingredients')}</span>
            </li>
          `;
        }).join('')}
      </ul>
    `).join('');

    const stepsHtml = (r.steps || []).map((st, idx) => {
      const stepAnchor = `step-${r.id}-${idx + 1}`;
      const isDone = doneSteps.has(idx);
      return `
        <li class="step-item ${isDone ? 'done' : ''}" id="${esc(stepAnchor)}">
          <div class="step-head">
            <span class="step-num">${idx + 1}</span>
            <span class="step-title">${esc(st.title || `שלב ${idx + 1}`)}</span>
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:0.86rem;">
              <input type="checkbox" data-step-idx="${idx}" ${isDone ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--success);">
              בוצע
            </label>
          </div>
          <p class="step-text">${linkGlossaryTerms(st.text, stepAnchor)}</p>
          ${st.readiness ? `<div class="step-readiness"><strong>סימן מוכנות:</strong> ${linkGlossaryTerms(st.readiness, stepAnchor)}</div>` : ''}
        </li>
      `;
    }).join('');

    const nutr = r.nutrition || {};
    const fmtVal = (v, unit = '') => (v === null || v === undefined || v === '' ? 'לא ידוע' : `${v}${unit}`);

    const hasVerifiedVideo = Boolean(r.video && r.video.verified && r.video.url);
    const inMeal = isInMealPlan(r.id);
    const videoQrInline = hasVerifiedVideo ? generateQrSvgString(r.video.url) : '';
    const vis = getRecipeDisplayVisual(r);
    const spice = Number(r.spiceLevel || 0);
    const spiceMeta = SPICE_META[spice] || SPICE_META[0];
    const spiceLabel = r.spiceLabel || spiceMeta.label;

    const detailEl = $('#view-detail');
    detailEl.innerHTML = `
      <div class="detail-top-bar">
        <button type="button" class="btn btn-outline" id="btn-back-list">→ חזרה לרשימה</button>
        <div class="detail-actions">
          ${hasVerifiedVideo ? `<a href="${esc(r.video.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="background:#DC2626;border-color:#B91C1C;">▶ צפה בסרטון</a>` : ''}
          <button type="button" class="btn btn-primary" id="btn-start-cooking">👨‍🍳 מצב בישול</button>
          <button type="button" class="btn ${inMeal ? 'btn-wa' : 'btn-outline'}" id="btn-detail-meal">${inMeal ? '✓ בארוחה שלי' : '+ הוסף לארוחה'}</button>
          <button type="button" class="btn btn-outline" id="btn-detail-speak">🔊 הקרא מתכון</button>
          <button type="button" class="btn btn-outline" id="btn-detail-fav">${isFav ? '❤️ במועדפים' : '🤍 למועדפים'}</button>
          <button type="button" class="btn btn-outline" id="btn-detail-share">🔗 שיתוף</button>
          ${r.isLocal ? `
            <button type="button" class="btn btn-outline" id="btn-detail-edit">✏️ עריכה</button>
            <button type="button" class="btn btn-outline" id="btn-detail-export-pub">🌍 ייצוא למהדורה הציבורית</button>
            <button type="button" class="btn btn-danger-ghost" id="btn-detail-delete">🗑️ מחיקה</button>
          ` : ''}
        </div>
      </div>

      <article class="detail-hero">
        <div class="detail-media">
          <img src="${esc(vis.src)}" class="${vis.isVideoThumb ? 'yt-thumb-crop' : ''}" data-fallback="${esc(vis.fallback)}" onerror="if(this.dataset.fallback && this.src !== this.dataset.fallback){this.onerror=null;this.classList.remove('yt-thumb-crop');this.src=this.dataset.fallback;}" alt="${esc(vis.alt)}">
          <span class="media-badge">${esc(vis.badgeText)}${!vis.isVideoThumb ? ` · ${esc(r.imageCredit || 'המטבח של אילן')}` : ''}</span>
        </div>
        <div class="detail-header-body">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:4px;">
            <span class="card-cuisine" style="margin:0;">${esc(CUISINE_LABELS[r.cuisine] || r.cuisine)} · ${esc(r.subCuisine || '')}${r.isLocal ? ' · מתכון אישי (נשמר במכשיר)' : ''}</span>
            <span class="spice-pill-inline level-${spice}">${spice >= 3 ? '🔥' : (spice >= 1 ? '🌶️' : '❄️')} ${esc(spiceLabel)}</span>
          </div>
          <h1>${esc(r.title)}</h1>
          <p class="hero-story">${esc(r.subtitle || '')}</p>
          <div class="detail-stats">
            <div class="stat-box"><span class="stat-label">מנות</span><span class="stat-val">${esc(r.servings || 4)}</span></div>
            <div class="stat-box"><span class="stat-label">זמן הכנה</span><span class="stat-val">${esc(r.prepMin || 0)} דק׳</span></div>
            <div class="stat-box"><span class="stat-label">בישול / אפייה</span><span class="stat-val">${esc(r.cookMin || 0)} דק׳</span></div>
            <div class="stat-box"><span class="stat-label">המתנה / סה״כ</span><span class="stat-val">${r.restMin ? `${r.restMin} / ` : ''}${esc(r.totalMin || (r.prepMin + r.cookMin))} דק׳</span></div>
          </div>
          ${r.equipment ? `<p class="small-note"><strong>ציוד נדרש:</strong> ${esc(r.equipment)}</p>` : ''}
          ${(r.spiceTip || r.servingPairing) ? `
            <div class="spice-banner-box ${spice === 0 ? 'mild' : ''}">
              ${r.spiceTip ? `<div style="margin-bottom:4px;"><strong>🌶️ שליטה ואיזון חריפות:</strong> ${esc(r.spiceTip)}</div>` : ''}
              ${r.servingPairing ? `<div><strong>🍽️ המלצת הגשה:</strong> ${esc(r.servingPairing)}</div>` : ''}
            </div>
          ` : ''}
          <div class="tag-list">${chapChips}</div>
        </div>
      </article>

      <div class="detail-layout">
        <!-- Left/Side Column: Ingredients + Nutrition + Personal -->
        <div>
          <section class="detail-card" id="sec-ingredients">
            <h2>
              <span>🧾 מצרכים לפי סדר השימוש</span>
              <button type="button" class="btn btn-sm btn-primary" id="btn-add-to-shop">+ לקניות</button>
            </h2>
            ${ingHtml}
            <p class="small-note" style="margin-top:10px;">סמנו מצרכים שכבר יש בבית — הכפתור ״+ לקניות״ יוסיף רק את המצרכים שעדיין לא סומנו.</p>
          </section>

          <section class="detail-card">
            <h2>📊 ערכים תזונתיים למנה</h2>
            <div class="nutrition-grid">
              <div class="nutr-box"><strong>${esc(fmtVal(nutr.kcal))}</strong><span>קלוריות</span></div>
              <div class="nutr-box"><strong>${esc(fmtVal(nutr.carbsG, ' גר׳'))}</strong><span>פחמימות</span></div>
              <div class="nutr-box"><strong>${esc(fmtVal(nutr.sugarsG, ' גר׳'))}</strong><span>מתוכן סוכרים</span></div>
            </div>
            <p class="small-note"><strong>גודל מנה:</strong> ${esc(nutr.servingSize || 'מנה אחת')}</p>
            <p class="small-note"><strong>מקור/חישוב:</strong> ${nutr.isEstimate ? '<span style="font-weight:700;color:var(--primary-dark);">אומדן</span> · ' : ''}${esc(nutr.method || 'לא ידוע')}</p>
          </section>

          <section class="detail-card personal-card">
            <h2>📝 האזור האישי שלי</h2>
            <p class="small-note">נשמר רק במכשיר שלך — אינו נכלל בקישורי שיתוף ציבוריים.</p>
            <div class="star-row" role="group" aria-label="דירוג אישי">
              ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${rating >= n ? 'on' : ''}" data-rate="${n}" aria-label="דרג ${n} מתוך 5">★</button>`).join('')}
            </div>
            <label class="field">
              <span>הערות אישיות למתכון</span>
              <textarea id="detail-personal-note" class="notes-textarea" placeholder="מה שדרגתם? כמה מלח הוספתם? למשפחה אהבה יותר חריף?">${esc(note)}</textarea>
            </label>
          </section>
        </div>

        <!-- Main Column: Video First + Steps + Appliances + Mistakes + Subs + Storage -->
        <div>
          <section class="detail-card">
            <h2>🎬 סרטון הדרכה מאומת וקוד QR</h2>
            ${hasVerifiedVideo ? `
              <div class="video-box">
                ${r.video.thumb ? `
                  <a href="${esc(r.video.url)}" target="_blank" rel="noopener noreferrer" class="video-preview-wrap" aria-label="פתח סרטון הדרכה עבור ${esc(r.title)}">
                    <img src="${esc(r.video.thumb)}" data-fallback="${esc(vis.fallback)}" onerror="if(this.dataset.fallback && this.src !== this.dataset.fallback){this.onerror=null;this.style.transform='none';this.src=this.dataset.fallback;}" alt="תצוגה מקדימה של סרטון ההדרכה" loading="lazy">
                    <span class="video-preview-play">▶</span>
                  </a>
                ` : ''}
                <div style="flex:1;min-width:210px;">
                  <div style="font-weight:800;color:var(--accent);margin-bottom:4px;">${r.video.exactMatch ? '🎯 ' : '🎬 '}${esc(r.video.relation || 'סרטון הדרכה מאומת')}</div>
                  <div><strong>יוצר:</strong> ${esc(r.video.creator)}</div>
                  <div><strong>כותרת הסרטון:</strong> ${esc(r.video.title)}</div>
                  <p class="small-note" style="margin:6px 0 10px;">נבדק בתאריך ${esc(r.video.checkedAt || '2026-12-26')} · ${esc(r.video.accessNote || 'צפייה בסרטון דורשת אינטרנט.')}</p>
                  <a href="${esc(r.video.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="background:#DC2626;border-color:#B91C1C;">▶ צפייה ישירה בסרטון</a>
                  ${r.video.shareUrl ? `<a href="${esc(r.video.shareUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="margin-right:6px;">קישור שיתוף נוסף</a>` : ''}
                </div>
                <div class="qr-inline-box">
                  ${videoQrInline || `<img src="./assets/qr/video-jp-001.svg" alt="קוד QR לסרטון ההכנה">`}
                  <span>QR ישיר לסרטון</span>
                </div>
              </div>
            ` : `
              <div class="mistake-item">
                <strong>סטטוס סרטון:</strong> ${esc((r.video && r.video.note) || 'לא הוזן סרטון למתכון אישי זה.')}
              </div>
            `}
            ${r.source ? `
              <p class="small-note" style="margin-top:10px;">
                <strong>קרדיט ומקור:</strong> ${esc(r.source.creator)}
                ${r.source.url ? ` · <a href="${esc(r.source.url)}" target="_blank" rel="noopener noreferrer">כתובת מקור</a>` : ''}
                ${r.source.checkedAt ? ` · נבדק ${esc(r.source.checkedAt)}` : ''}<br>
                ${esc(r.source.adaptationNote || '')}
              </p>
            ` : ''}
          </section>

          <section class="detail-card">
            <h2>
              <span>👩‍🍳 שלבי הכנה (למבשל בפעם הראשונה)</span>
              <button type="button" class="btn btn-sm btn-outline" id="btn-start-cooking-2">מצב בישול ↗</button>
            </h2>
            <p class="small-note" style="margin-bottom:12px;">מונחים מסומנים בכחול מקושרים למילון המונחים עם כפתור חזרה ישירה לאותו שלב.</p>
            <ol class="steps-list">${stepsHtml}</ol>
          </section>

          ${r.appliances ? `
            <section class="detail-card">
              <h2>🎛️ התאמות למכשירי מטבח</h2>
              <div class="appliance-grid">
                <div class="appliance-box"><strong>כיריים אינדוקציה</strong>${esc(r.appliances.induction || 'לא צוין')}</div>
                <div class="appliance-box"><strong>תנור</strong>${esc(r.appliances.oven || 'לא צוין')}</div>
                <div class="appliance-box"><strong>אייר־פרייר</strong>${esc(r.appliances.airFryer || 'לא מתאים')}</div>
              </div>
            </section>
          ` : ''}

          ${(r.mistakes && r.mistakes.length) ? `
            <section class="detail-card">
              <h2>⚠️ טעויות נפוצות ואיך מתקנים</h2>
              ${r.mistakes.map((m) => `
                <div class="mistake-item">
                  <strong>טעות:</strong> ${esc(m.issue)}<br>
                  <strong>איך מזהים:</strong> ${esc(m.spot)}<br>
                  <strong>איך מתקנים:</strong> ${esc(m.fix)}
                </div>
              `).join('')}
            </section>
          ` : ''}

          ${(r.substitutions && r.substitutions.length) ? `
            <section class="detail-card">
              <h2>🔄 תחליפים זמינים בארץ</h2>
              ${r.substitutions.map((s) => `
                <div class="sub-item">
                  <strong>במקום ${esc(s.original)}:</strong> ${esc(s.substitute)}<br>
                  <span class="small-note">השפעה על הטעם והמרקם: ${esc(s.impact)}</span>
                </div>
              `).join('')}
            </section>
          ` : ''}

          ${r.storage ? `
            <section class="detail-card">
              <h2>🧊 אחסון, הקפאה, חימום חוזר ובטיחות מזון</h2>
              <p><strong>מקרר:</strong> ${esc(r.storage.fridge)}</p>
              <p><strong>הקפאה:</strong> ${esc(r.storage.freezer)}</p>
              <p><strong>חימום חוזר:</strong> ${esc(r.storage.reheat)}</p>
              <p class="small-note"><strong>בטיחות מזון:</strong> ${esc(r.storage.safetyNote)}</p>
            </section>
          ` : ''}
        </div>
      </div>
    `;

    // Wire Detail Events
    $('#btn-back-list').addEventListener('click', closeRecipeDetail);
    $('#btn-start-cooking').addEventListener('click', () => openCookingMode(r));
    $('#btn-start-cooking-2').addEventListener('click', () => openCookingMode(r));
    $('#btn-detail-meal').addEventListener('click', () => {
      toggleMealRecipe(r.id);
      renderRecipeDetail(r);
    });
    $('#btn-detail-speak').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const fullSpeech = [
        `מתכון: ${r.title}. ${r.subtitle || ''}.`,
        `מצרכים ל-${r.servings || 4} מנות:`,
        ...(r.ingredients || []).flatMap((g) => g.items || []),
        'שלבי ההכנה:',
        ...(r.steps || []).map((st, i) => `שלב ${i + 1}: ${st.title ? `${st.title}. ` : ''}${st.text}`),
      ].join(' ');
      toggleSpeakHebrew(fullSpeech, btn, '🔊 הקרא מתכון');
    });
    $('#btn-detail-fav').addEventListener('click', () => {
      toggleFavorite(r.id);
      renderRecipeDetail(r);
    });
    $('#btn-detail-share').addEventListener('click', () => openShareModal(r));

    if (r.isLocal) {
      $('#btn-detail-edit').addEventListener('click', () => openRecipeEditor(r));
      $('#btn-detail-export-pub').addEventListener('click', () => exportApprovedPublicRecipe(r));
      $('#btn-detail-delete').addEventListener('click', async () => {
        const ok = await confirmDialog('מחיקת מתכון אישי', `האם למחוק לצמיתות את "${r.title}" מהמכשיר שלך?`);
        if (!ok) return;
        await deleteCustomRecipeFromDb(r.id);
        state.customRecipes = state.customRecipes.filter((x) => x.id !== r.id);
        state.personal.favorites = state.personal.favorites.filter((fid) => fid !== r.id);
        savePersonalState();
        showToast('המתכון נמחק');
        closeRecipeDetail();
        renderRecipesGrid();
      });
    }

    // Ingredients checkboxes
    $$('input[data-ing-key]', detailEl).forEach((cb) => {
      cb.addEventListener('change', () => {
        const key = cb.dataset.ingKey;
        const list = new Set(state.personal.checkedIngredients[r.id] || []);
        if (cb.checked) list.add(key); else list.delete(key);
        state.personal.checkedIngredients[r.id] = Array.from(list);
        cb.closest('li').classList.toggle('checked', cb.checked);
        savePersonalState();
      });
    });

    // Add unchecked ingredients to Shopping List
    $('#btn-add-to-shop').addEventListener('click', () => {
      const checked = new Set(state.personal.checkedIngredients[r.id] || []);
      let idx = 0;
      let added = 0;
      for (const grp of (r.ingredients || [])) {
        for (const item of (grp.items || [])) {
          const key = `i${idx++}`;
          if (!checked.has(key)) {
            const exists = state.personal.shopping.some((s) => s.text === item && !s.bought);
            if (!exists) {
              state.personal.shopping.push({
                id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                text: item,
                from: r.title,
                bought: false,
              });
              added += 1;
            }
          }
        }
      }
      savePersonalState();
      showToast(added > 0 ? `נוספו ${added} מצרכים לרשימת הקניות` : 'כל המצרכים כבר ברשימת הקניות או מסומנים');
    });

    // Step checkboxes
    $$('input[data-step-idx]', detailEl).forEach((cb) => {
      cb.addEventListener('change', () => {
        const sidx = Number(cb.dataset.stepIdx);
        const set = new Set(state.personal.checkedSteps[r.id] || []);
        if (cb.checked) set.add(sidx); else set.delete(sidx);
        state.personal.checkedSteps[r.id] = Array.from(set);
        cb.closest('.step-item').classList.toggle('done', cb.checked);
        savePersonalState();
      });
    });

    // Star ratings
    $$('button[data-rate]', detailEl).forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.rate);
        state.personal.ratings[r.id] = state.personal.ratings[r.id] === val ? 0 : val;
        savePersonalState();
        $$('button[data-rate]', detailEl).forEach((b) => {
          b.classList.toggle('on', Number(b.dataset.rate) <= state.personal.ratings[r.id]);
        });
        showToast(state.personal.ratings[r.id] ? `נשמר דירוג אישי: ${state.personal.ratings[r.id]}/5` : 'הדירוג האישי אופס');
      });
    });

    // Personal notes auto-save
    let noteTimer = null;
    $('#detail-personal-note').addEventListener('input', (e) => {
      state.personal.notes[r.id] = e.target.value;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => savePersonalState(), 350);
    });

    // Chapter tag jump
    $$('button[data-jump-chapter]', detailEl).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedChapter = btn.dataset.jumpChapter;
        $('#chapter-select').value = state.selectedChapter;
        state.activeCuisine = 'all';
        syncCuisineButtons();
        state.visibleCount = PAGE_SIZE;
        switchView('recipes');
        renderRecipesGrid();
      });
    });
  }

  // --- Fullscreen Cooking Mode (Upgraded with Direct Video + Read-Aloud) ---
  function openCookingMode(recipe) {
    stopSpeaking();
    state.cookingMode.open = true;
    state.cookingMode.recipe = recipe;
    state.cookingMode.stepIdx = 0;
    $('#cm-recipe-title').textContent = recipe.title;
    const cmVideo = $('#cm-video-link');
    if (cmVideo) {
      if (recipe.video && recipe.video.verified && recipe.video.url) {
        cmVideo.href = recipe.video.url;
        cmVideo.classList.remove('hidden');
      } else {
        cmVideo.classList.add('hidden');
      }
    }
    $('#cm-ing-drawer').classList.add('hidden');
    $('#cm-ing-drawer').innerHTML = `
      <h4 style="margin:0 0 8px;color:#FCD34D;">מצרכים וכמויות (${esc(recipe.servings)} מנות)</h4>
      ${(recipe.ingredients || []).map((g) => `
        <div style="font-weight:700;color:#93C5FD;margin-top:8px;">${esc(g.group)}</div>
        <ul style="margin:4px 0 0;padding-right:18px;">
          ${(g.items || []).map((it) => `<li>${esc(it)}</li>`).join('')}
        </ul>
      `).join('')}
    `;
    $('#cooking-mode').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderCookingStep();
    if ('wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then((wl) => { state.cookingMode.wakeLock = wl; }).catch(() => {});
    }
  }

  function closeCookingMode() {
    stopSpeaking();
    clearInterval(state.cookingMode.timerId);
    state.cookingMode.open = false;
    $('#cooking-mode').classList.add('hidden');
    document.body.style.overflow = '';
    if (state.cookingMode.wakeLock) {
      state.cookingMode.wakeLock.release().catch(() => {});
      state.cookingMode.wakeLock = null;
    }
  }

  function renderCookingStep() {
    stopSpeaking();
    clearInterval(state.cookingMode.timerId);
    const { recipe, stepIdx } = state.cookingMode;
    const steps = recipe.steps || [];
    const st = steps[stepIdx] || { title: '', text: '' };
    const total = steps.length;
    $('#cm-step-counter').textContent = `שלב ${stepIdx + 1} מתוך ${total}`;
    $('#cm-progress-fill').style.width = `${Math.round(((stepIdx + 1) / Math.max(1, total)) * 100)}%`;

    // Detect minutes mention for optional quick timer
    const minMatch = (st.text || '').match(/(\d+)\s*(?:–|-)?\s*(?:\d+\s*)?דק/);
    const suggestedMin = minMatch ? Number(minMatch[1]) : 0;

    $('#cm-step-content').innerHTML = `
      <h3>שלב ${stepIdx + 1}: ${esc(st.title || '')}</h3>
      <p>${esc(st.text || '')}</p>
      ${st.readiness ? `<div class="cm-readiness"><strong>✓ סימן מוכנות:</strong> ${esc(st.readiness)}</div>` : ''}
      ${suggestedMin > 0 && suggestedMin <= 180 ? `
        <div class="cm-timer-box">
          <button type="button" class="btn btn-light btn-sm" id="cm-start-timer">⏱ הפעל טיימר ל-${suggestedMin} דק׳</button>
          <span id="cm-timer-display" style="font-size:1.25rem;font-weight:800;color:#FCD34D;"></span>
        </div>
      ` : ''}
    `;

    $('#cm-start-timer')?.addEventListener('click', () => {
      clearInterval(state.cookingMode.timerId);
      let secs = suggestedMin * 60;
      const disp = $('#cm-timer-display');
      const tick = () => {
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        disp.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        if (secs <= 0) {
          clearInterval(state.cookingMode.timerId);
          disp.textContent = '⏰ הזמן הסתיים!';
          showToast('טיימר השלב הסתיים!');
        }
        secs -= 1;
      };
      tick();
      state.cookingMode.timerId = setInterval(tick, 1000);
    });

    $('#cm-prev').disabled = stepIdx === 0;
    $('#cm-next').textContent = stepIdx >= total - 1 ? '✓ סיימתי לבשל' : 'השלב הבא ←';
  }

  // --- Chapters View (All 61 Chapters) ---
  function renderChaptersView() {
    const groups = new Map();
    for (const ch of state.chapters) {
      if (!groups.has(ch.group)) groups.set(ch.group, []);
      groups.get(ch.group).push(ch);
    }

    // Live count including custom recipes
    const liveCounts = new Map();
    for (const r of getAllRecipes()) {
      for (const cid of (r.chapters || [])) {
        liveCounts.set(cid, (liveCounts.get(cid) || 0) + 1);
      }
    }

    let html = '';
    for (const [grpName, chs] of groups.entries()) {
      html += `
        <div class="chapter-group">
          <h3>${esc(grpName)} (${chs.length})</h3>
          <div class="chapters-grid">
            ${chs.map((c) => `
              <button type="button" class="chapter-card" data-select-chapter="${esc(c.id)}">
                <span class="chapter-icon">${esc(c.icon)}</span>
                <span class="chapter-info">
                  <span class="chapter-name">${esc(c.title)}</span>
                  <span class="chapter-cnt">${liveCounts.get(c.id) || 0} מתכונים</span>
                </span>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }
    $('#chapters-container').innerHTML = html;
    $$('button[data-select-chapter]', $('#chapters-container')).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedChapter = btn.dataset.selectChapter;
        $('#chapter-select').value = state.selectedChapter;
        state.activeCuisine = 'all';
        syncCuisineButtons();
        state.visibleCount = PAGE_SIZE;
        switchView('recipes');
        renderRecipesGrid();
      });
    });
  }

  // --- Favorites View ---
  function renderFavoritesView() {
    const favRecipes = state.personal.favorites.map(findRecipeById).filter(Boolean);
    const grid = $('#favorites-grid');
    if (favRecipes.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h3>עדיין לא שמרתם מתכונים במועדפים</h3>
          <p>לחצו על סמל הלב 🤍 על כל מתכון כדי לשמור אותו כאן לגישה מהירה במטבח.</p>
        </div>
      `;
      return;
    }
    grid.innerHTML = favRecipes.map(renderRecipeCardHtml).join('');
  }

  // --- Accessibility: Hebrew Read-Aloud (Web Speech API) ---
  function stopSpeaking() {
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch (_) { /* ignore */ }
    if (state.activeSpeakBtn) {
      const def = state.activeSpeakBtn.dataset.defaultLabel || '🔊 הקרא';
      state.activeSpeakBtn.textContent = def;
      state.activeSpeakBtn.classList.remove('btn-speaking');
      state.activeSpeakBtn = null;
    }
  }

  function toggleSpeakHebrew(text, btnEl, defaultLabel) {
    if (!('speechSynthesis' in window)) {
      showToast('הדפדפן אינו תומך בהקראה קולית במכשיר זה');
      return;
    }
    const wasSame = state.activeSpeakBtn === btnEl;
    stopSpeaking();
    if (wasSame) return;

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'he-IL';
    utter.rate = 0.95;
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      const heVoice = voices.find((v) => (v.lang || '').toLowerCase().startsWith('he'));
      if (heVoice) utter.voice = heVoice;
    } catch (_) { /* default voice */ }

    btnEl.dataset.defaultLabel = defaultLabel;
    btnEl.textContent = '⏹ עצור הקראה';
    btnEl.classList.add('btn-speaking');
    state.activeSpeakBtn = btnEl;

    utter.onend = () => stopSpeaking();
    utter.onerror = () => stopSpeaking();
    window.speechSynthesis.speak(utter);
  }

  // --- Supermarket Aisle Classifier & Smart Ingredient Quantity Scaler ---
  const SUPERMARKET_AISLES = [
    { id: 'produce', label: '🥬 ירקות, פירות ועשבי תיבול', kw: ['בצל', 'שום', 'עגבנ', 'מלפפ', 'פלפל', 'גזר', 'תפוח אדמה', 'תפו״א', 'בטטה', 'חציל', 'קישוא', 'כרוב', 'כרובית', 'ברוקולי', 'תרד', 'מנגולד', 'פטרוזיליה', 'כוסברה', 'נענע', 'שמיר', 'בזיליקום', 'רוזמרין', 'טימין', 'ג׳ינג׳ר', 'זנגוויל', 'לימון', 'ליים', 'תפוז', 'מנגו', 'אבוקדו', 'סלרי', 'כרישה', 'פטריות', 'שיטאקה', 'דלעת', 'אפונה', 'שעועית ירוקה', 'במיה', 'תירס', 'סלק', 'חסה', 'צנון', 'שומר', 'אצות', 'בוק צ׳וי', 'באק צ׳וי', 'צ׳ילי טרי', 'עלי קארי', 'למון גראס', 'רימון', 'תפוח', 'בננה'] },
    { id: 'protein', label: '🥩 בשר, עוף, דגים וטופו', kw: ['עוף', 'חזה עוף', 'פרגית', 'פרגיות', 'כרעיים', 'כנפיים', 'הודו', 'בקר', 'בשר', 'טחון', 'אנטריקוט', 'שפונדרה', 'אסאדו', 'צלעות', 'כבש', 'טלה', 'מרגז', 'נקניק', 'כבד', 'סלמון', 'דג', 'דגים', 'דניס', 'לברק', 'בורי', 'אמנון', 'לוקוס', 'מוסר', 'מקרל', 'טונה', 'שרימפס', 'פירות ים', 'טופו', 'סייטן'] },
    { id: 'dairy', label: '🧀 מוצרי חלב, גבינות וביצים', kw: ['ביצה', 'ביצים', 'חלמון', 'חלבון', 'חלב', 'שמנת', 'חמאה', 'גהי', 'יוגורט', 'לבנה', 'גבינה', 'גבינת', 'פטה', 'מוצרלה', 'פרמזן', 'פניר', 'ריקוטה', 'מסקרפונה', 'קוטג׳', 'בולגרית', 'צ׳דר', 'קשקבל'] },
    { id: 'grains', label: '🌾 יבשים, דגנים, קטניות, פסטה ולחמים', kw: ['אורז', 'פסטה', 'ספגטי', 'פנה', 'אטריות', 'נודלס', 'ראמן', 'אודון', 'סובה', 'קוסקוס', 'בורגול', 'קינואה', 'פתיתים', 'קמח', 'סולת', 'פירורי לחם', 'פנקו', 'קורנפלור', 'שמרים', 'אבקת אפייה', 'סודה לשתייה', 'חומוס', 'עדשים', 'שעועית', 'פול', 'אפונה יבשה', 'חלה', 'לחם', 'פיתה', 'לאפה', 'טורטייה', 'בצק', 'פילו', 'עלים', 'שיבולת שועל', 'שקדים', 'אגוז', 'בוטנים', 'קשיו', 'צנובר', 'פיסטוק', 'שומשום', 'תמרים', 'צימוקים'] },
    { id: 'spices', label: '🌶️ תבלינים, רטבים ושמנים', kw: ['שמן', 'סויה', 'מירין', 'סאקה', 'חומץ', 'מיסו', 'דאשי', 'טחינה', 'אריסה', 'סחוג', 'עמבה', 'סילאן', 'דבש', 'מייפל', 'סוכר', 'מלח', 'פלפל שחור', 'כמון', 'כורכום', 'פפריקה', 'צ׳ילי', 'קאיין', 'קארי', 'גראם מסאלה', 'חוויאג׳', 'בהרט', 'זעתר', 'סומאק', 'אורגנו', 'קינמון', 'הל', 'ציפורן', 'אגוז מוסקט', 'כוכב אניס', 'זרעי חרדל', 'חרדל', 'קטשופ', 'מיונז', 'רסק עגבניות', 'עגבניות מרוסקות', 'חלב קוקוס', 'קרם קוקוס', 'רוטב דגים', 'רוטב צדפות', 'הויסין', 'סריראצ׳ה', 'גוצ׳וג׳אנג', 'גוצ׳וגארו', 'דובנג׳אנג', 'ברברה', 'תמרהינדי', 'קסורי מתי', 'פול ביבר', 'שקדי מרק', 'ציר', 'קקאו', 'שוקולד', 'וניל', 'מי ורדים', 'תה', 'קפה'] },
    { id: 'other', label: '🧊 מזווה וכללי', kw: [] },
  ];

  function classifyAisle(text) {
    const low = String(text || '').toLowerCase();
    for (const a of SUPERMARKET_AISLES) {
      if (a.id === 'other') continue;
      for (const k of a.kw) {
        if (low.includes(k)) return a;
      }
    }
    return SUPERMARKET_AISLES[SUPERMARKET_AISLES.length - 1];
  }

  function formatScaledNum(val) {
    if (!Number.isFinite(val)) return String(val);
    const rounded = Math.round(val * 4) / 4;
    if (Math.abs(rounded - Math.round(rounded)) < 0.01) return String(Math.round(rounded));
    return String(rounded).replace(/\.0+$/, '');
  }

  function scaleIngredientText(text, scale) {
    const s = Number(scale) || 1;
    if (Math.abs(s - 1) < 0.001) return text;
    // Scale leading number, range (e.g. 2-3), or simple fraction (e.g. 1/2)
    return String(text || '').replace(/^(\d+(?:\.\d+)?)\s*([–-])\s*(\d+(?:\.\d+)?)/, (_, a, dash, b) => (
      `${formatScaledNum(parseFloat(a) * s)}${dash}${formatScaledNum(parseFloat(b) * s)}`
    )).replace(/^(\d+)\s*\/\s*(\d+)/, (_, num, den) => (
      formatScaledNum((parseFloat(num) / parseFloat(den)) * s)
    )).replace(/^(\d+(?:\.\d+)?)(?=\s|$)/, (_, n) => (
      formatScaledNum(parseFloat(n) * s)
    ));
  }

  function groupItemsByAisle(items) {
    const map = new Map();
    for (const a of SUPERMARKET_AISLES) map.set(a.id, { aisle: a, items: [] });
    for (const it of items) {
      const a = classifyAisle(it.text);
      map.get(a.id).items.push(it);
    }
    return Array.from(map.values()).filter((g) => g.items.length > 0);
  }

  // --- File Download & Accessible Print Engine ---
  function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function openPrintableHtml(docTitle, bodyHtml, fallbackFilename) {
    const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="UTF-8">
<title>${esc(docTitle)} — המטבח של אילן</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; max-width: 820px; margin: 24px auto; padding: 0 18px; color: #1C252C; line-height: 1.6; font-size: 17px; }
  h1 { color: #96381A; margin: 0 0 6px; font-size: 26px; }
  h2 { color: #2D6A7B; border-bottom: 2px solid #E8DFD3; padding-bottom: 4px; margin: 20px 0 10px; font-size: 20px; }
  .meta { color: #54616C; font-size: 14px; margin-bottom: 16px; }
  ul { list-style: none; padding: 0; margin: 0 0 12px; }
  li { padding: 7px 0; border-bottom: 1px dashed #DDD; display: flex; align-items: baseline; gap: 10px; }
  .box { display: inline-block; width: 18px; height: 18px; border: 2px solid #1C252C; border-radius: 4px; flex-shrink: 0; transform: translateY(3px); }
  .from { color: #666; font-size: 13px; margin-right: auto; }
  .dish-card { border: 1px solid #DDD; border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
  .print-btn { background: #B84A27; color: #fff; border: none; padding: 12px 22px; font-size: 16px; font-weight: bold; border-radius: 10px; cursor: pointer; margin-bottom: 18px; }
  @media print { .no-print { display: none !important; } body { margin: 0; font-size: 14px; } }
</style>
</head>
<body>
  <div class="no-print"><button class="print-btn" onclick="window.print()">🖨️ הדפס / שמור כ-PDF</button></div>
  ${bodyHtml}
</body>
</html>`;
    const win = window.open('', '_blank');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      setTimeout(() => { try { win.print(); } catch (_) {} }, 350);
    } else {
      downloadTextFile(fallbackFilename || 'ilan-cookbook-print.html', html, 'text/html;charset=utf-8');
      showToast('הקובץ להדפסה הורד למכשיר ✓');
    }
  }

  function formatShoppingExportText(items, headerTitle, groupByAisle = true) {
    const openItems = items.filter((i) => !i.bought);
    const lines = [`🛒 ${headerTitle}`, `מתוך ״המטבח של אילן״ · ${openItems.length} פריטים לקנייה`, ''];
    if (groupByAisle) {
      for (const grp of groupItemsByAisle(openItems)) {
        lines.push(`${grp.aisle.label} (${grp.items.length}):`);
        for (const it of grp.items) {
          lines.push(`☐ ${it.text}${it.from ? ` (${it.from})` : ''}`);
        }
        lines.push('');
      }
    } else {
      for (const it of openItems) {
        lines.push(`☐ ${it.text}${it.from ? ` (${it.from})` : ''}`);
      }
    }
    return lines.join('\n').trim();
  }

  function formatShoppingCsv(items) {
    const openItems = items.filter((i) => !i.bought);
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['מחלקה בסופר', 'מצרך וכמות', 'מתוך מנה', 'נקנה'].map(csvEsc).join(',')];
    for (const grp of groupItemsByAisle(openItems)) {
      for (const it of grp.items) {
        rows.push([grp.aisle.label, it.text, it.from || '', it.bought ? 'כן' : 'לא'].map(csvEsc).join(','));
      }
    }
    // UTF-8 BOM so Microsoft Excel opens Hebrew flawlessly
    return '\uFEFF' + rows.join('\r\n');
  }

  function buildShoppingPrintHtml(items, headerTitle) {
    const openItems = items.filter((i) => !i.bought);
    const groups = groupItemsByAisle(openItems);
    return `
      <h1>🛒 ${esc(headerTitle)}</h1>
      <div class="meta">הופק מתוך ״המטבח של אילן״ · ${new Date().toLocaleDateString('he-IL')} · ${openItems.length} פריטים מסודרים לפי מחלקות בסופר</div>
      ${groups.map((g) => `
        <h2>${esc(g.aisle.label)} (${g.items.length})</h2>
        <ul>
          ${g.items.map((it) => `<li><span class="box"></span><span>${esc(it.text)}</span>${it.from ? `<span class="from">${esc(it.from)}</span>` : ''}</li>`).join('')}
        </ul>
      `).join('')}
    `;
  }

  // --- Meal Planner Logic & Exports (v3.0.0) ---
  function toggleMealRecipe(recipeId) {
    if (!state.personal.mealPlan) state.personal.mealPlan = { name: 'הארוחה שלי', items: [] };
    const idx = state.personal.mealPlan.items.findIndex((x) => x.id === recipeId);
    const rec = findRecipeById(recipeId);
    if (idx >= 0) {
      state.personal.mealPlan.items.splice(idx, 1);
      showToast(rec ? `הוסר מהארוחה: ${rec.title}` : 'הוסר מהארוחה');
    } else {
      state.personal.mealPlan.items.push({ id: recipeId, scale: 1 });
      showToast(rec ? `נוסף לארוחה 🍽️: ${rec.title}` : 'נוסף לארוחה 🍽️');
    }
    savePersonalState();
  }

  function getMealEntries() {
    const items = state.personal.mealPlan?.items || [];
    return items.map((entry) => {
      const r = findRecipeById(entry.id);
      return r ? { recipe: r, scale: Number(entry.scale) || 1 } : null;
    }).filter(Boolean);
  }

  function buildMealAggregatedItems(entries) {
    const out = [];
    for (const { recipe, scale } of entries) {
      const scaleTag = scale !== 1 ? ` ×${scale}` : '';
      for (const grp of (recipe.ingredients || [])) {
        for (const rawItem of (grp.items || [])) {
          out.push({
            text: scaleIngredientText(rawItem, scale),
            from: `${recipe.title}${scaleTag}`,
            bought: false,
          });
        }
      }
    }
    return out;
  }

  function formatMealExportText(entries) {
    const mealName = (state.personal.mealPlan?.name || 'הארוחה שלי').trim();
    const totalTime = entries.reduce((acc, e) => acc + (e.recipe.totalMin || ((e.recipe.prepMin || 0) + (e.recipe.cookMin || 0))), 0);
    const lines = [
      `🍽️ ${mealName} — תפריט הארוחה`,
      `מתוך ״המטבח של אילן״ · ${entries.length} מנות · זמן הכנה מצטבר משוער: ${totalTime} דק׳`,
      '',
      '📋 המנות בתפריט:',
    ];
    entries.forEach(({ recipe, scale }, idx) => {
      const scaledServings = formatScaledNum((recipe.servings || 4) * scale);
      const spice = Number(recipe.spiceLevel || 0);
      const spiceStr = spice >= 3 ? ' 🔥 חריף אש' : (spice === 2 ? ' 🌶️ חריף' : (spice === 1 ? ' 🌶️ פיקנטי' : ''));
      lines.push(`${idx + 1}. ${recipe.title}${spiceStr}`);
      lines.push(`   • כמות: ${scaledServings} מנות (מכפיל ×${scale}) · זמן: ${recipe.totalMin || 0} דק׳`);
      if (recipe.video && recipe.video.verified && recipe.video.url) {
        lines.push(`   • ▶ סרטון הדרכה: ${recipe.video.url}`);
      }
      if (!recipe.isLocal) {
        lines.push(`   • 📖 קישור למתכון: ${getPublicShareUrl(recipe.id)}`);
      }
    });
    return lines.join('\n');
  }

  function buildMealPrintHtml(entries, aggItems) {
    const mealName = (state.personal.mealPlan?.name || 'הארוחה שלי').trim();
    const dishesHtml = entries.map(({ recipe, scale }, idx) => {
      const scaledServings = formatScaledNum((recipe.servings || 4) * scale);
      return `
        <div class="dish-card">
          <strong>${idx + 1}. ${esc(recipe.title)}</strong> (${esc(CUISINE_LABELS[recipe.cuisine] || recipe.cuisine)})<br>
          <span>מנות: ${esc(scaledServings)} (×${scale}) · זמן כולל: ${esc(recipe.totalMin || 0)} דק׳ · חריפות: ${esc(recipe.spiceLabel || 'עדין')}</span>
          ${recipe.video?.url ? `<br><span style="font-size:13px;color:#555;">▶ סרטון: ${esc(recipe.video.url)}</span>` : ''}
        </div>
      `;
    }).join('');
    return `
      <h1>🍽️ ${esc(mealName)}</h1>
      <div class="meta">תפריט ארוחה + רשימת קניות מרוכזת · מתוך ״המטבח של אילן״ · ${new Date().toLocaleDateString('he-IL')}</div>
      <h2>📋 מנות הארוחה (${entries.length})</h2>
      ${dishesHtml}
      ${buildShoppingPrintHtml(aggItems, `רשימת קניות ל-${mealName}`)}
    `;
  }

  function renderMealPlannerView() {
    const root = $('#meal-planner-root');
    if (!root) return;
    const entries = getMealEntries();
    const mealName = state.personal.mealPlan?.name || 'הארוחה שלי';

    if (entries.length === 0) {
      root.innerHTML = `
        <div class="empty-state">
          <h3>🍽️ עדיין לא נוספו מנות לארוחה שלך</h3>
          <p>לחצו על הכפתור <strong>+ לארוחה</strong> על כל כרטיס מתכון (או מתוך דף המתכון) כדי להרכיב ארוחה שלמה, להתאים כמויות ולייצא תפריט + רשימת קניות מסודרת לפי מחלקות בסופר.</p>
          <div class="btn-row" style="justify-content:center;margin-top:14px;">
            <button type="button" class="btn btn-primary btn-lg" id="btn-meal-browse">📖 עבור לבחירת מתכונים</button>
            <button type="button" class="btn btn-outline btn-lg" id="btn-meal-sample">✨ טען ארוחת דוגמה לשישי</button>
          </div>
        </div>
      `;
      $('#btn-meal-browse')?.addEventListener('click', () => switchView('recipes'));
      $('#btn-meal-sample')?.addEventListener('click', () => {
        const sampleIds = ['jp-001', 'il-001', 'il-010'].filter((id) => findRecipeById(id));
        const fallback = sampleIds.length ? sampleIds : getAllRecipes().slice(0, 3).map((r) => r.id);
        state.personal.mealPlan = {
          name: 'ארוחת שישי משפחתית',
          items: fallback.map((id) => ({ id, scale: 1 })),
        };
        savePersonalState();
        renderMealPlannerView();
        showToast('נטענה ארוחת דוגמה — אפשר לשנות מנות וכמויות בחופשיות 🍽️');
      });
      return;
    }

    const aggItems = buildMealAggregatedItems(entries);
    const aisleGroups = groupItemsByAisle(aggItems);
    const totalTime = entries.reduce((acc, e) => acc + (e.recipe.totalMin || ((e.recipe.prepMin || 0) + (e.recipe.cookMin || 0))), 0);
    const totalKcal = entries.reduce((acc, e) => acc + ((e.recipe.nutrition?.kcal || 0)), 0);
    const maxSpice = Math.max(...entries.map((e) => Number(e.recipe.spiceLevel || 0)));

    root.innerHTML = `
      <div class="meal-top-card">
        <div class="meal-name-row">
          <label for="meal-name-input" class="sr-only">שם הארוחה</label>
          <input type="text" id="meal-name-input" class="meal-name-input" value="${esc(mealName)}" placeholder="תנו שם לארוחה (למשל: ארוחת שישי, ערב הודי חריף)...">
          <button type="button" id="btn-meal-add-more" class="btn btn-outline">+ הוסף עוד מנות</button>
          <button type="button" id="btn-meal-clear" class="btn btn-danger-ghost">🗑️ נקה ארוחה</button>
        </div>
        <div class="detail-stats" style="margin-bottom:0;">
          <div class="stat-box"><span class="stat-label">מנות בארוחה</span><span class="stat-val">${entries.length}</span></div>
          <div class="stat-box"><span class="stat-label">מצרכים מרוכזים</span><span class="stat-val">${aggItems.length}</span></div>
          <div class="stat-box"><span class="stat-label">זמן הכנה מצטבר</span><span class="stat-val">${totalTime} דק׳</span></div>
          <div class="stat-box"><span class="stat-label">חריפות שיא / קל׳ למנה</span><span class="stat-val">${maxSpice >= 3 ? '🔥 אש' : (maxSpice === 2 ? '🌶️ חריף' : (maxSpice === 1 ? '🌶️ פיקנטי' : '❄️ עדין'))} · ~${totalKcal}</span></div>
        </div>
      </div>

      <div class="meal-layout">
        <!-- Left Panel: Meal Dishes + Meal Export -->
        <section class="meal-panel">
          <h3>
            <span>📋 המנות בארוחה (${entries.length})</span>
            <span class="small-note">התאימו מכפיל סועדים לכל מנה</span>
          </h3>
          <div class="export-bar" role="group" aria-label="ייצוא תפריט הארוחה">
            <button type="button" id="btn-meal-exp-wa" class="btn btn-sm btn-wa">💬 ייצא ארוחה לוואטסאפ</button>
            <button type="button" id="btn-meal-exp-copy" class="btn btn-sm btn-outline">📋 העתק תפריט</button>
            <button type="button" id="btn-meal-exp-txt" class="btn btn-sm btn-outline">⬇ הורד תפריט (.txt)</button>
            <button type="button" id="btn-meal-exp-print" class="btn btn-sm btn-primary">🖨️ הדפס ארוחה + קניות (PDF)</button>
          </div>
          <div id="meal-dishes-list">
            ${entries.map(({ recipe, scale }) => {
              const vis = getRecipeDisplayVisual(recipe);
              const scaledServings = formatScaledNum((recipe.servings || 4) * scale);
              return `
                <article class="meal-dish-item" data-meal-id="${esc(recipe.id)}">
                  <img src="${esc(vis.src)}" class="meal-dish-thumb" data-fallback="${esc(vis.fallback)}" onerror="if(this.dataset.fallback && this.src !== this.dataset.fallback){this.onerror=null;this.src=this.dataset.fallback;}" alt="${esc(recipe.title)}">
                  <div class="meal-dish-info">
                    <h4 class="meal-dish-title" data-open-recipe="${esc(recipe.id)}">${esc(recipe.title)}</h4>
                    <div class="meal-dish-meta">${esc(CUISINE_LABELS[recipe.cuisine] || '')} · ⏱ ${esc(recipe.totalMin || 0)} דק׳ · 🍽 ${esc(scaledServings)} מנות</div>
                    <div class="scale-group" role="group" aria-label="מכפיל כמויות עבור ${esc(recipe.title)}">
                      ${[0.5, 1, 1.5, 2, 3].map((sc) => `
                        <button type="button" class="scale-btn ${Math.abs(scale - sc) < 0.01 ? 'active' : ''}" data-meal-scale="${esc(recipe.id)}" data-scale-val="${sc}">×${sc}</button>
                      `).join('')}
                    </div>
                    <div class="meal-dish-actions">
                      ${recipe.video?.url ? `<a href="${esc(recipe.video.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm card-act-video">▶ צפה בסרטון</a>` : ''}
                      <button type="button" class="btn btn-sm btn-outline" data-open-recipe="${esc(recipe.id)}">📖 פתח מתכון</button>
                      <button type="button" class="btn btn-sm btn-danger-ghost" data-meal-remove="${esc(recipe.id)}">✕ הסר</button>
                    </div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </section>

        <!-- Right Panel: Consolidated Supermarket Shopping List for Meal + Exports -->
        <section class="meal-panel">
          <h3>
            <span>🛒 רשימת קניות מרוכזת לארוחה</span>
            <button type="button" id="btn-meal-to-shopping" class="btn btn-sm btn-primary">+ העבר לרשימת הקניות</button>
          </h3>
          <p class="small-note" style="margin-top:0;">כל המצרכים מכל המנות (מותאמים אוטומטית למכפיל שבחרתם) מסודרים לפי מחלקות בסופר:</p>
          <div class="export-bar" role="group" aria-label="ייצוא רשימת קניות לארוחה">
            <button type="button" id="btn-meal-shop-wa" class="btn btn-sm btn-wa">💬 קניות לוואטסאפ</button>
            <button type="button" id="btn-meal-shop-copy" class="btn btn-sm btn-outline">📋 העתק קניות</button>
            <button type="button" id="btn-meal-shop-txt" class="btn btn-sm btn-outline">⬇ קניות (.txt)</button>
            <button type="button" id="btn-meal-shop-csv" class="btn btn-sm btn-outline">📊 אקסל (.csv)</button>
            <button type="button" id="btn-meal-shop-print" class="btn btn-sm btn-primary">🖨️ הדפס דף קניות</button>
          </div>
          <div id="meal-aisles-preview">
            ${aisleGroups.map((g) => `
              <div class="aisle-group">
                <div class="aisle-header">
                  <span>${esc(g.aisle.label)}</span>
                  <span class="aisle-count">${g.items.length} פריטים</span>
                </div>
                <ul class="meal-ing-preview-list">
                  ${g.items.map((it) => `<li><span>☐ ${esc(it.text)}</span><span class="meal-ing-from">${esc(it.from)}</span></li>`).join('')}
                </ul>
              </div>
            `).join('')}
          </div>
        </section>
      </div>
    `;

    // Wire Meal Planner events
    $('#meal-name-input').addEventListener('input', (e) => {
      state.personal.mealPlan.name = e.target.value;
      savePersonalState();
    });
    $('#btn-meal-add-more').addEventListener('click', () => switchView('recipes'));
    $('#btn-meal-clear').addEventListener('click', async () => {
      const ok = await confirmDialog('ניקוי הארוחה', 'להסיר את כל המנות מהארוחה המתוכננת?');
      if (!ok) return;
      state.personal.mealPlan.items = [];
      savePersonalState();
      renderMealPlannerView();
      showToast('הארוחה נוקתה');
    });

    $$('button[data-meal-scale]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.dataset.mealScale;
        const val = Number(btn.dataset.scaleVal) || 1;
        const found = state.personal.mealPlan.items.find((x) => x.id === rid);
        if (found) {
          found.scale = val;
          savePersonalState();
          renderMealPlannerView();
        }
      });
    });

    $$('button[data-meal-remove]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleMealRecipe(btn.dataset.mealRemove);
        renderMealPlannerView();
      });
    });

    // Meal Menu Exports
    const mealTitleSafe = (state.personal.mealPlan?.name || 'הארוחה שלי').trim();
    $('#btn-meal-exp-wa').addEventListener('click', () => {
      window.open(`https://wa.me/?text=${encodeURIComponent(formatMealExportText(entries))}`, '_blank', 'noopener,noreferrer');
    });
    $('#btn-meal-exp-copy').addEventListener('click', () => {
      copyText(formatMealExportText(entries), 'תפריט הארוחה הועתק ללוח ✓');
    });
    $('#btn-meal-exp-txt').addEventListener('click', () => {
      const fullTxt = `${formatMealExportText(entries)}\n\n==============================\n\n${formatShoppingExportText(aggItems, `רשימת קניות — ${mealTitleSafe}`, true)}`;
      downloadTextFile(`ilan-meal-${new Date().toISOString().slice(0, 10)}.txt`, fullTxt);
      showToast('קובץ הארוחה ורשימת הקניות הורד (.txt) ✓');
    });
    $('#btn-meal-exp-print').addEventListener('click', () => {
      openPrintableHtml(mealTitleSafe, buildMealPrintHtml(entries, aggItems), `ilan-meal-${new Date().toISOString().slice(0, 10)}.html`);
    });

    // Add all Meal ingredients to Shopping List
    $('#btn-meal-to-shopping').addEventListener('click', () => {
      let added = 0;
      for (const it of aggItems) {
        const exists = state.personal.shopping.some((s) => s.text === it.text && !s.bought);
        if (!exists) {
          state.personal.shopping.push({
            id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text: it.text,
            from: it.from,
            bought: false,
          });
          added += 1;
        }
      }
      savePersonalState();
      showToast(added > 0 ? `נוספו ${added} מצרכי הארוחה לרשימת הקניות 🛒` : 'כל מצרכי הארוחה כבר נמצאים ברשימת הקניות');
    });

    // Meal Consolidated Shopping Exports
    const shopHeader = `רשימת קניות — ${mealTitleSafe}`;
    $('#btn-meal-shop-wa').addEventListener('click', () => {
      window.open(`https://wa.me/?text=${encodeURIComponent(formatShoppingExportText(aggItems, shopHeader, true))}`, '_blank', 'noopener,noreferrer');
    });
    $('#btn-meal-shop-copy').addEventListener('click', () => {
      copyText(formatShoppingExportText(aggItems, shopHeader, true), 'רשימת הקניות של הארוחה הועתקה ✓');
    });
    $('#btn-meal-shop-txt').addEventListener('click', () => {
      downloadTextFile(`ilan-shopping-meal-${new Date().toISOString().slice(0, 10)}.txt`, formatShoppingExportText(aggItems, shopHeader, true));
      showToast('רשימת הקניות הורדה (.txt) ✓');
    });
    $('#btn-meal-shop-csv').addEventListener('click', () => {
      downloadTextFile(`ilan-shopping-meal-${new Date().toISOString().slice(0, 10)}.csv`, formatShoppingCsv(aggItems), 'text/csv;charset=utf-8');
      showToast('רשימת הקניות לאקסל הורדה (.csv) ✓');
    });
    $('#btn-meal-shop-print').addEventListener('click', () => {
      openPrintableHtml(shopHeader, buildShoppingPrintHtml(aggItems, shopHeader), `ilan-shopping-meal-${new Date().toISOString().slice(0, 10)}.html`);
    });
  }

  // --- Shopping List View (Upgraded with Supermarket Aisles & Exports) ---
  function renderShoppingItemHtml(item) {
    return `
      <li class="shopping-item ${item.bought ? 'bought' : ''}" data-shop-id="${esc(item.id)}">
        <input type="checkbox" ${item.bought ? 'checked' : ''} aria-label="סמן שנקנה">
        <div class="shop-text">
          <span>${esc(item.text)}</span>
          ${item.from ? `<span class="shop-from">מתוך: ${esc(item.from)}</span>` : ''}
        </div>
        <button type="button" class="icon-btn" data-del-shop="${esc(item.id)}" aria-label="הסר פריט" title="הסר">✕</button>
      </li>
    `;
  }

  function renderShoppingView() {
    const list = state.personal.shopping;
    const container = $('#shopping-list-container');
    if (!container) return;
    const boughtCount = list.filter((i) => i.bought).length;
    $('#shopping-summary').textContent = `${list.length} פריטים (${boughtCount} נקנו)`;

    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state" style="border:none;">רשימת הקניות ריקה. הוסיפו מצרכים מתוך מתכון, מתוך <strong>🍽️ הארוחה שלי</strong> או הקלידו למעלה.</div>`;
      return;
    }

    if (state.shopGroupByAisle) {
      const groups = groupItemsByAisle(list);
      container.innerHTML = groups.map((g) => `
        <div class="aisle-group">
          <div class="aisle-header">
            <span>${esc(g.aisle.label)}</span>
            <span class="aisle-count">${g.items.filter((x) => !x.bought).length} פתוחים / ${g.items.length}</span>
          </div>
          <ul class="shopping-list">${g.items.map(renderShoppingItemHtml).join('')}</ul>
        </div>
      `).join('');
    } else {
      container.innerHTML = `<ul class="shopping-list">${list.map(renderShoppingItemHtml).join('')}</ul>`;
    }

    $$('.shopping-item input[type="checkbox"]', container).forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.closest('.shopping-item').dataset.shopId;
        const found = state.personal.shopping.find((s) => s.id === id);
        if (found) {
          found.bought = cb.checked;
          savePersonalState();
          renderShoppingView();
        }
      });
    });

    $$('button[data-del-shop]', container).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delShop;
        state.personal.shopping = state.personal.shopping.filter((s) => s.id !== id);
        savePersonalState();
        renderShoppingView();
      });
    });
  }

  // --- Guides, Converter, Glossary & Transparency Report (Item 12) ---
  function renderGuidesView() {
    const nav = $('#guides-nav');
    const allTabs = [
      ...state.guides,
      { id: 'guide-report', title: 'דוח שקיפות ומקורות', icon: '📋' },
    ];
    nav.innerHTML = allTabs.map((g) => `
      <button type="button" class="guide-tab ${state.activeGuideId === g.id ? 'active' : ''}" data-guide-id="${esc(g.id)}">
        ${esc(g.icon)} ${esc(g.title)}
      </button>
    `).join('');

    $$('button[data-guide-id]', nav).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeGuideId = btn.dataset.guideId;
        renderGuidesView();
      });
    });

    const panel = $('#guides-content');
    if (state.activeGuideId === 'guide-report' && state.report) {
      const rep = state.report;
      const cc = rep.cuisineCounts || {};
      panel.innerHTML = `
        <div class="guide-panel">
          <h3>📋 ${esc(rep.edition)}</h3>
          <p class="small-note">תאריך בדיקה ויצירה: ${esc(rep.generatedAt)}</p>
          <div class="detail-stats">
            <div class="stat-box"><span class="stat-label">מתכוני בסיס</span><span class="stat-val">${rep.totalRecipes}</span></div>
            <div class="stat-box"><span class="stat-label">ישראלי / הודי וחריף</span><span class="stat-val">${cc.israeli || 0} / ${cc.indian || 0}</span></div>
            <div class="stat-box"><span class="stat-label">יפני / סיני / עולם</span><span class="stat-val">${cc.japanese || 0} / ${cc.chinese || 0} / ${cc.world || 0}</span></div>
            <div class="stat-box"><span class="stat-label">חריפים / סרטונים</span><span class="stat-val">🌶️ ${rep.spicyTotal || 0} · ▶ ${rep.verifiedVideoCount || 0}</span></div>
          </div>
          <ul>
            ${(rep.transparencyNotes || []).map((n) => `<li>${esc(n)}</li>`).join('')}
          </ul>
        </div>
      `;
      return;
    }

    const g = state.guides.find((x) => x.id === state.activeGuideId) || state.guides[0];
    if (!g) return;

    if (g.isGlossary) {
      panel.innerHTML = `
        <div class="guide-panel">
          <h3>${esc(g.icon)} ${esc(g.title)}</h3>
          <p>${esc(g.summary)}</p>
          <input type="search" id="glossary-search" class="search-input" placeholder="חפש מונח במילון (למשל: דאשי, מיסו, וינדאלו, טדקה, חוויאג׳)...">
          <div id="glossary-grid" class="glossary-grid"></div>
        </div>
      `;
      const renderTerms = (q = '') => {
        const ql = q.trim().toLowerCase();
        const items = state.glossary.filter((t) => !ql || t.term.toLowerCase().includes(ql) || t.short.toLowerCase().includes(ql) || t.detail.toLowerCase().includes(ql));
        $('#glossary-grid').innerHTML = items.map((t) => `
          <div class="glossary-card">
            <strong>${esc(t.term)}</strong>
            <div style="font-size:0.9rem;margin-bottom:4px;">${esc(t.short)}</div>
            <div class="small-note">${esc(t.detail)}</div>
          </div>
        `).join('') || '<p>לא נמצאו מונחים מתאימים.</p>';
      };
      renderTerms();
      $('#glossary-search').addEventListener('input', (e) => renderTerms(e.target.value));
      return;
    }

    panel.innerHTML = `
      <div class="guide-panel">
        <h3>${esc(g.icon)} ${esc(g.title)}</h3>
        <p>${esc(g.summary)}</p>
        ${g.hasConverter ? `
          <div class="converter-box">
            <label class="field">
              <span>כמות להמרה</span>
              <input type="number" id="conv-val" value="1" step="0.25" min="0">
            </label>
            <label class="field">
              <span>סוג המרה</span>
              <select id="conv-type">
                <option value="cup_ml">כוסות מדידה (240 מ״ל) ← מ״ל</option>
                <option value="cup_flour">כוסות קמח ← גרם (140 גר׳)</option>
                <option value="cup_sugar">כוסות סוכר ← גרם (200 גר׳)</option>
                <option value="cup_rice">כוסות אורז יבש ← גרם (195 גר׳)</option>
                <option value="tbsp_ml">כפות ← מ״ל (15 מ״ל)</option>
                <option value="c_to_f">צלזיוס (°C) ← פרנהייט (°F)</option>
                <option value="f_to_c">פרנהייט (°F) ← צלזיוס (°C)</option>
              </select>
            </label>
            <div class="stat-box" style="margin:0;">
              <span class="stat-label">תוצאה</span>
              <span class="stat-val" id="conv-result">240 מ״ל</span>
            </div>
          </div>
        ` : ''}
        ${(g.sections || []).map((s) => `
          <h4 style="margin:16px 0 8px;color:var(--primary-dark);">${esc(s.heading)}</h4>
          <ul>${(s.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
        `).join('')}
        ${g.table ? `
          <div class="guide-table-wrap">
            <table class="guide-table">
              <thead><tr>${g.table.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>${g.table.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
            </table>
          </div>
        ` : ''}
      </div>
    `;

    if (g.hasConverter) {
      const calc = () => {
        const v = parseFloat($('#conv-val').value) || 0;
        const t = $('#conv-type').value;
        let out = '';
        if (t === 'cup_ml') out = `${Math.round(v * 240)} מ״ל`;
        else if (t === 'cup_flour') out = `${Math.round(v * 140)} גרם`;
        else if (t === 'cup_sugar') out = `${Math.round(v * 200)} גרם`;
        else if (t === 'cup_rice') out = `${Math.round(v * 195)} גרם`;
        else if (t === 'tbsp_ml') out = `${Math.round(v * 15)} מ״ל`;
        else if (t === 'c_to_f') out = `${Math.round((v * 9) / 5 + 32)}°F`;
        else if (t === 'f_to_c') out = `${Math.round(((v - 32) * 5) / 9)}°C`;
        $('#conv-result').textContent = out;
      };
      $('#conv-val').addEventListener('input', calc);
      $('#conv-type').addEventListener('change', calc);
      calc();
    }
  }

  // --- Custom Recipe Editor (Item 19) ---
  function openRecipeEditor(existing = null) {
    const form = $('#recipe-editor-form');
    form.reset();
    $('#ed-preview-box').classList.add('hidden');
    state.editingImageDataUrl = null;
    $('#ed-image-preview-wrap').classList.add('hidden');

    if (existing) {
      $('#editor-modal-title').textContent = 'עריכת מתכון אישי';
      $('#ed-id').value = existing.id;
      $('#ed-title').value = existing.title || '';
      $('#ed-cuisine').value = existing.cuisine || 'israeli';
      $('#ed-subtitle').value = existing.subtitle || '';
      if ($('#ed-spice')) $('#ed-spice').value = String(existing.spiceLevel || 0);
      $('#ed-chapter').value = existing.primaryChapter || state.chapters[0]?.id || '';
      $('#ed-servings').value = existing.servings || 4;
      $('#ed-prep').value = existing.prepMin || 10;
      $('#ed-cook').value = existing.cookMin || 20;
      $('#ed-equipment').value = existing.equipment || '';
      $('#ed-ingredients').value = (existing.ingredients || []).flatMap((g) => g.items || []).join('\n');
      $('#ed-steps').value = (existing.steps || []).map((s) => s.text || '').join('\n');
      $('#ed-source-url').value = (existing.source && existing.source.url) || '';
      $('#ed-source-name').value = (existing.source && existing.source.creator) || '';
      $('#ed-tips').value = existing.customTips || '';
      if (existing.image && existing.image.startsWith('data:')) {
        state.editingImageDataUrl = existing.image;
        $('#ed-image-preview').src = existing.image;
        $('#ed-image-preview-wrap').classList.remove('hidden');
      }
    } else {
      $('#editor-modal-title').textContent = 'הוספת מתכון חדש';
      $('#ed-id').value = '';
      if ($('#ed-spice')) $('#ed-spice').value = '0';
    }
    $('#modal-recipe-editor').classList.remove('hidden');
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxW = 900;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function collectEditorRecipe() {
    const id = $('#ed-id').value || `my-${Date.now().toString(36)}`;
    const title = $('#ed-title').value.trim();
    const cuisine = $('#ed-cuisine').value;
    const subtitle = $('#ed-subtitle').value.trim() || 'מתכון אישי שנוסף במטבח של אילן';
    const spiceLevel = Math.min(3, Math.max(0, Number($('#ed-spice')?.value || 0)));
    const chapter = $('#ed-chapter').value;
    const servings = Math.max(1, Number($('#ed-servings').value) || 4);
    const prepMin = Math.max(0, Number($('#ed-prep').value) || 0);
    const cookMin = Math.max(0, Number($('#ed-cook').value) || 0);
    const equipment = $('#ed-equipment').value.trim() || 'ציוד מטבח בסיסי';
    const ingLines = $('#ed-ingredients').value.split('\n').map((l) => l.trim()).filter(Boolean);
    const stepLines = $('#ed-steps').value.split('\n').map((l) => l.trim()).filter(Boolean);
    const srcUrl = $('#ed-source-url').value.trim();
    const srcName = $('#ed-source-name').value.trim() || 'המטבח של אילן (אישי)';
    const tips = $('#ed-tips').value.trim();

    return {
      id,
      title,
      subtitle,
      cuisine,
      subCuisine: 'מתכון אישי',
      primaryChapter: chapter,
      chapters: chapter ? [chapter] : [],
      spiceLevel,
      spiceLabel: SPICE_META[spiceLevel]?.label || 'עדין (ללא חריפות)',
      isLocal: true,
      updatedAt: Date.now(),
      servings,
      prepMin,
      cookMin,
      restMin: 0,
      totalMin: prepMin + cookMin,
      difficulty: 'אישי',
      image: state.editingImageDataUrl || './assets/images/stew-pot.webp',
      imageAlt: `תמונה למתכון ${title}`,
      imageKind: state.editingImageDataUrl ? 'תמונה אישית' : 'איור להמחשה',
      imageCredit: state.editingImageDataUrl ? 'הועלה על ידי המשתמש' : 'המטבח של אילן',
      equipment,
      ingredients: [{ group: 'מצרכים', items: ingLines }],
      steps: stepLines.map((t, i) => ({ title: `שלב ${i + 1}`, text: t, readiness: '' })),
      customTips: tips,
      appliances: tips ? { induction: tips, oven: 'לפי ההוראות', airFryer: 'לפי ההוראות' } : null,
      nutrition: {
        servingSize: 'מנה אחת',
        kcal: null,
        carbsG: null,
        sugarsG: null,
        isEstimate: false,
        method: 'לא ידוע — ניתן להוסיף ערכים ידנית בעתיד.',
      },
      source: {
        creator: srcName,
        url: srcUrl || null,
        checkedAt: new Date().toISOString().slice(0, 10),
        adaptationNote: 'מתכון שנוסף באופן מקומי במכשיר.',
      },
      video: srcUrl
        ? { verified: true, url: srcUrl, creator: srcName, title: `קישור שהוזן למתכון ${title}`, relation: 'קישור אישי שהוזן', checkedAt: new Date().toISOString().slice(0, 10), accessNote: 'קישור חיצוני שהוזן ידנית.' }
        : { verified: false, url: null, note: 'לא הוזן קישור לסרטון.' },
    };
  }

  // --- Export Approved Recipe for Public GitHub Edition (Item 20) ---
  function exportApprovedPublicRecipe(r) {
    const clean = { ...r };
    delete clean.isLocal;
    delete clean.updatedAt;
    clean.isPublicAddition = true;
    const slug = (r.id || 'recipe').replace(/[^a-zA-Z0-9_-]/g, '');
    downloadJsonFile(`public-recipe-${slug}.json`, clean);
    showToast('המתכון יוצא ל-JSON נקי לפרסום ב-GitHub (ללא הערות פרטיות)');
  }

  function downloadJsonFile(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- Backup & Restore with Strict Validation & Overwrite Protection (Item 19) ---
  function exportFullBackup() {
    const payload = {
      format: 'ilan-cookbook-backup-v1',
      exportedAt: new Date().toISOString(),
      customRecipes: state.customRecipes,
      personal: state.personal,
    };
    downloadJsonFile(`ilan-cookbook-backup-${new Date().toISOString().slice(0, 10)}.json`, payload);
    showToast('קובץ גיבוי מלא הורד (כולל מתכונים אישיים ותמונות)');
  }

  function validateBackupPayload(obj) {
    if (!obj || typeof obj !== 'object') return 'הקובץ אינו אובייקט JSON תקין.';
    if (obj.format !== 'ilan-cookbook-backup-v1') return 'פורמט קובץ לא מזוהה (נדרש קובץ גיבוי של המטבח של אילן).';
    if (!Array.isArray(obj.customRecipes)) return 'רשימת המתכונים האישיים בקובץ אינה תקינה.';
    for (const r of obj.customRecipes) {
      if (!r || typeof r.id !== 'string' || typeof r.title !== 'string' || !Array.isArray(r.ingredients) || !Array.isArray(r.steps)) {
        return 'אחד המתכונים בקובץ הגיבוי פגום או חסר שדות חובה.';
      }
    }
    if (!obj.personal || typeof obj.personal !== 'object') return 'נתוני ההעדפות האישיות בקובץ אינם תקינים.';
    return null;
  }

  function handleBackupFileSelect(file) {
    const preview = $('#import-preview-panel');
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        const err = validateBackupPayload(parsed);
        if (err) {
          preview.innerHTML = `<p style="color:var(--danger);font-weight:700;">שגיאת אימות: ${esc(err)}</p>`;
          preview.classList.remove('hidden');
          return;
        }
        state.pendingImportData = parsed;
        const recCount = parsed.customRecipes.length;
        const favCount = Array.isArray(parsed.personal.favorites) ? parsed.personal.favorites.length : 0;
        const shopCount = Array.isArray(parsed.personal.shopping) ? parsed.personal.shopping.length : 0;
        const noteCount = parsed.personal.notes ? Object.keys(parsed.personal.notes).length : 0;

        preview.innerHTML = `
          <div style="font-weight:800;margin-bottom:6px;">קובץ הגיבוי תקין ✓</div>
          <p class="small-note" style="margin:0 0 10px;">
            נמצאו: <strong>${recCount}</strong> מתכונים אישיים (כולל תמונות), <strong>${favCount}</strong> מועדפים, <strong>${noteCount}</strong> הערות ו-<strong>${shopCount}</strong> פריטי קניות.
            בחרו כיצד לייבא (למניעת דריסה שקטה):
          </p>
          <div class="btn-row">
            <button type="button" id="btn-import-merge" class="btn btn-primary btn-sm">מזג בלי לדרוס קיים (מומלץ)</button>
            <button type="button" id="btn-import-replace" class="btn btn-danger-ghost btn-sm">החלף את כל המידע המקומי</button>
            <button type="button" id="btn-import-cancel" class="btn btn-ghost btn-sm">ביטול</button>
          </div>
        `;
        preview.classList.remove('hidden');

        $('#btn-import-merge').addEventListener('click', () => applyBackupImport('merge'));
        $('#btn-import-replace').addEventListener('click', async () => {
          const ok = await confirmDialog('אישור החלפת מידע קיים', 'פעולה זו תחליף את כל המתכונים האישיים, המועדפים וההערות במכשיר בנתוני הגיבוי. להמשיך?');
          if (ok) applyBackupImport('replace');
        });
        $('#btn-import-cancel').addEventListener('click', () => {
          state.pendingImportData = null;
          preview.classList.add('hidden');
        });
      } catch (_) {
        preview.innerHTML = `<p style="color:var(--danger);font-weight:700;">לא ניתן לקרוא את הקובץ — ודאו שמדובר בקובץ JSON תקין.</p>`;
        preview.classList.remove('hidden');
      }
    };
    reader.readAsText(file);
  }

  async function applyBackupImport(mode) {
    const data = state.pendingImportData;
    if (!data) return;
    if (mode === 'replace') {
      await clearAllCustomRecipesInDb();
      state.customRecipes = [];
      for (const r of data.customRecipes) {
        const clean = { ...r, isLocal: true };
        await saveCustomRecipeToDb(clean);
        state.customRecipes.push(clean);
      }
      const impMeal = data.personal.mealPlan && typeof data.personal.mealPlan === 'object' ? data.personal.mealPlan : null;
      state.personal = {
        favorites: Array.isArray(data.personal.favorites) ? data.personal.favorites : [],
        notes: data.personal.notes || {},
        ratings: data.personal.ratings || {},
        checkedSteps: data.personal.checkedSteps || {},
        checkedIngredients: data.personal.checkedIngredients || {},
        shopping: Array.isArray(data.personal.shopping) ? data.personal.shopping : [],
        mealPlan: impMeal && Array.isArray(impMeal.items) ? impMeal : { name: 'הארוחה שלי', items: [] },
        fontScale: typeof data.personal.fontScale === 'number' ? data.personal.fontScale : 1,
      };
    } else {
      // Safe merge: never silently overwrite existing custom recipe with same ID; preserve both
      const existingIds = new Set(state.customRecipes.map((x) => x.id));
      for (const r of data.customRecipes) {
        const copy = { ...r, isLocal: true };
        if (existingIds.has(copy.id)) {
          copy.id = `${copy.id}-imp-${Date.now().toString(36).slice(-3)}`;
        }
        await saveCustomRecipeToDb(copy);
        state.customRecipes.unshift(copy);
      }
      state.personal.favorites = Array.from(new Set([...state.personal.favorites, ...(data.personal.favorites || [])]));
      state.personal.notes = { ...(data.personal.notes || {}), ...state.personal.notes };
      state.personal.ratings = { ...(data.personal.ratings || {}), ...state.personal.ratings };
      const existingShop = new Set(state.personal.shopping.map((s) => s.text));
      for (const s of (data.personal.shopping || [])) {
        if (!existingShop.has(s.text)) state.personal.shopping.push(s);
      }
      if (data.personal.mealPlan && Array.isArray(data.personal.mealPlan.items)) {
        const existingMealIds = new Set((state.personal.mealPlan?.items || []).map((x) => x.id));
        for (const m of data.personal.mealPlan.items) {
          if (m && m.id && !existingMealIds.has(m.id)) state.personal.mealPlan.items.push(m);
        }
      }
    }

    applyFontScale();
    savePersonalState();
    renderRecipesGrid();
    renderSettingsPublicExportList();
    state.pendingImportData = null;
    $('#import-preview-panel').classList.add('hidden');
    showToast(mode === 'replace' ? 'הגיבוי שוחזר במלואו ✓' : 'הגיבוי מוזג בבטחה ללא דריסה ✓');
  }

  // --- Share Modal (Item 21) ---
  function openShareModal(recipe = null) {
    const body = $('#share-modal-body');

    if (recipe && recipe.isLocal) {
      // Local recipe: explicit user-initiated text or file share (never pretend there's a public URL)
      $('#share-modal-title').textContent = `שיתוף מתכון אישי: ${recipe.title}`;
      const textShare = [
        `🍳 ${recipe.title} (מתוך המטבח של אילן)`,
        `${recipe.servings} מנות | זמן כולל: ${recipe.totalMin} דק׳`,
        '',
        'מצרכים:',
        ...(recipe.ingredients || []).flatMap((g) => (g.items || []).map((i) => `• ${i}`)),
        '',
        'הכנה:',
        ...(recipe.steps || []).map((s, idx) => `${idx + 1}. ${s.text}`),
      ].join('\n');

      body.innerHTML = `
        <div class="privacy-callout">
          מתכון זה שמור <strong>רק במכשיר שלך</strong> ולכן אין לו קישור ציבורי עדיין. ניתן לשתף את תוכנו כטקסט או כקובץ JSON, או לפרסם אותו למהדורה הציבורית דרך GitHub.
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="btn-share-local-copy">📋 העתק מתכון כטקסט</button>
          <a class="btn btn-outline" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${encodeURIComponent(textShare)}">💬 שלח בוואטסאפ</a>
          <button type="button" class="btn btn-outline" id="btn-share-local-json">⬇ הורד קובץ JSON</button>
        </div>
      `;
      $('#btn-share-local-copy').addEventListener('click', () => copyText(textShare, 'תוכן המתכון הועתק'));
      $('#btn-share-local-json').addEventListener('click', () => exportApprovedPublicRecipe(recipe));
      $('#modal-share').classList.remove('hidden');
      return;
    }

    const shareUrl = getPublicShareUrl(recipe ? recipe.id : null);
    const title = recipe ? `${recipe.title} — המטבח של אילן` : 'המטבח של אילן — 1,001 מתכונים בעברית עם סרטונים';
    const waText = recipe
      ? `היי! קישור ישיר למתכון "${recipe.title}" מתוך המטבח של אילן:\n${shareUrl}`
      : `היי! שולח לך את ספר המתכונים "המטבח של אילן" (1,001 מתכונים בעברית עם סרטון לכל מתכון):\n${shareUrl}`;
    const qrSvg = generateQrSvgString(shareUrl);

    $('#share-modal-title').textContent = recipe ? `שיתוף מתכון: ${recipe.title}` : 'שיתוף הספר ״המטבח של אילן״';
    body.innerHTML = `
      <p class="small-note">הקישור הציבורי פותח ישירות את ${recipe ? 'המתכון הזה' : 'הספר'} בכל דפדפן ללא התחברות — <strong>ללא הערות אישיות, דירוגים, ארוחה או רשימת קניות</strong>.</p>
      <div class="share-url-row">
        <input type="text" id="share-url-input" value="${esc(shareUrl)}" readonly aria-label="קישור לשיתוף">
        <button type="button" class="btn btn-primary btn-sm" id="btn-copy-share-url">העתק</button>
      </div>
      <div class="btn-row">
        ${navigator.share ? '<button type="button" class="btn btn-primary" id="btn-native-share">📱 שיתוף בטלפון</button>' : ''}
        <a href="https://wa.me/?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline">💬 שיתוף בוואטסאפ</a>
      </div>
      <div class="qr-center">
        ${qrSvg || `<img src="./assets/qr/cookbook-home.svg" alt="קוד QR לשיתוף">`}
        <div class="small-note" style="margin-top:6px;">סרקו במצלמת הטלפון לפתיחה ישירה</div>
      </div>
    `;

    $('#btn-copy-share-url').addEventListener('click', () => copyText(shareUrl, 'הקישור הועתק ללוח ✓'));
    $('#btn-native-share')?.addEventListener('click', () => {
      navigator.share({ title, text: waText, url: shareUrl }).catch(() => {});
    });
    $('#modal-share').classList.remove('hidden');
  }

  function openKaitoQrModal() {
    const url = 'https://www.facebook.com/reel/1654800306332315';
    $('#share-modal-title').textContent = 'קוד QR לסרטון המקורי של שף קאיטו';
    $('#share-modal-body').innerHTML = `
      <p class="small-note">סרקו לפתיחת הסרטון המקורי של שף קאיטו בפייסבוק (נדרש אינטרנט, ועשויה להידרש התחברות לפייסבוק בחלק מהמכשירים).</p>
      <div class="qr-center">
        <img src="./assets/qr/video-jp-001.svg" alt="קוד QR לסרטון של שף קאיטו">
      </div>
      <div class="btn-row" style="justify-content:center;">
        <a href="${url}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">▶ פתח סרטון בפייסבוק</a>
        <button type="button" class="btn btn-outline" id="btn-copy-kaito">העתק קישור</button>
      </div>
    `;
    $('#btn-copy-kaito').addEventListener('click', () => copyText(url, 'קישור הסרטון הועתק'));
    $('#modal-share').classList.remove('hidden');
  }

  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(okMsg)).catch(() => fallbackCopy(text, okMsg));
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast(okMsg); } catch (_) { showToast('העתיקו ידנית מהשדה'); }
    ta.remove();
  }

  // --- Navigation & Helpers ---
  function switchView(viewName, { skipScrollReset = false } = {}) {
    stopSpeaking();
    state.activeView = viewName;
    ['recipes', 'detail', 'chapters', 'meal', 'favorites', 'shopping', 'guides'].forEach((v) => {
      const el = $(`#view-${v}`);
      if (el) el.classList.toggle('hidden', v !== viewName);
    });
    $$('.nav-link[data-view], .mnav-btn[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    if (viewName === 'chapters') renderChaptersView();
    if (viewName === 'meal') renderMealPlannerView();
    if (viewName === 'favorites') renderFavoritesView();
    if (viewName === 'shopping') renderShoppingView();
    if (viewName === 'guides') renderGuidesView();
    if (!skipScrollReset && viewName !== 'detail') {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function toggleFavorite(recipeId) {
    const idx = state.personal.favorites.indexOf(recipeId);
    if (idx >= 0) {
      state.personal.favorites.splice(idx, 1);
      showToast('הוסר מהמועדפים');
    } else {
      state.personal.favorites.push(recipeId);
      showToast('נשמר במועדפים ❤️');
    }
    savePersonalState();
  }

  function syncCuisineButtons() {
    $$('.cuisine-pill').forEach((btn) => {
      const on = btn.dataset.cuisine === state.activeCuisine;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function resetFilters() {
    state.activeCuisine = 'all';
    state.searchQuery = '';
    state.selectedChapter = '';
    state.spiceFilter = 'all';
    state.sortBy = 'default';
    state.quickFilters.clear();
    state.visibleCount = PAGE_SIZE;
    $('#search-input').value = '';
    $('#chapter-select').value = '';
    if ($('#spice-select')) $('#spice-select').value = 'all';
    if ($('#sort-select')) $('#sort-select').value = 'default';
    $$('.chip-btn').forEach((b) => b.classList.remove('active'));
    syncCuisineButtons();
    renderRecipesGrid();
  }

  function renderSettingsPublicExportList() {
    const box = $('#public-export-list');
    if (!box) return;
    if (!state.customRecipes.length) {
      box.innerHTML = `<p class="small-note">אין כרגע מתכונים אישיים לייצוא. הוסיפו מתכון דרך ״+ הוספת מתכון״ כדי לראות אותו כאן.</p>`;
      return;
    }
    box.innerHTML = `
      <div style="font-weight:700;margin:8px 0 6px;">המתכונים האישיים שלך (מוכנים לייצוא ציבורי):</div>
      <div class="btn-row">
        ${state.customRecipes.map((r) => `<button type="button" class="btn btn-sm btn-outline" data-pub-exp="${esc(r.id)}">⬇ ייצא ״${esc(r.title)}״</button>`).join('')}
      </div>
    `;
    $$('button[data-pub-exp]', box).forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = state.customRecipes.find((x) => x.id === btn.dataset.pubExp);
        if (rec) exportApprovedPublicRecipe(rec);
      });
    });
  }

  // --- PWA & Service Worker Registration (Item 22) ---
  function initPwaAndServiceWorker() {
    const indicator = $('#offline-indicator');
    const settingsNote = $('#settings-offline-note');

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('#btn-install-pwa').classList.remove('hidden');
    });

    $('#btn-install-pwa').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      $('#btn-install-pwa').classList.add('hidden');
    });

    const updateOnlineText = () => {
      if (!navigator.onLine) {
        indicator.textContent = '📴 מצב ללא אינטרנט — כל 1,001 המתכונים והאיורים זמינים (סרטונים חיצוניים דורשים רשת)';
        indicator.classList.add('ready');
      }
    };
    window.addEventListener('offline', updateOnlineText);
    window.addEventListener('online', () => {
      indicator.textContent = '✓ הספר מוכן לשימוש גם ללא אינטרנט (סרטונים חיצוניים דורשים אינטרנט)';
      indicator.classList.add('ready');
    });

    if (!('serviceWorker' in navigator)) {
      indicator.textContent = 'דפדפן זה אינו תומך בשמירה ללא אינטרנט';
      return;
    }

    navigator.serviceWorker.addEventListener('message', (event) => {
      const d = event.data || {};
      if (d.type === 'CACHE_PROGRESS') {
        indicator.textContent = `⏳ שומר ספר לשימוש ללא אינטרנט (${d.done}/${d.total})...`;
      } else if (d.type === 'CACHE_READY' || d.type === 'SW_ACTIVATED') {
        indicator.textContent = '✓ הספר וכל 1,001 המתכונים נשמרו לשימוש ללא אינטרנט (סרטונים חיצוניים דורשים אינטרנט)';
        indicator.classList.add('ready');
        if (settingsNote) settingsNote.textContent = `גרסת מטמון פעילה: ${d.version || 'v2.0.0'} — הספר מוכן לפתיחה ללא רשת.`;
      }
    });

    navigator.serviceWorker.register('./service-worker.js', { scope: './' }).then((reg) => {
      const checkWaiting = (worker) => {
        if (!worker) return;
        state.waitingWorker = worker;
        $('#update-banner').classList.remove('hidden');
      };
      if (reg.waiting) checkWaiting(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            checkWaiting(nw);
          }
        });
      });
      if (reg.active) {
        reg.active.postMessage({ type: 'CHECK_CACHE_STATUS' });
      }
    }).catch(() => {
      indicator.textContent = 'טעינה ישירה פעילה';
    });

    $('#btn-apply-update').addEventListener('click', () => {
      if (state.waitingWorker) {
        state.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      } else {
        location.reload();
      }
    });
  }

  // --- Wire Global Events ---
  function bindGlobalEvents() {
    // Nav switching
    $$('.nav-link[data-view], .mnav-btn[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (location.search.includes('recipe=')) {
          history.pushState({}, '', location.pathname);
        }
        switchView(btn.dataset.view);
      });
    });

    $('#btn-brand-home').addEventListener('click', () => {
      if (location.search.includes('recipe=')) history.pushState({}, '', location.pathname);
      resetFilters();
      switchView('recipes');
    });

    // Hero actions
    $('#btn-open-signature').addEventListener('click', () => openRecipe('jp-001'));
    $('#btn-kaito-qr').addEventListener('click', openKaitoQrModal);

    // Font zoom
    $('#btn-font-dec').addEventListener('click', () => changeFontScale(-0.1));
    $('#btn-font-reset').addEventListener('click', () => changeFontScale(0));
    $('#btn-font-inc').addEventListener('click', () => changeFontScale(0.1));

    // Cuisine tabs
    $$('.cuisine-pill[data-cuisine]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeCuisine = btn.dataset.cuisine;
        state.visibleCount = PAGE_SIZE;
        syncCuisineButtons();
        renderRecipesGrid();
      });
    });

    $('#btn-quick-favs-bar')?.addEventListener('click', () => switchView('favorites'));

    // Search, Chapter, Spice Filter & Sort
    let searchDebounce = null;
    $('#search-input').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      state.visibleCount = PAGE_SIZE;
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(renderRecipesGrid, 120);
    });

    $('#chapter-select').addEventListener('change', (e) => {
      state.selectedChapter = e.target.value;
      state.visibleCount = PAGE_SIZE;
      renderRecipesGrid();
    });

    $('#spice-select')?.addEventListener('change', (e) => {
      state.spiceFilter = e.target.value;
      state.visibleCount = PAGE_SIZE;
      renderRecipesGrid();
    });

    $('#sort-select')?.addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      state.visibleCount = PAGE_SIZE;
      renderRecipesGrid();
    });

    $$('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.quick;
        if (state.quickFilters.has(key)) {
          state.quickFilters.delete(key);
          btn.classList.remove('active');
        } else {
          state.quickFilters.add(key);
          btn.classList.add('active');
        }
        state.visibleCount = PAGE_SIZE;
        renderRecipesGrid();
      });
    });

    $('#btn-reset-filters').addEventListener('click', resetFilters);

    $('#btn-load-more').addEventListener('click', () => {
      state.visibleCount += PAGE_SIZE;
      renderRecipesGrid();
    });

    // Delegated click for recipe cards, favorite/meal buttons & glossary inline terms
    document.addEventListener('click', (e) => {
      const favBtn = e.target.closest('button[data-toggle-fav]');
      if (favBtn) {
        e.stopPropagation();
        const rid = favBtn.dataset.toggleFav;
        toggleFavorite(rid);
        if (state.activeView === 'recipes') renderRecipesGrid();
        if (state.activeView === 'favorites') renderFavoritesView();
        return;
      }

      const mealBtn = e.target.closest('button[data-toggle-meal]');
      if (mealBtn) {
        e.stopPropagation();
        const rid = mealBtn.dataset.toggleMeal;
        toggleMealRecipe(rid);
        if (state.activeView === 'recipes') renderRecipesGrid();
        if (state.activeView === 'favorites') renderFavoritesView();
        if (state.activeView === 'meal') renderMealPlannerView();
        return;
      }

      const openTarget = e.target.closest('[data-open-recipe]');
      if (openTarget) {
        openRecipe(openTarget.dataset.openRecipe);
        return;
      }

      const glBtn = e.target.closest('button[data-glossary-id]');
      if (glBtn) {
        openGlossaryModal(glBtn.dataset.glossaryId, glBtn.dataset.returnStep);
        return;
      }

      const closeModalBtn = e.target.closest('[data-close-modal]');
      if (closeModalBtn) {
        $(`#${closeModalBtn.dataset.closeModal}`).classList.add('hidden');
      }
    });

    // Glossary return button (Item 12)
    $('#btn-glossary-return').addEventListener('click', () => {
      $('#modal-glossary').classList.add('hidden');
      if (state.glossaryReturnTarget) {
        const el = document.getElementById(state.glossaryReturnTarget);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.style.outline = '3px solid var(--primary)';
          setTimeout(() => { el.style.outline = ''; }, 1600);
        }
      }
    });

    // Cooking Mode controls
    $('#cm-close').addEventListener('click', closeCookingMode);
    $('#cm-toggle-ing').addEventListener('click', () => $('#cm-ing-drawer').classList.toggle('hidden'));
    $('#cm-speak-step')?.addEventListener('click', (e) => {
      const { recipe, stepIdx } = state.cookingMode;
      const st = (recipe?.steps || [])[stepIdx];
      if (!st) return;
      const speech = `שלב ${stepIdx + 1}: ${st.title ? `${st.title}. ` : ''}${st.text || ''}${st.readiness ? `. סימן מוכנות: ${st.readiness}` : ''}`;
      toggleSpeakHebrew(speech, e.currentTarget, '🔊 הקרא שלב');
    });
    $('#cm-prev').addEventListener('click', () => {
      if (state.cookingMode.stepIdx > 0) {
        state.cookingMode.stepIdx -= 1;
        renderCookingStep();
      }
    });
    $('#cm-next').addEventListener('click', () => {
      const total = (state.cookingMode.recipe?.steps || []).length;
      if (state.cookingMode.stepIdx < total - 1) {
        state.cookingMode.stepIdx += 1;
        renderCookingStep();
      } else {
        closeCookingMode();
        showToast('בתיאבון! סיימתם את כל השלבים 🎉');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.cookingMode.open) closeCookingMode();
        $$('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
      } else if (state.cookingMode.open) {
        if (e.key === 'ArrowLeft') $('#cm-next').click();
        if (e.key === 'ArrowRight') $('#cm-prev').click();
      }
    });

    // Add Recipe Triggers
    $('#btn-add-recipe-top').addEventListener('click', () => openRecipeEditor(null));
    $('#btn-add-recipe-mobile').addEventListener('click', () => openRecipeEditor(null));

    $('#ed-image-file').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const dataUrl = await compressImageFile(f);
        state.editingImageDataUrl = dataUrl;
        $('#ed-image-preview').src = dataUrl;
        $('#ed-image-preview-wrap').classList.remove('hidden');
      } catch (_) {
        showToast('לא ניתן היה לעבד את התמונה');
      }
    });

    $('#btn-clear-ed-img').addEventListener('click', () => {
      state.editingImageDataUrl = null;
      $('#ed-image-file').value = '';
      $('#ed-image-preview-wrap').classList.add('hidden');
    });

    $('#btn-ed-preview').addEventListener('click', () => {
      const rec = collectEditorRecipe();
      const box = $('#ed-preview-box');
      if (!rec.title) {
        showToast('הזינו קודם שם מתכון לתצוגה מקדימה');
        return;
      }
      box.innerHTML = `
        <h4 style="margin:0 0 6px;">תצוגה מקדימה: ${esc(rec.title)}</h4>
        <div class="small-note">${esc(CUISINE_LABELS[rec.cuisine] || '')} · ${rec.servings} מנות · זמן כולל ${rec.totalMin} דק׳</div>
        <p style="margin:6px 0;"><strong>מצרכים (${rec.ingredients[0].items.length}):</strong> ${esc(rec.ingredients[0].items.slice(0, 4).join(' · '))}</p>
        <p style="margin:0;"><strong>שלבים (${rec.steps.length}):</strong> ${esc(rec.steps[0]?.text || '')}</p>
      `;
      box.classList.remove('hidden');
    });

    $('#recipe-editor-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const rec = collectEditorRecipe();
      if (!rec.title || rec.ingredients[0].items.length === 0 || rec.steps.length === 0) {
        showToast('יש למלא שם מתכון, לפחות מצרך אחד ולפחות שלב הכנה אחד');
        return;
      }
      await saveCustomRecipeToDb(rec);
      const idx = state.customRecipes.findIndex((x) => x.id === rec.id);
      if (idx >= 0) state.customRecipes[idx] = rec;
      else state.customRecipes.unshift(rec);

      $('#modal-recipe-editor').classList.add('hidden');
      updateBadges();
      renderRecipesGrid();
      showToast('המתכון נשמר במכשיר בהצלחה ✓');
      openRecipe(rec.id, { pushUrl: false });
    });

    // Shopping list controls & full exports
    $('#shopping-add-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('#shopping-new-item');
      const val = inp.value.trim();
      if (!val) return;
      state.personal.shopping.unshift({
        id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: val,
        from: 'הוספה ידנית',
        bought: false,
      });
      inp.value = '';
      savePersonalState();
      renderShoppingView();
    });

    $('#shop-group-aisles')?.addEventListener('change', (e) => {
      state.shopGroupByAisle = Boolean(e.target.checked);
      renderShoppingView();
    });

    $('#btn-shop-whatsapp')?.addEventListener('click', () => {
      const pending = state.personal.shopping.filter((i) => !i.bought);
      if (!pending.length) return showToast('אין פריטים פתוחים לשליחה');
      const txt = formatShoppingExportText(state.personal.shopping, 'רשימת הקניות שלי', state.shopGroupByAisle);
      window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener,noreferrer');
    });

    $('#btn-shop-copy').addEventListener('click', () => {
      const pending = state.personal.shopping.filter((i) => !i.bought);
      if (!pending.length) return showToast('אין פריטים פתוחים להעתקה');
      const txt = formatShoppingExportText(state.personal.shopping, 'רשימת הקניות שלי', state.shopGroupByAisle);
      copyText(txt, 'רשימת הקניות הועתקה ✓');
    });

    $('#btn-shop-txt')?.addEventListener('click', () => {
      const pending = state.personal.shopping.filter((i) => !i.bought);
      if (!pending.length) return showToast('אין פריטים פתוחים לייצוא');
      const txt = formatShoppingExportText(state.personal.shopping, 'רשימת הקניות שלי', state.shopGroupByAisle);
      downloadTextFile(`ilan-shopping-list-${new Date().toISOString().slice(0, 10)}.txt`, txt);
      showToast('קובץ רשימת הקניות הורד (.txt) ✓');
    });

    $('#btn-shop-csv')?.addEventListener('click', () => {
      const pending = state.personal.shopping.filter((i) => !i.bought);
      if (!pending.length) return showToast('אין פריטים פתוחים לייצוא');
      downloadTextFile(`ilan-shopping-list-${new Date().toISOString().slice(0, 10)}.csv`, formatShoppingCsv(state.personal.shopping), 'text/csv;charset=utf-8');
      showToast('קובץ רשימת הקניות לאקסל הורד (.csv) ✓');
    });

    $('#btn-shop-print')?.addEventListener('click', () => {
      const pending = state.personal.shopping.filter((i) => !i.bought);
      if (!pending.length) return showToast('אין פריטים פתוחים להדפסה');
      openPrintableHtml('רשימת הקניות שלי', buildShoppingPrintHtml(state.personal.shopping, 'רשימת הקניות שלי'), `ilan-shopping-list-${new Date().toISOString().slice(0, 10)}.html`);
    });

    $('#btn-shop-clear-done').addEventListener('click', () => {
      state.personal.shopping = state.personal.shopping.filter((i) => !i.bought);
      savePersonalState();
      renderShoppingView();
      showToast('פריטים שנקנו הוסרו');
    });

    $('#btn-shop-clear-all').addEventListener('click', async () => {
      if (!state.personal.shopping.length) return;
      const ok = await confirmDialog('ניקוי רשימת הקניות', 'למחוק את כל הפריטים מרשימת הקניות?');
      if (!ok) return;
      state.personal.shopping = [];
      savePersonalState();
      renderShoppingView();
    });

    // Share book & Settings modal
    $('#btn-share-book').addEventListener('click', () => openShareModal(null));
    $('#btn-footer-qr').addEventListener('click', () => openShareModal(null));
    $('#btn-footer-report').addEventListener('click', () => {
      state.activeGuideId = 'guide-report';
      switchView('guides');
    });

    const openSettings = () => {
      renderSettingsPublicExportList();
      $('#modal-settings').classList.remove('hidden');
    };
    $('#btn-settings-modal').addEventListener('click', openSettings);
    $('#btn-install-help').addEventListener('click', openSettings);

    $('#btn-export-backup').addEventListener('click', exportFullBackup);
    $('#input-import-backup').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) handleBackupFileSelect(f);
      e.target.value = '';
    });

    // Browser back/forward for ?recipe=<id>
    window.addEventListener('popstate', () => {
      const params = new URLSearchParams(location.search);
      const rid = params.get('recipe');
      if (rid && findRecipeById(rid)) {
        openRecipe(rid, { pushUrl: false });
      } else {
        state.activeRecipeId = null;
        switchView('recipes', { skipScrollReset: true });
      }
    });
  }

  // --- Bootstrap ---
  async function init() {
    loadPersonalState();
    bindGlobalEvents();
    initPwaAndServiceWorker();

    try {
      const [chaptersRes, recipesRes, guidesRes, pubRes] = await Promise.all([
        fetch('./data/chapters.json'),
        fetch('./data/recipes.json'),
        fetch('./data/guides.json'),
        fetch('./data/public-additions.json').catch(() => null),
      ]);

      state.chapters = await chaptersRes.json();
      state.chapterMap = new Map(state.chapters.map((c) => [c.id, c]));
      state.baseRecipes = await recipesRes.json();
      const guidesPayload = await guidesRes.json();
      state.guides = guidesPayload.guides || [];
      state.glossary = guidesPayload.glossary || [];
      state.report = guidesPayload.report || null;
      if (pubRes && pubRes.ok) {
        const pubData = await pubRes.json();
        state.publicAdditions = Array.isArray(pubData) ? pubData : [];
      }

      prepareGlossaryLinker();
      await loadCustomRecipes();

      // Populate chapter dropdowns
      const chSelect = $('#chapter-select');
      const edChSelect = $('#ed-chapter');
      for (const ch of state.chapters) {
        const opt1 = new Option(`${ch.icon} ${ch.title} (${ch.count || 0})`, ch.id);
        chSelect.appendChild(opt1);
        const opt2 = new Option(`${ch.icon} ${ch.title}`, ch.id);
        edChSelect.appendChild(opt2);
      }

      updateBadges();
      renderRecipesGrid();

      // Handle direct share URL (?recipe=<id>) on cold load or refresh (Item 21)
      const params = new URLSearchParams(location.search);
      const initialRecipeId = params.get('recipe');
      if (initialRecipeId && findRecipeById(initialRecipeId)) {
        openRecipe(initialRecipeId, { pushUrl: false });
      }
    } catch (err) {
      $('#recipes-grid').innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3>שגיאה בטעינת נתוני הספר</h3>
          <p>נסו לרענן את העמוד. (${esc(err.message)})</p>
        </div>
      `;
    }
  }

  init();
})();
