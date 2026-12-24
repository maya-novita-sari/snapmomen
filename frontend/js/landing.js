const GALLERY_PAGE_SIZE = 12;
const EMPTY_GALLERY_HTML = '<p style="opacity:.6">Belum ada foto di galeri.</p>';
const EMPTY_SHOWCASE_HTML = '<p style="opacity:.6">Belum ada bingkai.</p>';

let galleryOffset = 0;

function goToStudio() {
  if (getStoredUser()) location.href = 'studio.html';
  else location.href = 'login.html?redirect=studio.html';
}

// Lingkaran di kiri atas jadi avatar akun: huruf awal di dalam lingkaran, nama akun di sampingnya.
function renderProfile() {
  const user = getStoredUser();
  if (!user || !user.username) return;
  document.getElementById('profileAvatar').textContent = user.username.charAt(0).toUpperCase();
  document.getElementById('profileName').textContent = user.username;
}

function setupStartButtons() {
  document.querySelectorAll('.js-start').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      goToStudio();
    });
  });
}

// Isi link sosial media, WhatsApp dan lokasi di sini. Tombol dengan link kosong otomatis disembunyikan.
const LANDING_LINKS = {
  instagram: '',
  tiktok: '',
  whatsapp: '',
  location: '',
};

// Link kosong tidak membuka halaman apa pun. Tombol layanan memberi tahu bahwa linknya belum tersedia.
function setupExternalLinks() {
  document.querySelectorAll('[data-link]').forEach((element) => {
    const url = LANDING_LINKS[element.dataset.link];
    element.hidden = false;
    if (url) {
      element.href = url;
      return;
    }
    element.addEventListener('click', (event) => handleMissingLink(event, element));
  });
}

function handleMissingLink(event, element) {
  event.preventDefault();
  if (!element.classList.contains('lp-pill')) showToast('Segera hadir.');
}

// ---------- Header menu: tetap tampil saat scroll ----------

const HEADER_SCROLLED_AFTER_PX = 40;
const ACTIVE_SECTION_MARGIN = '-45% 0px -50% 0px';

function setupStickyHeader() {
  const header = document.querySelector('.lp-header');
  let queued = false;
  const update = () => {
    queued = false;
    header.classList.toggle('is-scrolled', window.scrollY > HEADER_SCROLLED_AFTER_PX);
  };
  window.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  }, { passive: true });
  update();
}

// Menu yang sesuai dengan bagian yang sedang dilihat diberi garis bawah.
function highlightActiveNavLink() {
  if (!('IntersectionObserver' in window)) return;
  const links = new Map([...document.querySelectorAll('.lp-nav a')].map((link) => [link.getAttribute('href').slice(1), link]));
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      links.forEach((link) => link.classList.remove('is-active'));
      links.get(entry.target.id)?.classList.add('is-active');
    });
  }, { rootMargin: ACTIVE_SECTION_MARGIN });
  links.forEach((_, id) => {
    const section = document.getElementById(id);
    if (section) observer.observe(section);
  });
}

// ---------- Animasi scroll ----------

const REVEAL_ROOT_MARGIN = '0px 0px -12% 0px';

function revealOnScroll() {
  const targets = document.querySelectorAll('[data-reveal]');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion || !('IntersectionObserver' in window)) return;

  document.documentElement.classList.add('lp-js');
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    });
  }, { rootMargin: REVEAL_ROOT_MARGIN, threshold: 0.08 });
  targets.forEach((target) => observer.observe(target));
}

// Carousel frame bisa digeser dengan mouse (drag) selain scroll biasa dan sentuhan.
const DRAG_MIN_DISTANCE_PX = 4;

function enableDragScroll(element) {
  let startX = 0;
  let startScroll = 0;
  let dragging = false;

  element.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse') return;
    dragging = true;
    startX = event.clientX;
    startScroll = element.scrollLeft;
  });
  window.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const distance = event.clientX - startX;
    if (Math.abs(distance) > DRAG_MIN_DISTANCE_PX) element.classList.add('is-dragging');
    element.scrollLeft = startScroll - distance;
  });
  window.addEventListener('pointerup', () => {
    dragging = false;
    element.classList.remove('is-dragging');
  });
}

// ---------- Gallery ----------

function buildGalleryItemHtml(photo) {
  const caption = escapeHtml(photo.caption || 'Hasil foto Snapmomen');
  return `<img src="${photo.thumb_data}" alt="${caption}" loading="lazy" decoding="async">`;
}

async function loadGalleryPage() {
  const grid = document.getElementById('galleryGrid');
  const moreButton = document.getElementById('galleryMoreBtn');
  moreButton.disabled = true;

  try {
    const { photos, has_more: hasMore } = await apiRequest(
      `/photos?type=galeri&limit=${GALLERY_PAGE_SIZE}&offset=${galleryOffset}`,
      { auth: false },
    );
    if (galleryOffset === 0) grid.innerHTML = '';
    grid.insertAdjacentHTML('beforeend', photos.map(buildGalleryItemHtml).join(''));
    galleryOffset += photos.length;
    if (!grid.children.length) grid.innerHTML = EMPTY_GALLERY_HTML;
    moreButton.style.display = hasMore ? 'inline-flex' : 'none';
  } catch {
    if (galleryOffset === 0) grid.innerHTML = EMPTY_GALLERY_HTML;
    moreButton.style.display = 'none';
  } finally {
    moreButton.disabled = false;
  }
}

// ---------- Frame showcase ----------

function buildFrameCardHtml(frame) {
  const isFree = frame.category === 'free';
  const badgeClass = isFree ? 'badge-free' : 'badge-premium';
  return `
    <div class="frame-card">
      <img class="swatch" src="${frame.image_url}" alt="${escapeHtml(frame.name)}" loading="lazy" decoding="async">
      <div style="font-weight:700">${escapeHtml(frame.name)}</div>
      <span class="badge ${badgeClass}">${isFree ? 'GRATIS' : 'PREMIUM'}</span>
    </div>`;
}

async function renderFrameShowcase() {
  const showcase = document.getElementById('frameShowcase');
  try {
    const frames = await loadFrames();
    showcase.innerHTML = frames.map(buildFrameCardHtml).join('') || EMPTY_SHOWCASE_HTML;
  } catch (err) {
    showcase.innerHTML = EMPTY_SHOWCASE_HTML;
    showToast(err.message || 'Gagal memuat data.');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  renderNavActions('#navActions');
  renderProfile();
  setupStartButtons();
  setupExternalLinks();
  revealOnScroll();
  setupStickyHeader();
  highlightActiveNavLink();
  // TODO: galeri hasil foto dikosongkan dulu. Aktifkan lagi dengan memanggil loadGalleryPage().
  renderFrameShowcase();
  enableDragScroll(document.getElementById('frameShowcase'));
});