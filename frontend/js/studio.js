const MODEL_CONFIG = {
  left:  { size: '5x15',  captures: 3, slots: 6 },
  right: { size: '10x15', captures: 6, slots: 6 },
};

const StudioState = {
  model    : null,     
  frame    : null,       
  photoData: [],         
  livePreviewSlots: [],
  clipPromises: [],
  bundleBlob: null,
  bundleBuildId: 0,
  replayData: null,
};

let welcomeStream   = null;
let cameraStream    = null;
let photoTakenCount = 0;
let isCountingDown  = false;
let countdownIntervalId = null;
let currentFilter   = 'normal';
let activeClip      = null;
let liveReplay      = null;

const THEME_CATEGORIES = ['free', 'premium', 'custom'];
const CUSTOM_LOCKED_MESSAGE = 'Masukin token dulu buat akses bingkai custom';
const PREMIUM_TAG_HTML =
  '<span class="theme-tag"><img src="assets/images/premium.png" alt="" width="12" height="12">Premium</span>';

let activeThemeCategory = 'free';
const dom = {};

function byId(elementId) {
  return document.getElementById(elementId);
}

function cacheDomElements() {
  dom.themeGrid         = byId('theme-grid');
  dom.themeTabs         = byId('theme-tabs');
  dom.themePreview      = byId('theme-preview');
  dom.nextThemeButton   = byId('btn-next-theme');
  dom.liveFrameOverlay  = byId('live-frame-overlay');
  dom.tokenModal        = byId('token-modal');
  dom.tokenInput        = byId('token-input');
  dom.tokenError        = byId('token-error');
  dom.tokenSubmitButton = byId('btn-token-submit');
}

document.addEventListener('DOMContentLoaded', async () => {
  requireLoggedIn('studio.html');
  cacheDomElements();
  setupThemeEvents();
  setupTokenModal();
  setupNextConfirmModal();
  setupEmailForm();
  setupEmailSentModal();
  setupPrintCountControls();
  setupPaymentScreen();
  setupFilterEvents();
  startWelcomeCamera();
  await loadStudioData();
});

async function loadStudioData() {
  try {
    await Promise.all([loadFrames(), refreshPremiumStatus(), restoreCustomFrames()]);
  } catch (err) {
    showToast(err.message || 'Gagal memuat bingkai.');
  }
}

function goToScreen(screenId) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(screenId).classList.add('active');

  if (screenId === 'screen-count') preparePrintCountScreen();
  if (screenId === 'screen-payment') preparePaymentScreen();
  if (screenId !== 'screen-payment') stopPaymentPolling();
  if (screenId === 'screen-theme') showThemeScreen();
  if (screenId !== 'screen-result') stopReplayVideo();
  if (screenId === 'screen-result') processResult();
  if (screenId === 'screen-camera') startFilterPreview();
  else stopFilterPreview();
}

// Admin memilih jumlah cetak setelah pilih model, customer langsung ke pilih tema.
// Kalau sesi ini sudah dibayar, halaman jumlah cetak dan pembayaran dilewati supaya tidak bayar dua kali.
function goAfterModelSelection() {
  const needsPrintCount = isAdminUser() && !hasPaidSession();
  goToScreen(needsPrintCount ? 'screen-count' : 'screen-theme');
}

// Halaman pembayaran QRIS hanya muncul kalau PAYMENT_ENABLED menyala.
function goAfterPrintCount() {
  goToScreen(PAYMENT_ENABLED ? 'screen-payment' : 'screen-theme');
}

function goBackFromTheme() {
  const backToPrintCount = isAdminUser() && !PAYMENT_ENABLED;
  goToScreen(backToPrintCount ? 'screen-count' : 'screen-frame');
}

