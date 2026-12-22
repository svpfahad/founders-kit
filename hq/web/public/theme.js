/* Sets the look before the first paint, from the choice saved in Health. No choice: follow the Mac. */
(function () {
  try {
    var v = window.localStorage.getItem('hq-appearance');
    if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme', v);
  } catch (e) {
    /* storage can be off; the Mac's own setting applies */
  }
})();
