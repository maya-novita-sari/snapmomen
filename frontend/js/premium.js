const ADMIN_WHATSAPP_NUMBER = '6285830116178';
const ADMIN_WHATSAPP_MESSAGE = 'Halo admin Snapmomen, saya mau upgrade ke premium.';
const REDEEM_LABEL = 'Redeem';

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireLoggedIn('premium.html');
  if (!user) return;
  if (user.role === 'admin') {
    location.replace('dashboard-admin.html');
    return;
  }

  setupWhatsAppLink();
  document.getElementById('redeemForm').addEventListener('submit', handleRedeem);
  await refreshPremiumView();
});

function setupWhatsAppLink() {
  document.getElementById('waBtn').href =
    `https://wa.me/${ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(ADMIN_WHATSAPP_MESSAGE)}`;
}

async function refreshPremiumView() {
  try {
    const data = await apiRequest('/premium?action=status');
    renderPremiumStatus(data);
  } catch (err) {
    renderPremiumStatus({ premium: false });
    showFormError(err.message || 'Gagal memuat status premium.');
  }
}

function renderPremiumStatus(data) {
  document.getElementById('notPremiumBox').hidden = Boolean(data.premium);
  document.getElementById('premiumBox').hidden = !data.premium;
  if (!data.premium) return;

  const { days, hours } = getRemainingDaysHours(data.premium_until);
  document.getElementById('premiumCountdown').textContent = `${days} hari ${hours} jam lagi`;
  document.getElementById('premiumExpiry').textContent = formatIndonesianDate(data.premium_until);
}

async function handleRedeem(event) {
  event.preventDefault();
  const codeInput = document.getElementById('codeInput');
  const button = document.getElementById('redeemBtn');
  const code = codeInput.value.trim();
  showFormError('');

  if (!code) { showFormError('Masukkan kode premium terlebih dahulu.'); return; }

  setSubmitting(button, true, REDEEM_LABEL);
  try {
    await apiRequest('/premium?action=redeem', { method: 'POST', body: { code } });
    codeInput.value = '';
    await refreshPremiumView();
  } catch (err) {
    showFormError(err.message || 'Gagal redeem kode.');
  }
  setSubmitting(button, false, REDEEM_LABEL);
}