// Admin: studio dibuka layar penuh supaya bar alamat browser tidak terlihat.
// Browser hanya mengizinkan layar penuh dari klik pengguna, jadi ini dipanggil saat tombol start ditekan.
function enterAdminFullscreen() {
  if (!isAdminUser() || document.fullscreenElement) return;
  const root = document.documentElement;
  const requestFullscreen = root.requestFullscreen || root.webkitRequestFullscreen;
  if (!requestFullscreen) return;
  try {
    const request = requestFullscreen.call(root);
    if (request && request.catch) request.catch((err) => console.warn('Layar penuh ditolak:', err));
  } catch (err) {
    console.warn('Layar penuh tidak didukung:', err);
  }
}

function startApp() {
  enterAdminFullscreen();
  startSessionTimer();
  goToScreen('screen-frame');
}


async function startWelcomeCamera() {
  try {
    if (!welcomeStream) {
      welcomeStream = await openConfiguredCameraStream();
    }
    const video = document.getElementById('welcome-video');
    if (video) {
      video.srcObject = welcomeStream;
      await video.play();
    }
  } catch {
    console.log('Kamera belum aktif.');
  }
}


function selectModel(model) {
  StudioState.model = model;
  StudioState.frame = null;

  document.querySelectorAll('.frame-option').forEach((el) => el.classList.remove('selected'));
  document.getElementById(`frame-${model}-option`).classList.add('selected');
  document.getElementById('btn-next-frame-model').disabled = false;
}


function setupThemeEvents() {
  dom.themeGrid.addEventListener('click', (event) => {
    const option = event.target.closest('.theme-option');
    if (option) onThemeClick(Number(option.dataset.frameId), option.dataset.allowed === 'true');
  });
  dom.themeTabs.addEventListener('click', (event) => {
    const tab = event.target.closest('.theme-tab');
    if (tab) switchThemeTab(tab.dataset.category);
  });
  byId('btn-open-token').addEventListener('click', openTokenModal);
  setupThemeCarousel();
}

function setupThemeCarousel() {
  byId('theme-scroll-prev').addEventListener('click', () => scrollThemes(-1));
  byId('theme-scroll-next').addEventListener('click', () => scrollThemes(1));
  dom.themeGrid.addEventListener('scroll', updateThemeArrows, { passive: true });
  window.addEventListener('resize', updateThemeArrows);
}

function scrollThemes(direction) {
  dom.themeGrid.scrollBy({ left: direction * dom.themeGrid.clientWidth * 0.8, behavior: 'smooth' });
}

function updateThemeArrows() {
  const track = dom.themeGrid;
  const maxScroll = track.scrollWidth - track.clientWidth;
  byId('theme-scroll-prev').disabled = track.scrollLeft <= 2;
  byId('theme-scroll-next').disabled = track.scrollLeft >= maxScroll - 2;
}

function revealSelectedTheme() {
  const track = dom.themeGrid;
  const selected = track.querySelector('.theme-option.selected');
  const targetLeft = selected
    ? selected.parentElement.offsetLeft - (track.clientWidth - selected.offsetWidth) / 2
    : 0;
  track.scrollTo({ left: Math.max(0, targetLeft), behavior: 'instant' });
  updateThemeArrows();
}

function showThemeScreen() {
  if (StudioState.frame) activeThemeCategory = StudioState.frame.category;
  renderThemeGrid();
}

function switchThemeTab(category) {
  if (!THEME_CATEGORIES.includes(category) || category === activeThemeCategory) return;
  activeThemeCategory = category;
  renderThemeGrid();
}

function getThemesForActiveTab() {
  const { size } = MODEL_CONFIG[StudioState.model];
  if (activeThemeCategory === 'custom') return getCustomFramesBySize(size);
  return getFramesBySize(size).filter((frame) => frame.category === activeThemeCategory);
}

function getEmptyThemeMessage() {
  if (activeThemeCategory !== 'custom') return 'Belum ada bingkai untuk model ini. Hubungi admin.';
  return hasCustomAccess() ? 'Belum ada bingkai custom untuk model ini.' : CUSTOM_LOCKED_MESSAGE;
}

