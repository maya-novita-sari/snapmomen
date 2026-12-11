// Protokol PTP lewat WebUSB untuk kamera Canon EOS (live view). Dipakai oleh dslr-camera.js.
// Alur: OpenSession, mode remote, nyalakan live view ke PC, lalu ambil frame JPEG berulang.

const CANON_USB_VENDOR_ID = 0x04a9;
const PTP_INTERFACE_CLASS = 6;
const PTP_BULK_CHUNK_BYTES = 16384;
const PTP_HEADER_BYTES = 12;
const PTP_TIMEOUT_MS = 6000;

const PTP_CONTAINER = { command: 1, data: 2, response: 3 };
const PTP_OP = {
  openSession: 0x1002,
  closeSession: 0x1003,
  eosSetRemoteMode: 0x9114,
  eosSetEventMode: 0x9115,
  eosSetDeviceProp: 0x9110,
  eosGetEvent: 0x9116,
  eosGetViewFinderData: 0x9153,
};
const PTP_RESPONSE = { ok: 0x2001, sessionOpen: 0x201e, busy: 0x2019, canonNotReady: 0xa102 };
const EOS_PROP = { evfOutputDevice: 0xd1b0, evfMode: 0xd1b3 };
const EVF_OUTPUT_PC = 2;
const EVF_OUTPUT_OFF = 0;
const VIEWFINDER_BUFFER_BYTES = 0x00100000;
const JPEG_START = [0xff, 0xd8];
const JPEG_END = [0xff, 0xd9];

