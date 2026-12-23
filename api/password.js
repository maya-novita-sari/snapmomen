import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import { sql } from './_lib/db.js';
import { handlePreflight, sendOk, sendError } from './_lib/response.js';
import {
  hasRecentRequest, createResetToken, consumeResetToken, clearResetTokens, RESET_LIFETIME_MINUTES,
} from './_lib/reset-store.js';

const PASSWORD_MIN_LENGTH = 4;
const BCRYPT_ROUNDS = 10;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_FRONTEND_URL = 'https://snapmomen-frontend.vercel.app';
const GENERIC_FORGOT_MESSAGE = 'Jika email terdaftar, tautan untuk membuat kata sandi baru sudah dikirim.';

export default async function handler(req, res) {
  if (handlePreflight(req, res)) return;
  if (req.method !== 'POST') return sendError(res, 405, 'Method tidak diizinkan.');

  const action = req.query.action;
  if (action === 'forgot') return handleForgot(req, res);
  if (action === 'reset') return handleReset(req, res);
  return sendError(res, 404, 'Endpoint tidak ditemukan.');
}

async function handleForgot(req, res) {
  const email = String(req.body?.email || '').trim();
  if (!EMAIL_PATTERN.test(email) || email.length > MAX_EMAIL_LENGTH) {
    return sendError(res, 400, 'Alamat email tidak valid.');
  }

  const credentials = readMailCredentials();
  if (!credentials) return sendError(res, 500, 'Layanan email belum dikonfigurasi di server.');

  try {
    const user = await findUserByEmail(email);
    if (user && !(await hasRecentRequest(user.id))) {
      await sendResetEmail(credentials, user);
    }
  } catch (err) {
    // Jawaban tetap sama supaya orang luar tidak bisa menebak email mana yang terdaftar.
    console.error('forgot password error:', err);
  }
  return sendOk(res, { message: GENERIC_FORGOT_MESSAGE });
}

async function handleReset(req, res) {
  const { token, password } = req.body || {};
  if (!TOKEN_PATTERN.test(String(token || ''))) return sendError(res, 400, 'Tautan tidak valid atau sudah kedaluwarsa.');
  if (!password || password.length < PASSWORD_MIN_LENGTH) {
    return sendError(res, 400, `Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter.`);
  }

  try {
    const userId = await consumeResetToken(token);
    if (!userId) return sendError(res, 400, 'Tautan tidak valid atau sudah kedaluwarsa.');

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await sql`UPDATE users SET password = ${passwordHash} WHERE id = ${userId}`;
    await clearResetTokens(userId);
    return sendOk(res);
  } catch (err) {
    console.error('reset password error:', err);
    return sendError(res, 500, 'Gagal mengganti kata sandi.');
  }
}

async function findUserByEmail(email) {
  const rows = await sql`SELECT id, username, email FROM users WHERE LOWER(email) = LOWER(${email})`;
  return rows[0] || null;
}

function readMailCredentials() {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  return user && pass ? { user, pass } : null;
}

function buildResetLink(rawToken) {
  const base = (process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL).replace(/\/+$/, '');
  return `${base}/reset.html?token=${rawToken}`;
}

async function sendResetEmail(credentials, user) {
  const rawToken = await createResetToken(user.id);
  const link = buildResetLink(rawToken);
  const transporter = nodemailer.createTransport({ service: 'gmail', auth: credentials });
  await transporter.sendMail(buildResetMessage(credentials.user, user, link));
}

export function buildResetMessage(senderAddress, user, link) {
  const minutes = RESET_LIFETIME_MINUTES;
  return {
    from: `Snapmomen <${senderAddress}>`,
    to: user.email,
    subject: 'Atur ulang kata sandi Snapmomen',
    text: `Halo ${user.username},\n\nBuka tautan ini untuk membuat kata sandi baru (berlaku ${minutes} menit):\n${link}\n\nJika kamu tidak merasa memintanya, abaikan saja email ini.`,
    html: `<p>Halo ${escapeHtml(user.username)},</p><p>Klik tombol di bawah untuk membuat kata sandi baru. Tautan berlaku ${minutes} menit.</p><p><a href="${link}" style="display:inline-block;padding:12px 24px;background:#FF7B7B;color:#3B2A27;font-weight:bold;text-decoration:none;border-radius:999px">Buat kata sandi baru</a></p><p>Jika kamu tidak merasa memintanya, abaikan saja email ini.</p>`,
  };
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
