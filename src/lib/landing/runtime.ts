/**
 * Tiny vanilla runtime injected into a published landing page. Binds every
 * `form[data-roveki-lead-form]`, gathers the fixed fields, includes the honeypot
 * + Turnstile token, POSTs to the public submit endpoint, then swaps in the
 * success message (or redirects). No framework, no external deps — it runs on
 * the raw published HTML. `window.__rovekiLanding = { pageId, submitUrl }` is set
 * by the page before this loads.
 */
export const LANDING_RUNTIME = `(function(){
  const cfg = window.__rovekiLanding || {};
  const forms = document.querySelectorAll('form[data-roveki-lead-form]');
  Array.prototype.forEach.call(forms, function(form){
    form.addEventListener('submit', function(e){
      e.preventDefault();
      const btn = form.querySelector('[type=submit],button');
      if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Sending…'; }
      const fd = new FormData(form);
      const ts = form.querySelector('[name="cf-turnstile-response"]');
      const payload = {
        pageId: cfg.pageId,
        name: fd.get('name') || '',
        email: fd.get('email') || '',
        phone: fd.get('phone') || '',
        company: fd.get('company') || '',
        message: fd.get('message') || '',
        consent: form.querySelector('[name="consent"]') ? !!form.querySelector('[name="consent"]').checked : false,
        website: fd.get('website') || '',
        turnstileToken: ts ? ts.value : '',
        sourceUrl: location.href,
        utm: utm()
      };
      fetch(cfg.submitUrl || '/api/public/landing/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function(r){ return r.json().then(function(d){ return { ok: r.ok, d: d }; }); })
        .then(function(res){
          if (res.ok && res.d && res.d.ok) {
            if (res.d.redirectUrl) { location.href = res.d.redirectUrl; return; }
            done(form, res.d.message || 'Thanks — we\\'ll be in touch shortly.');
          } else { fail(btn, (res.d && res.d.error) || 'Something went wrong. Please try again.'); }
        })
        .catch(function(){ fail(btn, 'Network error. Please try again.'); });
    });
  });
  function done(form, msg){
    const box = document.createElement('div');
    box.setAttribute('data-roveki-lead-success','');
    box.style.cssText = 'padding:16px;border-radius:8px;background:#ecfdf5;color:#065f46;font-size:15px;text-align:center';
    box.textContent = msg;
    form.parentNode.replaceChild(box, form);
  }
  function fail(btn, msg){
    if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Submit'; }
    alert(msg);
  }
  function utm(){
    const o = {}, q = new URLSearchParams(location.search);
    ['utm_source','utm_medium','utm_campaign','utm_term','utm_content'].forEach(function(k){ if (q.get(k)) o[k] = q.get(k); });
    return o;
  }
})();`;
