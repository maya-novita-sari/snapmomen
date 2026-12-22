// Helper bersama untuk halaman Masuk dan Daftar.

function setupPasswordToggles() {
  document.querySelectorAll('.auth-eye').forEach((button) => {
    const input = document.getElementById(button.dataset.target);
    if (!input) return;
    button.addEventListener('click', () => togglePasswordVisibility(button, input));
  });
}

function togglePasswordVisibility(button, input) {
  const willShow = input.type === 'password';
  input.type = willShow ? 'text' : 'password';
  button.setAttribute('aria-pressed', String(willShow));
  button.setAttribute('aria-label', willShow ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
}

function showFormError(message) {
  document.getElementById('errText').textContent = message || '';
}

function setSubmitting(button, isSubmitting, idleLabel) {
  button.disabled = isSubmitting;
  button.textContent = isSubmitting ? 'Memproses...' : idleLabel;
}

function getSafeRedirectTarget(fallback) {
  const target = new URLSearchParams(location.search).get('redirect');
  const isLocalPage = target && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(target);
  return isLocalPage ? target : fallback;
}

setupPasswordToggles();