function buildThemeOptionHtml(frame) {
  const { allowed } = checkFrameAccess(frame);
  const premiumTag = frame.category === 'premium' ? PREMIUM_TAG_HTML : '';
  return `
    <div class="theme-item">
      <div class="theme-option" data-frame-id="${frame.id}" data-allowed="${allowed}">
        <img src="${frame.image_url}" alt="${escapeHtml(frame.name)}" loading="lazy" decoding="async">
      </div>
      ${premiumTag}
    </div>`;
}

function updateThemeTabs() {
  dom.themeTabs.querySelectorAll('.theme-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.category === activeThemeCategory);
  });
}

function markSelectedTheme() {
  dom.themeGrid.querySelectorAll('.theme-option').forEach((option) => {
    option.classList.toggle('selected', Number(option.dataset.frameId) === StudioState.frame?.id);
  });
}

function renderThemeGrid() {
  const themes = getThemesForActiveTab();
  updateThemeTabs();

  if (!themes.length) {
    dom.themeGrid.innerHTML = `<p class="theme-empty">${getEmptyThemeMessage()}</p>`;
  } else {
    dom.themeGrid.innerHTML = themes.map(buildThemeOptionHtml).join('');
    if (!StudioState.frame) selectFirstAllowedTheme(themes);
    markSelectedTheme();
  }
  dom.nextThemeButton.disabled = !StudioState.frame;
  revealSelectedTheme();
}

function selectFirstAllowedTheme(themes) {
  const firstAllowed = themes.find((frame) => checkFrameAccess(frame).allowed);
  if (firstAllowed) applyThemeSelection(firstAllowed);
}

function applyThemeSelection(frame) {
  StudioState.frame = frame;
  dom.liveFrameOverlay.src = frame.image_url;
  dom.liveFrameOverlay.style.display = 'block';
  dom.themePreview.style.backgroundImage = `url('${frame.image_url}')`;
  dom.nextThemeButton.disabled = false;
}

function onThemeClick(frameId, allowed) {
  if (!allowed) {
    location.href = 'premium.html';
    return;
  }
  const frame = findFrameById(frameId);
  if (!frame) return;
  applyThemeSelection(frame);
  markSelectedTheme();
}


function setupTokenModal() {
  byId('btn-token-cancel').addEventListener('click', closeTokenModal);
  dom.tokenSubmitButton.addEventListener('click', submitToken);
  dom.tokenInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submitToken();
  });
}

function openNextConfirmModal() {
  byId('next-confirm-modal').classList.add('open');
}

function closeNextConfirmModal() {
  byId('next-confirm-modal').classList.remove('open');
}

function setupNextConfirmModal() {
  byId('btn-next-cancel').addEventListener('click', closeNextConfirmModal);
  byId('btn-next-confirm').addEventListener('click', () => {
    closeNextConfirmModal();
    goToScreen('screen-result');
  });
}

function openTokenModal() {
  dom.tokenInput.value = '';
  setTokenError('');
  dom.tokenModal.classList.add('open');
  dom.tokenInput.focus();
}

function closeTokenModal() {
  dom.tokenModal.classList.remove('open');
}

function setTokenError(message) {
  dom.tokenError.textContent = message;
}

function setTokenBusy(isBusy) {
  dom.tokenSubmitButton.disabled = isBusy;
  dom.tokenSubmitButton.textContent = isBusy ? 'Memeriksa...' : 'Buka';
}

function describeTokenResult(frames) {
  const { size } = MODEL_CONFIG[StudioState.model];
  if (frames.some((frame) => frame.size === size)) return 'Token valid. Bingkai custom terbuka.';
  return `Token valid, tapi bingkainya untuk ukuran ${frames[0].size}. Pilih model yang sesuai.`;
}

