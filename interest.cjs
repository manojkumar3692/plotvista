// The published URL identifies the project. A display number can be provisional.
function prepareInterest(plotUid, name, phone) {
  const errors = {};
  const cleanName = name.trim();
  const cleanPhone = phone.trim().replace(/[\s().-]/g, '');
  if (!/\p{L}/u.test(cleanName)) errors.name = 'Enter your name.';
  if (!/^\+?[0-9]{7,15}$/.test(cleanPhone))
    errors.phone = 'Enter a phone number with 7 to 15 digits.';
  if (Object.keys(errors).length) return { errors };
  return { payload: { plotUid, name: cleanName, phone: cleanPhone } };
}

// Opt in only when the published viewer has a working same-origin endpoint.
async function sendInterest(payload, live) {
  if (live?.interestEnabled !== true) return 'preview';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(location.pathname + '/interests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok || (await response.json()).received !== true) {
      throw Error('Request not confirmed');
    }
    return 'sent';
  } finally {
    clearTimeout(timer);
  }
}
module.exports = { prepareInterest, sendInterest };