function withTimeout(promise, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Kamera tidak merespons (${label}).`)), PTP_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function buildCommandContainer(code, transactionId, params) {
  const buffer = new ArrayBuffer(PTP_HEADER_BYTES + params.length * 4);
  const view = new DataView(buffer);
  view.setUint32(0, buffer.byteLength, true);
  view.setUint16(4, PTP_CONTAINER.command, true);
  view.setUint16(6, code, true);
  view.setUint32(8, transactionId, true);
  params.forEach((param, index) => view.setUint32(PTP_HEADER_BYTES + index * 4, param, true));
  return buffer;
}

function buildDataContainer(code, transactionId, payload) {
  const buffer = new ArrayBuffer(PTP_HEADER_BYTES + payload.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, buffer.byteLength, true);
  view.setUint16(4, PTP_CONTAINER.data, true);
  view.setUint16(6, code, true);
  view.setUint32(8, transactionId, true);
  new Uint8Array(buffer, PTP_HEADER_BYTES).set(new Uint8Array(payload));
  return buffer;
}

// Data untuk EOS SetDevicePropValueEx: [ukuran total, kode properti, nilai], semua uint32.
function buildEosPropPayload(propCode, value) {
  const buffer = new ArrayBuffer(12);
  const view = new DataView(buffer);
  view.setUint32(0, 12, true);
  view.setUint32(4, propCode, true);
  view.setUint32(8, value, true);
  return buffer;
}

function findSequence(bytes, sequence, fromIndex) {
  for (let index = fromIndex; index <= bytes.length - sequence.length; index += 1) {
    if (sequence.every((value, offset) => bytes[index + offset] === value)) return index;
  }
  return -1;
}

function findLastSequence(bytes, sequence) {
  for (let index = bytes.length - sequence.length; index >= 0; index -= 1) {
    if (sequence.every((value, offset) => bytes[index + offset] === value)) return index;
  }
  return -1;
}

// Respon live view Canon berisi header lalu gambar JPEG. JPEG dicari lewat penanda awal dan akhir.
function extractJpeg(bytes) {
  const start = findSequence(bytes, JPEG_START, 0);
  const end = findLastSequence(bytes, JPEG_END);
  if (start < 0 || end <= start) return null;
  return bytes.slice(start, end + 2);
}

function pickPtpInterface(device) {
  const config = device.configuration || device.configurations[0];
  for (const usbInterface of config.interfaces) {
    const alt = usbInterface.alternates.find((item) => item.interfaceClass === PTP_INTERFACE_CLASS);
    if (alt) return { number: usbInterface.interfaceNumber, alt };
  }
  return null;
}

function pickBulkEndpoint(alt, direction) {
  return alt.endpoints.find((endpoint) => endpoint.type === 'bulk' && endpoint.direction === direction);
}

class CanonPtpSession {
  constructor(device) {
    this.device = device;
    this.transactionId = 0;
    this.pending = new Uint8Array(0);
    this.interfaceNumber = null;
    this.endpointIn = null;
    this.endpointOut = null;
  }

  async openUsb() {
    await this.device.open();
    if (this.device.configuration === null) await this.device.selectConfiguration(1);
    const ptp = pickPtpInterface(this.device);
    if (!ptp) throw new Error('Kamera tidak punya interface PTP. Nyalakan kamera dan cek kabel data.');
    await this.device.claimInterface(ptp.number);
    this.interfaceNumber = ptp.number;
    this.endpointIn = pickBulkEndpoint(ptp.alt, 'in');
    this.endpointOut = pickBulkEndpoint(ptp.alt, 'out');
    if (!this.endpointIn || !this.endpointOut) throw new Error('Endpoint USB kamera tidak lengkap.');
  }

  async readMore() {
    const result = await withTimeout(this.device.transferIn(this.endpointIn.endpointNumber, PTP_BULK_CHUNK_BYTES), 'baca');
    const chunk = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
    const merged = new Uint8Array(this.pending.length + chunk.length);
    merged.set(this.pending);
    merged.set(chunk, this.pending.length);
    this.pending = merged;
  }

  async readContainer() {
    while (this.pending.length < PTP_HEADER_BYTES) await this.readMore();
    const header = new DataView(this.pending.buffer, this.pending.byteOffset, PTP_HEADER_BYTES);
    const totalLength = header.getUint32(0, true);
    while (this.pending.length < totalLength) await this.readMore();
    const raw = this.pending.slice(0, totalLength);
    this.pending = this.pending.slice(totalLength);
    const view = new DataView(raw.buffer);
    return { type: view.getUint16(4, true), code: view.getUint16(6, true), payload: raw.slice(PTP_HEADER_BYTES) };
  }

  async send(buffer) {
    await withTimeout(this.device.transferOut(this.endpointOut.endpointNumber, buffer), 'kirim');
  }

  // Menjalankan satu perintah PTP. Mengembalikan { responseCode, data } dengan data berupa Uint8Array atau null.
  async run(code, params = [], dataPayload = null) {
    this.transactionId += 1;
    await this.send(buildCommandContainer(code, this.transactionId, params));
    if (dataPayload) await this.send(buildDataContainer(code, this.transactionId, dataPayload));
    let data = null;
    for (;;) {
      const container = await this.readContainer();
      if (container.type === PTP_CONTAINER.data) data = container.payload;
      if (container.type === PTP_CONTAINER.response) return { responseCode: container.code, data };
    }
  }

  async expectOk(code, params, dataPayload) {
    const result = await this.run(code, params, dataPayload);
    if (result.responseCode !== PTP_RESPONSE.ok) {
      throw new Error(`Kamera menolak perintah 0x${code.toString(16)} (respon 0x${result.responseCode.toString(16)}).`);
    }
    return result;
  }

  async startLiveView() {
    const opened = await this.run(PTP_OP.openSession, [1]);
    if (opened.responseCode !== PTP_RESPONSE.ok && opened.responseCode !== PTP_RESPONSE.sessionOpen) {
      throw new Error(`Gagal membuka sesi kamera (respon 0x${opened.responseCode.toString(16)}).`);
    }
    await this.expectOk(PTP_OP.eosSetRemoteMode, [1]);
    await this.expectOk(PTP_OP.eosSetEventMode, [1]);
    await this.expectOk(PTP_OP.eosSetDeviceProp, [], buildEosPropPayload(EOS_PROP.evfMode, 1));
    await this.expectOk(PTP_OP.eosSetDeviceProp, [], buildEosPropPayload(EOS_PROP.evfOutputDevice, EVF_OUTPUT_PC));
  }

  // Satu frame live view sebagai Uint8Array JPEG, atau null kalau kamera belum siap.
  async readLiveViewFrame() {
    const result = await this.run(PTP_OP.eosGetViewFinderData, [VIEWFINDER_BUFFER_BYTES]);
    if (result.responseCode === PTP_RESPONSE.busy || result.responseCode === PTP_RESPONSE.canonNotReady) return null;
    if (result.responseCode !== PTP_RESPONSE.ok || !result.data) return null;
    return extractJpeg(result.data);
  }

  // Kamera Canon menumpuk event kalau tidak dibaca, jadi dibuang secara berkala.
  async drainEvents() {
    await this.run(PTP_OP.eosGetEvent);
  }

  async stopLiveView() {
    try {
      await this.run(PTP_OP.eosSetDeviceProp, [], buildEosPropPayload(EOS_PROP.evfOutputDevice, EVF_OUTPUT_OFF));
      await this.run(PTP_OP.eosSetRemoteMode, [0]);
      await this.run(PTP_OP.closeSession);
    } catch {
      // Kamera mungkin sudah dicabut, abaikan.
    }
  }

  async closeUsb() {
    try {
      if (this.interfaceNumber !== null) await this.device.releaseInterface(this.interfaceNumber);
      await this.device.close();
    } catch {
      // Perangkat sudah terputus.
    }
  }
}