async function submitToken() {
  const token = dom.tokenInput.value.trim();
  if (!token) {
    setTokenError('Masukkan token terlebih dahulu.');
    return;
  }

  setTokenBusy(true);
  try {
    const frames = await verifyCustomToken(token);
    closeTokenModal();
    activeThemeCategory = 'custom';
    renderThemeGrid();
    showToast(describeTokenResult(frames));
  } catch (err) {
    setTokenError(err.message || 'Token tidak valid.');
  } finally {
    setTokenBusy(false);
  }
}

function renderFilterButtons() {
  byId('filter-list').innerHTML = PHOTO_FILTERS.map(buildFilterButtonHtml).join('');
}

function markActiveFilter() {
  byId('filter-list').querySelectorAll('.filter-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.filterId === currentFilter);
  });
}

function setFilter(filterId) {
  currentFilter = findPhotoFilter(filterId).id;
  byId('video').style.filter = findPhotoFilter(currentFilter).css;
  markActiveFilter();
}

function centerFilterItem(item) {
  const list = byId('filter-list');
  list.scrollLeft = item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2;
}

// Roda mouse vertikal menggeser daftar filter ke samping (desktop).
function scrollFilterListHorizontally(event) {
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  byId('filter-list').scrollLeft += event.deltaY;
}

function setupFilterEvents() {
  renderFilterButtons();
  byId('filter-list').addEventListener('click', (event) => {
    const item = event.target.closest('.filter-item');
    if (!item) return;
    setFilter(item.dataset.filterId);
    centerFilterItem(item);
  });
  byId('filter-list').addEventListener('wheel', scrollFilterListHorizontally, { passive: false });
  markActiveFilter();
}

async function startCameraSession() {
  if (!StudioState.frame) return;

  StudioState.photoData = [];
  StudioState.clipPromises = [];
  photoTakenCount = 0;
  isCountingDown = false;

  const config = MODEL_CONFIG[StudioState.model];
  StudioState.livePreviewSlots = new Array(config.slots).fill(null);

  const overlay = document.getElementById('live-frame-overlay');
  overlay.src = StudioState.frame.image_url;
  overlay.style.display = 'block';

  document.getElementById('btn-next-frame').disabled = true;
  renderLivePreview();
  updateCameraCounter();

  try {
    cameraStream = cameraStream || welcomeStream
      || await openConfiguredCameraStream();
    const video = document.getElementById('video');
    video.srcObject = cameraStream;
    await video.play();
    setFilter(currentFilter);
  } catch {
    alert('Gagal mengakses kamera.');
  }
}

function updateCameraCounter() {
  const config = MODEL_CONFIG[StudioState.model];
  document.getElementById('camera-counter').textContent = `Foto ${photoTakenCount}/${config.captures}`;
}

function renderLivePreview() {
  const config = MODEL_CONFIG[StudioState.model];
  const slotsContainer = document.getElementById('live-frame-slots');
  const retakeLayer = document.getElementById('retake-layer');
  slotsContainer.innerHTML = '';
  retakeLayer.innerHTML = '';

  for (let i = 0; i < config.slots; i++) {
    const slotEl     = document.createElement('div');
    slotEl.className = 'live-slot';
    if (StudioState.livePreviewSlots[i]) {
      const img = document.createElement('img');
      img.src   = StudioState.livePreviewSlots[i];
      slotEl.appendChild(img);
    }
    slotsContainer.appendChild(slotEl);
  }

  const previewBox = document.getElementById('live-frame-preview').getBoundingClientRect();
  slotsContainer.querySelectorAll('.live-slot').forEach((slotEl, i) => {
    if (!StudioState.livePreviewSlots[i]) return;
    const rect = slotEl.getBoundingClientRect();
    const btn = document.createElement('button');
    btn.className   = 'retake-btn';
    btn.textContent = 'Retake';
    btn.style.top   = `${rect.top - previewBox.top + 10}px`;
    btn.style.left  = `${rect.left - previewBox.left + rect.width / 2 - 50}px`;
    btn.onclick     = (event) => { event.stopPropagation(); retakeSlot(i); };
    retakeLayer.appendChild(btn);
  });
}

