async function requestPasswordReset(email) {
  return apiRequest('/password?action=forgot', {
    method: 'POST',
    auth: false,
    body: { email },
  });
}

async function resetPassword(token, password) {
  return apiRequest('/password?action=reset', {
    method: 'POST',
    auth: false,
    body: { token, password },
  });
}
