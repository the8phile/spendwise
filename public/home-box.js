// SpendWise box for the free Scriptable app on iPhone.
// This script holds a private key: do not share it. A new script made in SpendWise stops this one.
const ADDRESS = '__URL__';
const KEY = '__KEY__';
const L = __LABELS__;
const STORE = 'spendwise-box-' + KEY.slice(0, 8);
const TODAY = new Date(Date.now() + 3600000).toISOString().slice(0, 10);   // Cameroon, UTC+1

function amount(n, exact) {
  const places = exact && !Number.isInteger(n) ? 2 : 0;
  return (n < 0 ? '−' : '') + 'FCFA ' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });
}

async function load() {
  const request = new Request(ADDRESS + '/api/box/view');
  request.headers = { Authorization: 'Bearer ' + KEY };
  request.timeoutInterval = 15;
  try {
    const data = await request.loadJSON();
    const status = request.response.statusCode;
    if (status === 200) { Keychain.set(STORE, JSON.stringify(data)); return { data: data }; }
    if (status === 401) { if (Keychain.contains(STORE)) Keychain.remove(STORE); return { note: L.stopped }; }
    if (status === 409) return { note: L.waiting };
  } catch (e) {}
  return Keychain.contains(STORE) ? { data: JSON.parse(Keychain.get(STORE)), offline: true } : { note: L.offline };
}

function draw(result, small) {
  const widget = new ListWidget();
  widget.url = ADDRESS;
  widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);   // iOS decides the real time
  const back = new LinearGradient();
  back.colors = [new Color('#052e16'), new Color('#168a3d')];
  back.locations = [0, 1];
  widget.backgroundGradient = back;
  function line(text, size, bold, faded, rows) {
    const item = widget.addText(text);
    item.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    item.textColor = Color.white();
    item.textOpacity = faded ? 0.75 : 1;
    item.minimumScaleFactor = 0.6;
    item.lineLimit = rows || 1;
  }
  line('SpendWise', 11, true, true);
  const d = result.data;
  if (!d) { widget.addSpacer(6); line(result.note, 13, false, false, 5); return widget; }
  if (small) { line(L.net, 11, false, true); line(amount(d.net), 18, true); }   // too narrow for one line
  else line(L.net + '  ' + amount(d.net), 18, true);
  if (!small && d.change !== null && d.day.slice(0, 7) === TODAY.slice(0, 7)) {
    const percent = d.percent === null ? '' : ' (' + (d.percent > 0 ? '+' : '') + d.percent.toLocaleString(L.locale) + '%)';
    line((d.change < 0 ? '▼ ' : '▲ +') + amount(d.change) + percent + ' ' + L.month, 11, false, true);
  }
  const now = d.today;
  line(d.day !== TODAY ? L.today + ': ' + L.offline
    : !now.sales_count && !now.losses ? L.none
    : L.today + ': ' + now.packets + ' ' + L.packets + ' · ' + L.sales + ' ' + amount(now.sales) + ' · ' + L.profit + ' ' + amount(now.profit), 12, false, false, small ? 4 : 1);
  if (small) return widget;
  line(L.owed + '  ' + amount(d.owed), 12);
  line(L.savings + '  ' + amount(d.savings, true) + (d.last_cashback ? ' · ' + L.cashback + ' +' + amount(d.last_cashback, true) : ''), 12);
  const saved = new Date(d.saved_at.replace(/\.\d+/, ''));
  line(L.saved + ' ' + saved.toLocaleString(L.locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    + (result.offline ? ' · ' + L.offline : ''), 9, false, true);
  return widget;
}

const widget = draw(await load(), config.widgetFamily === 'small');
if (config.runsInWidget) Script.setWidget(widget); else await widget.presentMedium();
Script.complete();