function startCountdown() {
  const config = MODEL_CONFIG[StudioState.model];
  if (isCountingDown || photoTakenCount >= config.captures) return;

  isCountingDown = true;
  activeClip = startCountdownClip(byId('video'), () => findPhotoFilter(currentFilter).css);
  const overlay = document.getElementById('countdown-overlay');
  const text = document.getElementById('countdown-text');
  let count = 3;
  text.textContent = count;
  overlay.classList.add('active');

  countdownIntervalId = setInterval(() => {
    count--;
    if (count > 0) {
      text.textContent = count;
      return;
    }
    text.textContent = '';
    overlay.classList.remove('active');
    clearInterval(countdownIntervalId);
    countdownIntervalId = null;
    isCountingDown = false;
    capturePhoto();
  }, 1000);
}

function capturePhoto() {
  const config = MODEL_CONFIG[StudioState.model];
  if (photoTakenCount >= config.captures) return;

  const video = document.getElementById('video');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');

  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.filter = findPhotoFilter(currentFilter).css;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  ctx.filter = 'none';

  const dataUrl = canvas.toDataURL('image/jpeg');
  StudioState.photoData.push(dataUrl);
  StudioState.clipPromises.push(finishActiveClip());
  photoTakenCount++;

  updateLivePreviewWithNewPhoto(dataUrl);
  flashEffect();
  updateCameraCounter();

  if (photoTakenCount >= config.captures) {
    document.getElementById('btn-next-frame').disabled = false;
    ensureBundleVideoBuild();
  }
}

function flashEffect() {
  const flash = document.getElementById('flash-effect');
  flash.classList.add('active');
  setTimeout(() => flash.classList.remove('active'), 150);
}

function updateLivePreviewWithNewPhoto(dataUrl) {
  if (StudioState.model === 'left') {
    let filled = 0;
    for (let i = 0; i < StudioState.livePreviewSlots.length && filled < 2; i++) {
      if (!StudioState.livePreviewSlots[i]) {
        StudioState.livePreviewSlots[i] = dataUrl;
        filled++;
      }
    }
  } else {
    const idx = StudioState.livePreviewSlots.findIndex((slot) => !slot);
    if (idx !== -1) StudioState.livePreviewSlots[idx] = dataUrl;
  }
  renderLivePreview();
}

function retakeSlot(slotIndex) {
  const config = MODEL_CONFIG[StudioState.model];
  const photoToRemove = StudioState.livePreviewSlots[slotIndex];
  if (!photoToRemove) return;

  StudioState.livePreviewSlots[slotIndex] = null;
  if (StudioState.model === 'left') {
    StudioState.livePreviewSlots = StudioState.livePreviewSlots.map(
      (slot, i) => (i !== slotIndex && slot === photoToRemove ? null : slot),
    );
  }

  const idx = StudioState.photoData.indexOf(photoToRemove);
  if (idx > -1) {
    StudioState.photoData.splice(idx, 1);
    StudioState.clipPromises.splice(idx, 1);
  }
  photoTakenCount = StudioState.photoData.length;

  discardBundleVideo();
  if (photoTakenCount < config.captures) {
    document.getElementById('btn-next-frame').disabled = true;
  }
  updateCameraCounter();
  renderLivePreview();
}


const RESULT_WIDTH  = 600;
const RESULT_HEIGHT = 900;

function computeSlotRects(width, height) {
  const topOffset  = height * 0.07;
  const sideOffset = width * 0.03;
  const gridW      = width - sideOffset * 2;
  const gridH      = height * 0.68;
  const gapX       = gridW * 0.06;
  const gapY       = gridH * 0.035;
  const slotW      = (gridW - gapX) / 2;
  const slotH      = (gridH - gapY * 2) / 3;

  return Array.from({ length: MODEL_CONFIG.right.slots }, (_, i) => ({
    x: sideOffset + (i % 2) * (slotW + gapX),
    y: topOffset + Math.floor(i / 2) * (slotH + gapY),
    width: slotW,
    height: slotH,
  }));
}

