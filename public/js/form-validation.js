/* Shared form validation for the sign-in, register and workspace auth forms.
   Provides inline field errors, a focusable error summary and ARIA wiring.
   Loaded as a plain script so every page can use window.FormValidation. */
(function (global) {
  'use strict';

  var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function clearErrors(form, summary) {
    if (!form) return;
    Array.prototype.forEach.call(form.querySelectorAll('.field-error'), function (el) { el.remove(); });
    Array.prototype.forEach.call(form.querySelectorAll('[aria-invalid]'), function (el) { el.removeAttribute('aria-invalid'); });
    Array.prototype.forEach.call(form.querySelectorAll('[data-error-describedby]'), function (el) {
      el.removeAttribute('aria-describedby');
      el.removeAttribute('data-error-describedby');
    });
    if (summary) {
      summary.hidden = true;
      summary.innerHTML = '';
      summary.removeAttribute('tabindex');
    }
  }

  function showFieldError(input, message) {
    if (!input) return;
    var wrap = input.closest('.input-wrap') || input.closest('.form-group') || input.parentElement;
    var err = document.createElement('p');
    err.className = 'field-error';
    err.id = (input.id || 'field') + '-error';
    err.setAttribute('role', 'alert');
    err.textContent = message;
    wrap.insertAdjacentElement('afterend', err);
    input.setAttribute('aria-invalid', 'true');
    var prev = input.getAttribute('aria-describedby') || '';
    input.setAttribute('data-error-describedby', '1');
    input.setAttribute('aria-describedby', (prev ? prev + ' ' : '') + err.id);
    input.addEventListener('input', clearOne, { once: true });
    input.addEventListener('blur', clearOne, { once: true });
    function clearOne() {
      if (err.parentNode) err.remove();
      input.removeAttribute('aria-invalid');
      input.removeAttribute('data-error-describedby');
      input.setAttribute('aria-describedby', prev);
    }
  }

  function showErrors(form, errors, summary) {
    if (!form || !errors || !errors.length) return;
    errors.forEach(function (e) { showFieldError(e.input, e.message); });
    if (!summary) return;
    summary.hidden = false;
    summary.setAttribute('role', 'alert');
    summary.setAttribute('tabindex', '-1');
    var title = document.createElement('strong');
    title.textContent = 'There is a problem';
    var ul = document.createElement('ul');
    errors.forEach(function (e) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = '#' + e.input.id;
      a.textContent = e.message;
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        e.input.focus();
      });
      li.appendChild(a);
      ul.appendChild(li);
    });
    summary.innerHTML = '';
    summary.appendChild(title);
    summary.appendChild(ul);
    summary.focus();
  }

  global.FormValidation = {
    EMAIL_RE: EMAIL_RE,
    clearErrors: clearErrors,
    showFieldError: showFieldError,
    showErrors: showErrors
  };
})(window);
