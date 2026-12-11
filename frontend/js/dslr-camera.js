// Kamera DSLR Canon lewat kabel USB (WebUSB), dipakai sebagai sumber gambar studio.
// Live view digambar ke canvas lalu dijadikan MediaStream, jadi kode studio yang memakai
// <video> dan getUserMedia tidak perlu tahu bedanya.

const DSLR_USB_DEVICE_ID = 'dslr-usb';
const DSLR_USB_LABEL = 'Canon DSLR (USB)';
const DSLR_TARGET_FPS = 24;
const DSLR_MAX_NOT_READY_FRAMES = 80;
const DSLR_NOT_READY_DELAY_MS = 150;
const DSLR_EVENT_DRAIN_EVERY_FRAMES = 30;

// Penutupan kamera sebelumnya harus selesai dulu sebelum USB dibuka lagi.
let dslrShutdownPromise = Promise.resolve();

function isDslrSupported() {
  return Boolean(navigator.usb);
}

async function listPairedCanonDevices() {
  if (!isDslrSupported()) return [];
  const devices = await navigator.usb.getDevices();
  return devices.filter((device) => device.vendorId === CANON_USB_VENDOR_ID);
}

// requestDevice butuh sentuhan pengguna, jadi hanya dipanggil kalau allowPrompt true dan belum ada kamera terpasang.
async function findCanonDevice(allowPrompt) {
  const paired = await listPairedCanonDevices();
  if (paired.length) return paired[0];
  if (!allowPrompt) throw new Error('Kamera DSLR belum dihubungkan. Hubungkan dari dashboard admin.');
  return navigator.usb.requestDevice({ filters: [{ vendorId: CANON_USB_VENDOR_ID }] });
}

function waitMs(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function describeDslrError(err) {
  if (err && err.name === 'NotFoundError') return 'Kamera DSLR tidak dipilih atau tidak terdeteksi. Cek kabel OTG dan nyalakan kamera.';
  if (err && err.name === 'NetworkError') return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi kamera lain lalu coba lagi.';
  if (err && err.name === 'SecurityError') return 'Akses USB diblokir. Pakai HTTPS.';
  return (err && err.message) || 'Gagal membuka kamera DSLR.';
}

function createFrameCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 640;
  canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

async function drawJpegOnCanvas(canvas, jpegBytes) {
  const bitmap = await createImageBitmap(new Blob([jpegBytes], { type: 'image/jpeg' }));
  if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
  }
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
}

// Menjalankan loop live view sampai state.stopped true. Mengembalikan promise yang selesai saat loop berhenti.
async function runLiveViewLoop(session, canvas, state) {
  const frameDelayMs = 1000 / DSLR_TARGET_FPS;
  let framesSinceDrain = 0;
  let notReadyCount = 0;
  while (!state.stopped) {
    const startedAt = performance.now();
    const jpeg = await session.readLiveViewFrame();
    if (jpeg) {
      notReadyCount = 0;
      await drawJpegOnCanvas(canvas, jpeg);
    } else {
      notReadyCount += 1;
      if (notReadyCount > DSLR_MAX_NOT_READY_FRAMES) throw new Error('Live view kamera tidak mau mulai. Matikan lalu nyalakan kamera.');
      await waitMs(DSLR_NOT_READY_DELAY_MS);
    }
    framesSinceDrain += 1;
    if (framesSinceDrain >= DSLR_EVENT_DRAIN_EVERY_FRAMES) {
      framesSinceDrain = 0;
      await session.drainEvents();
    }
    await waitMs(Math.max(0, frameDelayMs - (performance.now() - startedAt)));
  }
}

async function shutdownDslr(session, state) {
  state.stopped = true;
  await state.loopDone;
  await session.stopLiveView();
  await session.closeUsb();
}

// Menyambungkan track.stop() ke penutupan kamera, supaya kode studio yang memanggil track.stop() ikut melepas USB.
function bindStopToTracks(stream, shutdown) {
  stream.getTracks().forEach((track) => {
    const originalStop = track.stop.bind(track);
    track.stop = () => {
      originalStop();
      shutdown();
    };
  });
}

function reportDslrFailure(err) {
  console.warn('Live view DSLR berhenti:', err);
  if (typeof showToast === 'function') showToast(describeDslrError(err));
}

// Membuka live view DSLR sebagai MediaStream. allowPrompt true hanya dari klik pengguna.
async function openDslrStream({ allowPrompt = false } = {}) {
  await dslrShutdownPromise;
  const device = await findCanonDevice(allowPrompt);
  const session = new CanonPtpSession(device);
  await session.openUsb();
  try {
    await session.startLiveView();
  } catch (err) {
    await session.closeUsb();
    throw err;
  }
  const canvas = createFrameCanvas();
  const state = { stopped: false, loopDone: null };
  state.loopDone = runLiveViewLoop(session, canvas, state).catch((err) => {
    if (!state.stopped) reportDslrFailure(err);
  });
  const stream = canvas.captureStream(DSLR_TARGET_FPS);
  let shutdownStarted = false;
  bindStopToTracks(stream, () => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    dslrShutdownPromise = shutdownDslr(session, state);
  });
  return stream;
}