async function drawResultSlots(ctx, slots, rects) {
  for (let i = 0; i < slots.length; i++) {
    const { x, y, width, height } = rects[i];
    ctx.save();
    roundedRectPath(ctx, x, y, width, height, 6);
    ctx.clip();
    if (slots[i]) {
      const img = await loadImage(slots[i]);
      drawImageCover(ctx, img, x, y, width, height);
    } else {
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(x, y, width, height);
    }
    ctx.restore();
  }
}

async function loadFrameImageOrNull() {
  try {
    return await loadImageStrict(StudioState.frame.image_url);
  } catch {
    console.warn('Gambar bingkai gagal dimuat.');
    return null;
  }
}

async function processResult() {
  const canvas = document.getElementById('result-canvas');
  const ctx = canvas.getContext('2d');
  const saveBtn = document.getElementById('btn-save');
  saveBtn.disabled = true;
  byId('btn-finish').disabled = true;
  applyResultRoleLayout();

  canvas.width = RESULT_WIDTH;
  canvas.height = RESULT_HEIGHT;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, RESULT_WIDTH, RESULT_HEIGHT);

  const slots = StudioState.model === 'left' ? duplicateForLeftModel(StudioState.photoData) : StudioState.photoData;
  const rects = computeSlotRects(RESULT_WIDTH, RESULT_HEIGHT);
  await drawResultSlots(ctx, slots, rects);

  const frameImage = await loadFrameImageOrNull();
  if (frameImage) ctx.drawImage(frameImage, 0, 0, RESULT_WIDTH, RESULT_HEIGHT);

  saveBtn.disabled = false;
  ensureBundleVideoBuild();
  setLiveToggleEnabled(Boolean(StudioState.replayData && hasPlayableClip(StudioState.replayData.layers)));
  autoPrintResultOnce();
}

// Admin: hasil langsung dicetak sesuai jumlah yang dibayar, hanya sekali per sesi.
// Tombol Print tetap ada kalau cetak otomatis gagal.
let hasAutoPrinted = false;

function autoPrintResultOnce() {
  if (!isAdminUser() || hasAutoPrinted) return;
  hasAutoPrinted = true;
  saveAndPrintResult();
}

// ---------- Video bundle ----------

function discardBundleVideo() {
  StudioState.bundleBuildId++;
  StudioState.bundleBlob = null;
  StudioState.bundlePromise = null;
  StudioState.bundleKey = null;
  stopReplayVideo();
  releaseReplayData();
  setLiveToggleEnabled(false);
}

async function collectSlotClips() {
  const clips = await Promise.all(StudioState.clipPromises);
  return StudioState.model === 'left' ? duplicateForLeftModel(clips) : clips;
}

async function buildSlotImages(slots) {
  return Promise.all(slots.map((slot) => (slot ? loadImage(slot) : null)));
}

function buildBundleKey() {
  const photoKeys = StudioState.photoData.map((photo) => `${photo.length}:${photo.slice(-24)}`);
  return `${StudioState.model}|${StudioState.frame?.id}|${photoKeys.join(',')}`;
}

// Video disusun di latar belakang begitu foto terakhir diambil, jadi sudah siap saat layar hasil dibuka.
function ensureBundleVideoBuild() {
  const key = buildBundleKey();
  if (StudioState.bundleKey === key && StudioState.bundlePromise) return;
  StudioState.bundleKey = key;
  startBundleVideoBuild();
  prepareLiveReplay();
}

