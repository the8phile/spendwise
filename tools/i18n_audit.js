/* Paste into the browser console with the app open (signed in, some data present).
 * Visits every page in English and in French and lists visible text that did not change.
 * Ignore your own expense names/notes in the output; everything else needs a t() or a dictionary entry. */
(function i18nAudit() {
  var pages = ['dashboard', 'expenses', 'add', 'categories', 'budgets', 'insights', 'detector', 'planner', 'story',
               'profile', 'edit-profile', 'notifications', 'security', 'language'];
  var allow = /^(SpendWise|MTN MoMo|Orange Money|Mobile Money|English|Français|FCFA|XAF|USD|EUR|GBP|NGN|GHS|KES|[^A-Za-z]*|.*\d.*)$/;
  function texts() {
    var out = [], w = document.createTreeWalker(document.querySelector('.page.active'), NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) {
      var s = n.nodeValue.trim();
      if (s && n.parentElement && n.parentElement.offsetParent !== null) out.push(s);
    }
    return out;
  }
  var report = {};
  pages.forEach(function (p) {
    applyLanguage('en'); nav(p, null); var en = texts();
    applyLanguage('fr'); nav(p, null); var fr = new Set(texts());
    var same = en.filter(function (s) { return fr.has(s) && !allow.test(s); });
    if (same.length) report[p] = Array.from(new Set(same));
  });
  console.log(JSON.stringify(report, null, 1));
  return report;
})();