function startBundleVideoBuild() {
  const buildId = ++StudioState.bundleBuildId;
  StudioState.bundleBlob = null;
  StudioState.bundlePromise = (async () => {
    const slots = StudioState.model === 'left' ? duplicateForLeftModel(StudioState.photoData) : StudioState.photoData;
    const rects = computeSlotRects(RESULT_WIDTH, RESULT_HEIGHT);
    const [clipBlobs, slotImages, frameImage] = await Promise.all([
      collectSlotClips(), buildSlotImages(slots), loadFrameImageOrNull(),
    ]);
    const videoBlob = await buildBundleVideo({
      clipBlobs, slotImages, rects, frameImage, width: RESULT_WIDTH, height: RESULT_HEIGHT,
    });
    if (buildId !== StudioState.bundleBuildId) return null;
    StudioState.bundleBlob = videoBlob;
    return videoBlob;
  })().catch((err) => {
    console.warn('Video bundle gagal dibuat:', err);
    return null;
  });
}

async function getBundleVideoBlob() {
  return StudioState.bundlePromise ? StudioState.bundlePromise : null;
}

function setupEmailForm() {
  byId('email-form').addEventListener('submit', (event) => {
    event.preventDefault();
    submitResultEmail();
  });
}

// Admin: Print + kirim email. Customer: Simpan ke perangkat saja (tanpa email, hemat kuota kirim).
function getSaveButtonLabel() {
  return isAdminUser() ? 'Print' : 'Simpan';
}

function applyResultRoleLayout() {
  byId('result-layout').classList.toggle('is-admin', isAdminUser());
  byId('btn-save').textContent = getSaveButtonLabel();
}

function showEmailSentModal(email) {
  byId('email-sent-address').textContent = email;
  byId('email-sent-modal').classList.add('open');
}

function setupEmailSentModal() {
  byId('btn-email-sent-ok').addEventListener('click', () => {
    byId('email-sent-modal').classList.remove('open');
  });
}

function clearEmailInput() {
  const emailInput = byId('email-input');
  if (emailInput) emailInput.value = '';
}

async function submitResultEmail() {
  const email = byId('email-input').value.trim();
  if (!isValidEmailAddress(email)) {
    showToast('Masukkan alamat email yang valid, contoh: example@gmail.com');
    return;
  }

  const sendButton = byId('btn-send-email');
  sendButton.disabled = true;
  sendButton.textContent = 'Mengirim...';
  try {
    const videoBlob = await getBundleVideoBlob();
    await sendResultByEmail(byId('result-canvas'), videoBlob, email);
    showEmailSentModal(email);
    clearEmailInput();
  } catch (err) {
    showToast(err.message || 'Gagal mengirim email.');
  } finally {
    sendButton.disabled = false;
    sendButton.textContent = 'Send';
  }
}

function setLiveToggleEnabled(isEnabled) {
  const liveButton = byId('btn-view-live');
  if (liveButton) liveButton.disabled = !isEnabled;
}

function markActiveResultView(isLive) {
  byId('btn-view-photo').classList.toggle('active', !isLive);
  byId('btn-view-live').classList.toggle('active', isLive);
}

function releaseReplayData() {
  StudioState.replayData?.release();
  StudioState.replayData = null;
}

// Menyiapkan klip untuk putar ulang langsung, jadi tombol putar ulang tidak perlu menunggu video bundle.
async function prepareLiveReplay() {
  const buildKey = StudioState.bundleKey;
  const slots = StudioState.model === 'left' ? duplicateForLeftModel(StudioState.photoData) : StudioState.photoData;
  const [clipBlobs, slotImages, frameImage] = await Promise.all([
    collectSlotClips(), buildSlotImages(slots), loadFrameImageOrNull(),
  ]);
  const { layers, release } = await loadReplayLayers(clipBlobs, slotImages);
  if (buildKey !== StudioState.bundleKey) {
    release();
    return;
  }
  releaseReplayData();
  const rects = computeSlotRects(RESULT_WIDTH, RESULT_HEIGHT);
  StudioState.replayData = { layers, rects, frameImage, release };
  const canReplay = hasPlayableClip(layers);
  setLiveToggleEnabled(canReplay);
}

function stopReplayVideo() {
  liveReplay?.stop();
  liveReplay = null;
  byId('result-video')?.classList.remove('playing');
  markActiveResultView(false);
}

function showResultPhoto() {
  stopReplayVideo();
}

// Live Foto: klip diputar berulang terus tanpa perlu diklik lagi.
function showResultLive() {
  const replayData = StudioState.replayData;
  if (!replayData) return;
  stopReplayVideo();
  const replayCanvas = byId('result-video');
  replayCanvas.classList.add('playing');
  markActiveResultView(true);
  liveReplay = startLiveReplay({
    canvas: replayCanvas,
    layers: replayData.layers,
    rects: replayData.rects,
    frameImage: replayData.frameImage,
    loop: true,
  });
}

function duplicateForLeftModel(photos) {
  const slots = [];
  photos.forEach((photo) => slots.push(photo, photo));
  return slots;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(Object.assign(new Image(), { width: 1, height: 1 }));
    img.src = src;
  });
}

function loadImageStrict(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; 
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Gagal memuat gambar: ${src}`));
    img.src = src;
  });
}

function drawImageCover(ctx, img, x, y, w, h) {
  if (!img?.width || !img?.height) return;
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx, sy, sw, sh;

  if (imgRatio > boxRatio) {
    sh = img.height;
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
    sy = 0;
  } else {
    sw = img.width;
    sh = img.width / boxRatio;
    sx = 0;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}


async function saveAndPrintResult() {
  const saveBtn = byId('btn-save');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Memproses...';

  try {
    const videoBlob = await getBundleVideoBlob();
    const isSaved = await saveAndSharePhoto(byId('result-canvas'), StudioState.frame.id, { videoBlob, filterName: currentFilter });
    if (isSaved) byId('btn-finish').disabled = false;
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = getSaveButtonLabel();
  }
}

function finishActiveClip() {
  const clipPromise = activeClip ? activeClip.stop() : Promise.resolve(null);
  activeClip = null;
  return clipPromise;
}

function cancelActiveCountdown() {
  finishActiveClip();
  clearInterval(countdownIntervalId);
  countdownIntervalId = null;
  isCountingDown = false;
  byId('countdown-overlay').classList.remove('active');
  byId('countdown-text').textContent = '';
}

function resetFrameSelection() {
  StudioState.model = null;
  StudioState.frame = null;
  activeThemeCategory = 'free';
  document.querySelectorAll('.frame-option').forEach((option) => option.classList.remove('selected'));
  byId('btn-next-frame-model').disabled = true;
  resetPrintCopies();
  resetPaymentOrder();
  hasAutoPrinted = false;
  dom.nextThemeButton.disabled = true;
  dom.themePreview.style.backgroundImage = '';
  dom.liveFrameOverlay.removeAttribute('src');
  dom.liveFrameOverlay.style.display = 'none';
}

// Kembalikan semua state studio ke kondisi awal (dipakai saat sesi berakhir).
function resetStudioState() {
  cancelActiveCountdown();
  resetFrameSelection();
  StudioState.photoData = [];
  StudioState.clipPromises = [];
  StudioState.livePreviewSlots = [];
  clearEmailInput();
  discardBundleVideo();
  photoTakenCount = 0;
  setFilter('normal');
}

function resetApp() {
  clearSessionTimer();
  resetPrintCopies();
  resetPaymentOrder();
  hasAutoPrinted = false;
  StudioState.photoData = [];
  StudioState.clipPromises = [];
  clearEmailInput();
  discardBundleVideo();
  photoTakenCount = 0;
  goToScreen('screen-welcome');
}

window.addEventListener('beforeunload', () => {
  clearSessionTimer();
  stopFilterPreview();
  cameraStream?.getTracks().forEach((track) => track.stop());
  welcomeStream?.getTracks().forEach((track) => track.stop());
});