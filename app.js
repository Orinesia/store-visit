// Orinesia Store Visit - langsung dari browser ke Google Sheets & Drive
const $ = id => document.getElementById(id);
const SCOPE = 'openid email profile https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive';
let token = null, expires = 0, me = null, master = null, photos = [], pick = {}, visitId = null, uploaded = {};

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(t) { $('msg').textContent = t; $('msg').classList.remove('hide'); clearTimeout(toast.h); toast.h = setTimeout(() => $('msg').classList.add('hide'), 4000); }
function fail(e) { toast(e.message || 'Gagal. Cek koneksi lalu coba lagi.'); }

// Harus dipanggil langsung dari klik, supaya popup Google tidak diblokir
function signIn() {
  if (token && Date.now() < expires) return Promise.resolve();
  return new Promise((ok, no) => {
    if (!window.google) return no(new Error('Google belum termuat. Coba lagi sebentar.'));
    google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.CLIENT_ID, scope: SCOPE,
      callback: r => {
        if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPE.split(' ').slice(3)))
          return no(new Error('Izin belum lengkap. Centang semua akses saat login.'));
        token = r.access_token; expires = Date.now() + (r.expires_in - 120) * 1000; keep(); ok();
      },
      error_callback: () => no(new Error('Login dibatalkan atau popup diblokir.'))
    }).requestAccessToken({ prompt: '', hint: me ? me.email : undefined });
  });
}

async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + token, ...opt.headers } });
  if (r.ok) return r.json();
  if (r.status === 401) { token = null; keep(); throw new Error('Sesi habis. Tekan tombolnya sekali lagi.'); }
  if (r.status === 403 || r.status === 404) throw new Error('Akses ditolak. Minta admin share Sheet dan folder foto ke email kamu.');
  throw new Error('Gagal terhubung ke Google (' + r.status + '). Coba lagi.');
}
const SHEETS = () => 'https://sheets.googleapis.com/v4/spreadsheets/' + CONFIG.SPREADSHEET_ID + '/values/';
const read = async range => (await api(SHEETS() + encodeURIComponent(range))).values || [];

// Waktu selalu WIB, apa pun setting HP
const wib = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' });

async function monthFolder(month) {
  const q = `'${CONFIG.FOLDER_ID}' in parents and name='${month}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const found = await api('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id)&q=' + encodeURIComponent(q));
  if (found.files.length) return found.files[0].id;
  return (await api('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: month, mimeType: 'application/vnd.google-apps.folder', parents: [CONFIG.FOLDER_ID] })
  })).id;
}

async function upload(dataUrl, name, folder) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: [folder] })], { type: 'application/json' }));
  form.append('file', await (await fetch(dataUrl)).blob());
  return (await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=webViewLink',
    { method: 'POST', body: form })).webViewLink;
}

function show(v) {
  ['login','form','fu','dash'].forEach(x => $(x).classList.toggle('hide', x !== v));
  $('nav').classList.toggle('hide', v === 'login');
  $('tabForm').classList.toggle('on', v === 'form');
  $('tabDash').classList.toggle('on', v === 'dash');
  $('tabFu').classList.toggle('on', v === 'fu');
}
const opts = (list, first) => `<option value="">${esc(first)}</option>` + list.map(x => `<option>${esc(x)}</option>`).join('');

async function loadMaster() {
  const [o, p, k] = await Promise.all([read('Outlet!A2:C'), read('Produk!A2:B'), read('Kompetitor!A2:A')]);
  master = {
    komp: k.map(r => r[0]).filter(Boolean),
    outlets: o.filter(r => r[1]).map(r => ({ partner: r[0], outlet: r[1], area: r[2] || '' })),
    produk: p.filter(r => r[0]).map(r => ({ kode: r[0], nama: r[1] || r[0] })),
    last: terakhirPerToko(await read('Visits!A2:AD')), v: 2
  };
}

$('btnLogin').onclick = async () => {
  $('btnLogin').disabled = true;
  try {
    await signIn();
    me = await api('https://www.googleapis.com/oauth2/v3/userinfo');
    await loadMaster();
    $('who').textContent = me.name || me.email;
    $('partner').innerHTML = opts([...new Set(master.outlets.map(o => o.partner))].sort(), 'Semua partner');
        keep(); resetForm(); show('form');
  } catch (e) { token = null; fail(e); }
  $('btnLogin').disabled = false;
};
$('btnOut').onclick = () => { if (token) google.accounts.oauth2.revoke(token); try { localStorage.removeItem(KEY); } catch (e) {} location.reload(); };

$('partner').onchange = () => {
  $('q').value = $('outlet').value = ''; cari();
};

function segments() {
  document.querySelectorAll('.seg[data-k]').forEach(el => {
    el.innerHTML = '<button type="button">Ya</button><button type="button">Tidak</button>';
    [...el.children].forEach(b => b.onclick = () => {
      pick[el.dataset.k] = b.textContent;
      [...el.children].forEach(x => x.className = x === b ? 'on' + (b.textContent === 'Tidak' ? ' no' : '') : '');
    });
  });
}
function resetForm() {
  photos = []; pick = {}; visitId = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  ['q','outlet','posisi','kompNote','catatan','followup','file'].forEach(i => $(i).value = '');
  $('infoToko').checked = false;
  segments(); thumbs(); kfoto = ''; $('fileKomp').value = ''; thumbKomp();
  $('produk').innerHTML = master.produk.map(p => `<div class="prod" data-kode="${esc(p.kode)}">
    <div class="row"><input type="checkbox" class="ada" aria-label="${esc(p.nama)} tersedia"><span>${esc(p.nama)} (${esc(p.kode)})</span>
    <input type="number" class="qty" min="0" inputmode="numeric" placeholder="Qty" disabled></div>
    <div class="harga"><input type="number" class="hrg" min="0" inputmode="numeric" placeholder="Harga tercantum" aria-label="Harga tercantum ${esc(p.kode)}" disabled><input type="number" class="prm" min="0" inputmode="numeric" placeholder="Harga promo" aria-label="Harga promo ${esc(p.kode)}" disabled></div>
    <label class="tester"><input type="checkbox" class="tst"> Tester ada</label></div>`).join('');
  $('komp').innerHTML = master.komp.map(k => `<label class="komp"><input type="checkbox" value="${esc(k)}"> ${esc(k)}</label>`).join('');
  document.querySelectorAll('.ada').forEach(c => c.onchange = () => { c.closest('.prod').querySelectorAll('.qty,.hrg,.prm').forEach(i => i.disabled = !c.checked); });
}

// Foto dikecilkan di HP (maks 1280px) supaya upload cepat
function shrink(file) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => no(new Error('Foto tidak bisa dibaca.'));
    img.src = url;
  });
}
$('file').onchange = async () => {
  const f = $('file').files[0]; $('file').value = '';
  if (!f) return;
  if (photos.length >= 4) return toast('Maksimal 4 foto.');
  try { photos.push(await shrink(f)); thumbs(); } catch (e) { fail(e); }
};
function thumbs() {
  $('thumbs').innerHTML = photos.map((p, i) => `<div><img src="${p}" alt="Foto ${i + 1}"><button type="button" data-i="${i}" aria-label="Hapus foto">×</button></div>`).join('');
  $('thumbs').querySelectorAll('button').forEach(b => b.onclick = () => { photos.splice(+b.dataset.i, 1); thumbs(); });
}

$('btnSave').onclick = async () => {
  const o = master.outlets.find(x => x.outlet === $('outlet').value && x.partner === $('partner').value);
  if (!o) return toast('Pilih partner dan outlet dulu.');
  if (!photos.length) return toast('Ambil minimal 1 foto.');
  if (!pick.wobbler || !pick.susunan || !pick.batiste || !pick.pricetag) return toast('Jawab wobbler, susunan, Batiste, dan price tag.');
  const produk = [...document.querySelectorAll('.prod')].map(d => {
    const ada = d.querySelector('.ada').checked, q = d.querySelector('.qty').value;
    return { kode: d.dataset.kode, ada, qty: ada ? q : 0, tester: d.querySelector('.tst').checked,
      harga: ada ? Number(d.querySelector('.hrg').value) || '' : '', promo: ada ? Number(d.querySelector('.prm').value) || '' : '' };
  });
  if (produk.some(p => p.ada && p.qty === '')) return toast('Isi qty untuk produk yang dicentang.');
  produk.forEach(p => p.qty = Math.max(0, parseInt(p.qty, 10) || 0));

  const login = signIn(); // sebelum await lain, supaya popup boleh muncul
  $('btnSave').disabled = true; $('btnSave').textContent = 'Menyimpan...';
  try {
    await login;
    if (!(await read('Visits!A:A')).some(r => r[0] === visitId)) {
      const now = wib(), date = now.slice(0, 10);
      const folder = await monthFolder(date.slice(0, 7));
      const base = date.slice(2).replace(/-/g, '') + '_' + o.outlet.replace(/[^\w \-]/g, '');
      const urls = await Promise.all(photos.map(async (p, i) =>
        uploaded[p] || (uploaded[p] = await upload(p, `${base}_${i + 1}.jpg`, folder))));
      const kompUrl = kfoto ? (uploaded[kfoto] || (uploaded[kfoto] = await upload(kfoto, `${base}_kompetitor.jpg`, folder))) : '';
      const harga = produk.filter(p => p.harga || p.promo).map(p => p.kode + ' ' + (p.harga || '-') + (p.promo ? ' (promo ' + p.promo + ')' : '')).join('; ');
      const temuan = temuanDari(pick, produk, [...document.querySelectorAll('#komp input:checked')].map(c => c.value));
      const catatan = catatanLengkap(temuan, produk, $('catatan').value);
      const stok = produk.filter(p => p.ada).map(p => p.kode + '-' + p.qty).join(' ') || 'Kosong';
      // RAW: teks tidak pernah dibaca sebagai rumus
      await api(SHEETS() + 'Visits!A1:append?valueInputOption=RAW', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [[visitId, now, date, me.email, me.name || me.email, o.partner, o.outlet, o.area,
          pick.wobbler, pick.susunan, $('posisi').value, pick.pricetag, stok, catatan, $('followup').value,
          urls.join('\n'), JSON.stringify(produk), pick.batiste,
          [...document.querySelectorAll('#komp input:checked')].map(c => c.value).join(', '), $('kompNote').value, '', '', '', harga, kompUrl, temuan.join('; '), $('infoToko').checked ? 'Ya' : 'Tidak']] })
      });
    }
    if (master.last) { master.last = Object.assign(master.last, terakhirPerToko(await read('Visits!A2:AD').catch(() => []))); keep(); }
    uploaded = {}; resetForm(); infoToko(); scrollTo(0, 0); toast('Tersimpan ke Google Sheet dan Drive.');
  } catch (e) { fail(e); }
  $('btnSave').disabled = false; $('btnSave').textContent = 'Simpan kunjungan';
};

function parseProduk(s) { try { return JSON.parse(s || '[]'); } catch (e) { return []; } }
function summarize(visitRows, outletRows, prodRows, bulan, partner, kompRows) {
  const all = visitRows.filter(r => r[0]).map(r => ({
    waktu: String(r[1]), tanggal: String(r[2]), pic: r[4], partner: r[5], outlet: r[6], area: r[7],
    wobbler: r[8], susunan: r[9], pricetag: r[11], stok: r[12] || '', catatan: r[13] || '', followup: r[14] || '',
    foto: String(r[15] || '').split('\n').filter(String), produk: parseProduk(r[16]), batiste: r[17] || '', komp: String(r[18] || '').split(', ').filter(Boolean), kompNote: r[19] || ''
  }));
  const data = all.filter(v => (!bulan || umur(v.tanggal) < Number(bulan)) && (!partner || v.partner === partner))
    .sort((a, b) => b.waktu.localeCompare(a.waktu));

  // Kondisi toko = kunjungan TERAKHIR per outlet pada periode terpilih
  const latest = {};
  data.forEach(v => { if (!latest[v.outlet]) latest[v.outlet] = v; });
  const toko = Object.values(latest);
  const pct = (list, fn) => list.length ? Math.round(100 * list.filter(fn).length / list.length) : 0;
  const isi = toko.filter(v => v.wobbler); // kunjungan yang punya jawaban checklist (data lama tidak punya)
  const skor = list => ({
    toko: list.length,
    wobbler: pct(list.filter(v => v.wobbler), v => v.wobbler === 'Ya'),
    susunan: pct(list.filter(v => v.susunan), v => v.susunan === 'Ya'),
    pricetag: pct(list.filter(v => v.pricetag), v => v.pricetag === 'Ya'),
    batiste: pct(list.filter(v => v.komp.includes('Batiste')), v => v.batiste === 'Ya')
  });

  const produk = prodRows.filter(r => r[0]).map(r => ({
    kode: String(r[0]), nama: String(r[1]),
    tersedia: pct(isi, v => v.produk.some(p => p.kode === String(r[0]) && p.ada && p.qty > 0)),
    tester: pct(isi, v => v.produk.some(p => p.kode === String(r[0]) && p.tester))
  }));

  const outlets = outletRows.filter(r => r[1] && (!partner || r[0] === partner));
  const perlu = isi.map(v => {
    const masalah = [];
    if (v.wobbler !== 'Ya') masalah.push('Wobbler belum terpasang');
    if (v.susunan !== 'Ya') masalah.push('Susunan tidak sesuai');
    if (v.komp.includes('Batiste') && v.batiste !== 'Ya') masalah.push('Tidak sebelah Batiste');
    if (v.pricetag !== 'Ya') masalah.push('Price tag tidak ada');
    v.produk.filter(p => p.ada && p.qty <= 2).forEach(p => masalah.push('Stok ' + p.kode + ' tinggal ' + p.qty));
    if (!v.produk.some(p => p.ada && p.qty > 0)) masalah.push('Semua produk kosong');
    return { outlet: v.outlet, tanggal: v.tanggal, masalah: masalah, followup: v.followup };
  }).filter(x => x.masalah.length).sort((a, b) => b.masalah.length - a.masalah.length);

  return {
    terakhir: terakhirPerToko(visitRows),
    daftarToko: outlets.map(r => r[1]),
    partnerList: [...new Set(outletRows.map(r => r[0]).filter(String))].sort(),
    visit: data.length,
    totalOutlet: outlets.length,
    skor: skor(toko),
    perPartner: [...new Set(toko.map(v => v.partner))].sort()
      .map(p => Object.assign({ partner: p }, skor(toko.filter(v => v.partner === p)))),
    produk: produk,
    komp: kompRows.filter(r => r[0]).map(r => ({ nama: r[0], ada: pct(isi, v => v.komp.includes(r[0])) })),
    perlu: perlu.slice(0, 50),
    terbaru: data.slice(0, 20).map(v => ({ tanggal: v.tanggal, outlet: v.outlet, pic: v.pic, stok: v.stok, catatan: v.catatan, foto: v.foto }))
  };
}

async function dashboard() {
  const login = signIn();
  show('dash');
  $('out').innerHTML = '<div class="card">Memuat...</div>';
  try {
    await login;
    const bulan = $('fBulan').value, partner = $('fPartner').value;
    const [v, o, p, k] = await Promise.all([read('Visits!A2:T'), read('Outlet!A2:C'), read('Produk!A2:B'), read('Kompetitor!A2:A')]);
    const d = summarize(v, o, p, bulan, partner, k);
    $('fPartner').innerHTML = opts(d.partnerList, 'Semua partner'); $('fPartner').value = partner;
    render(d);
  } catch (e) { $('out').innerHTML = ''; fail(e); }
}
function render(d) {
  const kpi = (v, t) => `<div class="card"><b>${v}</b><span>${t}</span></div>`;
  const bar = (t, v) => `<div>${esc(t)}: <b>${v}%</b><div class="bar"><i style="width:${v}%"></i></div></div>`;
  const s = d.skor;
  const riwayat = kartuTerakhir(d);
  $('out').innerHTML = !d.visit ? '<div class="card">Belum ada kunjungan untuk filter ini.</div>' : `
    <div class="kpis">${kpi(d.visit, 'Total kunjungan')}${kpi(s.toko + ' / ' + d.totalOutlet, 'Toko sudah divisit')}
      ${kpi(s.wobbler + '%', 'Wobbler terpasang')}${kpi(s.susunan + '%', 'Susunan sesuai')}</div>
    <div class="card"><h3>Produk tersedia (% toko)</h3>${d.produk.map(p => bar(p.nama, p.tersedia)).join('')}</div>
    <div class="card"><h3>Tester tersedia (% toko)</h3>${d.produk.map(p => bar(p.nama, p.tester)).join('')}</div>
    <div class="card"><h3>Posisi vs Batiste</h3>${bar('Sebelah Batiste (dari toko yang ada Batiste)', s.batiste)}</div>
    <div class="card"><h3>Kompetitor ada di rak (% toko)</h3>${d.komp.map(k => bar(k.nama, k.ada)).join('')}</div>
    <div class="card"><h3>Per partner</h3><table><tr><th>Partner</th><th>Toko</th><th>Wobbler</th><th>Susunan</th><th>Batiste</th><th>Price tag</th></tr>
      ${d.perPartner.map(p => `<tr><td>${esc(p.partner)}</td><td>${p.toko}</td><td>${p.wobbler}%</td><td>${p.susunan}%</td><td>${p.batiste}%</td><td>${p.pricetag}%</td></tr>`).join('')}</table></div>
    <div class="card"><h3>Perlu ditindaklanjuti</h3>${d.perlu.map(x => `<div class="item"><b>${esc(x.outlet)}</b> <small>${esc(x.tanggal)}</small>
      <div class="warn">${x.masalah.map(esc).join(' · ')}</div>${x.followup ? '<div>FU: ' + esc(x.followup) + '</div>' : ''}</div>`).join('') || 'Semua toko aman.'}</div>
    <div class="card"><h3>Kunjungan terbaru</h3>${d.terbaru.map(v => `<div class="item"><b>${esc(v.outlet)}</b> <small>${esc(v.tanggal)} · ${esc(v.pic)}</small>
      <div>${esc(v.stok)}${v.catatan ? ' · ' + esc(v.catatan) : ''}</div>
      ${v.foto.map((u, i) => /^https:\/\//.test(u) ? `<a href="${esc(u)}" rel="noopener">Foto ${i + 1}</a> ` : '').join('')}</div>`).join('')}</div>`;
  $('out').insertAdjacentHTML('beforeend', riwayat);
}
$('tabDash').onclick = dashboard;
$('tabForm').onclick = () => show('form');
$('fBulan').onchange = $('fPartner').onchange = dashboard;

document.getElementById('today').textContent = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date());

// Cari outlet: cocokkan semua kata dengan nama toko, partner, atau kota
function cari() {
  if (!master) return;
  const kata = $('q').value.toLowerCase().split(/\s+/).filter(Boolean), partner = $('partner').value;
  infoToko();
  if ($('outlet').value || (!kata.length && !partner)) { $('hasil').innerHTML = ''; return; }
  const list = master.outlets.filter(o => (!partner || o.partner === partner) &&
    kata.every(k => (o.outlet + ' ' + o.partner + ' ' + o.area).toLowerCase().includes(k)))
    .sort((a, b) => a.outlet.localeCompare(b.outlet));
  $('hasil').innerHTML = list.slice(0, 30).map(o => `<button type="button" data-o="${esc(o.outlet)}">${esc(o.outlet)}<small>${esc([o.area, master.last && lalu(master.last[o.outlet])].filter(Boolean).join(' · '))}</small></button>`).join('')
    + (list.length > 30 ? `<p>${list.length - 30} toko lagi, ketik lebih spesifik.</p>` : list.length ? '' : '<p>Toko tidak ditemukan.</p>');
}
let otomatis = false; // partner terisi dari hasil pencarian
$('q').oninput = () => { if (otomatis) { $('partner').value = ''; otomatis = false; } $('outlet').value = ''; cari(); };
$('hasil').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const o = master.outlets.find(x => x.outlet === b.dataset.o);
  otomatis = !$('partner').value || otomatis;
  $('partner').value = o.partner; $('outlet').value = $('q').value = o.outlet; $('hasil').innerHTML = ''; infoToko();
  signIn().then(loadMaster).then(() => { keep(); infoToko(); }).catch(fail);
};

// Login diingat di HP ini sampai tekan Keluar. Token Google berlaku 1 jam, diperbarui saat tombol ditekan.
const KEY = 'orinesia-visit';
function keep() {
  if (!me || !master) return;
  try { localStorage.setItem(KEY, JSON.stringify({ token, expires, me, master })); } catch (e) {}
}
(function () {
  let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (!s || !s.me || !s.master) return;
  ({ token, expires, me, master } = s);
  $('who').textContent = me.name || me.email;
  $('partner').innerHTML = opts([...new Set(master.outlets.map(o => o.partner))].sort(), 'Semua partner');
  resetForm(); show('form');
  if (token && Date.now() < expires) loadMaster().then(keep).catch(() => {});
})();

var kfoto;
function thumbKomp() {
  $('thumbKomp').innerHTML = kfoto ? `<img src="${kfoto}" alt="Foto kompetitor" width="90">` : '';
}
$('fileKomp').onchange = async () => {
  const f = $('fileKomp').files[0]; $('fileKomp').value = '';
  if (!f) return;
  try { kfoto = await shrink(f); thumbKomp(); } catch (e) { fail(e); }
};

function hariIni() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()); }
function umur(tanggal) { return Math.round((Date.parse(hariIni()) - Date.parse(tanggal)) / 864e5); }
// Temuan yang perlu dibereskan, dihitung dari isian kunjungan
function temuanDari(j, produk, komp) {
  const t = [];
  if (j.wobbler === 'Tidak') t.push('Wobbler tidak ada');
  if (j.susunan === 'Tidak') t.push('Susunan tidak sesuai');
  if (j.pricetag === 'Tidak') t.push('Price tag tidak ada');
  if (j.batiste === 'Tidak' && komp.includes('Batiste')) t.push('Tidak sebelah Batiste');
  produk.filter(p => p.ada && p.qty <= 2).forEach(p => t.push(p.qty ? 'Stok ' + p.kode + ' tinggal ' + p.qty : 'Stok ' + p.kode + ' habis'));
  if (!produk.some(p => p.ada && p.qty > 0)) t.push('Semua produk kosong');
  return t;
}
function catatanLengkap(temuan, produk, catatan) {
  const t = temuan.slice(), kosong = produk.filter(p => !p.ada).map(p => p.kode);
  if (kosong.length && kosong.length < produk.length) t.push('Produk tidak ada: ' + kosong.join(', '));
  return [t.length ? 'Temuan: ' + t.join('; ') : '', catatan].filter(Boolean).join('\n');
}
const belumBeres = r => r[0] && r[22] !== 'Done' && r[22] !== 'Arsip' && (r[14] || r[25]);
function terakhirPerToko(rows) {
  const m = {}, buka = {};
  rows.forEach(r => {
    const t = String(r[2] || ''), w = String(r[1] || t), o = r[6];
    if (!r[0] || !o || !t) return;
    if (belumBeres(r)) buka[o] = (buka[o] || 0) + 1;
    if (!m[o] || w >= m[o].waktu) m[o] = { waktu: w, tanggal: t, pic: r[4] || '', catatan: r[13] || '', followup: r[14] || '', status: r[22] || '', temuan: r[25] || '', hasil: r[27] || '' };
  });
  Object.keys(m).forEach(o => m[o].buka = buka[o] || 0);
  return m;
}
function lalu(v) {
  if (!v) return 'belum pernah dikunjungi';
  const n = umur(v.tanggal);
  return n <= 0 ? 'hari ini' : n === 1 ? 'kemarin' : n < 7 ? n + ' hari lalu' : n < 30 ? Math.floor(n / 7) + ' minggu lalu' : n < 365 ? Math.floor(n / 30) + ' bulan lalu' : 'lebih dari 1 tahun lalu';
}
function infoToko() {
  const o = $('outlet').value, v = master && master.last && master.last[o];
  if (!o || !master.last) { $('terakhir').innerHTML = ''; return; }
  if (!v) { $('terakhir').innerHTML = '<div class="sebelum">Belum pernah dikunjungi</div>'; return; }
  const baris = (judul, isi, kelas) => isi ? `<div class="${kelas || ''}"><b>${judul}:</b> ${esc(isi)}</div>` : '';
  $('terakhir').innerHTML = `<div class="sebelum"><div>Terakhir dikunjungi ${esc(lalu(v))} (${esc(v.tanggal)}) oleh ${esc(v.pic)}</div>
    ${baris('Temuan', v.temuan, 'warn')}${baris('Catatan', String(v.catatan || '').replace(/^Temuan: .*\n?/, ''))}${baris('Follow up', v.followup)}
    ${v.status === 'Done' ? baris('Sudah difollow up', v.hasil || 'selesai') : ''}
    ${v.buka ? `<div class="warn"><b>${v.buka} follow up belum selesai</b>, cek tab Follow Up</div>` : ''}</div>`;
}
// Ringkasan kapan tiap toko terakhir didatangi (semua waktu, ikut filter partner)
function kartuTerakhir(d) {
  const ada = d.daftarToko.filter(o => d.terakhir[o]).sort((a, b) => d.terakhir[a].tanggal.localeCompare(d.terakhir[b].tanggal));
  const hitung = (min, max) => ada.filter(o => { const n = umur(d.terakhir[o].tanggal); return n >= min && n < max; }).length;
  const baris = [['Dalam 1 minggu', hitung(-1e9, 7)], ['1 minggu - 1 bulan lalu', hitung(7, 30)], ['1 - 3 bulan lalu', hitung(30, 90)], ['Lebih dari 3 bulan', hitung(90, 1e9)], ['Belum pernah', d.daftarToko.length - ada.length]];
  return `<div class="card"><h3>Terakhir dikunjungi</h3><table>${baris.map(b => `<tr><td>${b[0]}</td><td><b>${b[1]}</b> toko</td></tr>`).join('')}</table>
    ${ada.map(o => `<div class="item"><b>${esc(o)}</b> <small>${esc(lalu(d.terakhir[o]))} · ${esc(d.terakhir[o].tanggal)} · ${esc(d.terakhir[o].pic)}</small></div>`).join('')}</div>`;
}

// Tab Follow Up: daftar yang belum selesai, diisi dari HP
const fuFoto = {};
async function followUp() {
  const login = signIn();
  show('fu');
  $('fuList').innerHTML = '<div class="card">Memuat...</div>';
  try {
    await login;
    const rows = (await read('Visits!A2:AD')).filter(belumBeres).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    $('fuList').innerHTML = !rows.length ? '<div class="card">Tidak ada follow up yang belum selesai.</div>' : rows.map(r => `<div class="card" data-id="${esc(r[0])}">
      <h3>${esc(r[6])}</h3><small>${esc(lalu({ tanggal: r[2] }))} · ${esc(r[2])} · ${esc(r[4])}</small>
      ${r[25] ? `<div class="warn">${esc(r[25])}</div>` : ''}${r[14] ? `<div><b>Follow up:</b> ${esc(r[14])}</div>` : ''}
      <label>Hasil follow up<textarea class="hasilFu" rows="2" placeholder="cth: wobbler sudah dipasang"></textarea></label>
      <label class="komp"><input type="checkbox" class="infoFu"${r[26] === 'Ya' ? ' checked' : ''}> Sudah diinfokan ke tim toko</label>
      <label>Foto bukti (opsional)<input type="file" class="fotoFu" accept="image/*"></label>
      <button type="button" class="primary">Sudah difollow up</button></div>`).join('');
    $('fuList').querySelectorAll('.card[data-id]').forEach(el => {
      const id = el.dataset.id;
      delete fuFoto[id];
      el.querySelector('.fotoFu').onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        try { fuFoto[id] = await shrink(f); } catch (err) { fail(err); }
      };
      el.querySelector('button').onclick = () => selesaiFu(el, id);
    });
  } catch (e) { $('fuList').innerHTML = ''; fail(e); }
}
async function selesaiFu(el, id) {
  const hasil = el.querySelector('.hasilFu').value.trim(), btn = el.querySelector('button');
  if (!hasil) return toast('Isi hasil follow up dulu.');
  const login = signIn();
  btn.disabled = true; btn.textContent = 'Menyimpan...';
  try {
    await login;
    const rows = await read('Visits!A1:AD'), i = rows.findIndex(r => r[0] === id);
    if (i < 0) throw new Error('Data kunjungannya sudah tidak ada di Sheet.');
    const n = i + 1, today = hariIni();
    const foto = fuFoto[id] ? await upload(fuFoto[id], `${today.slice(2).replace(/-/g, '')}_${String(rows[i][6]).replace(/[^\w \-]/g, '')}_followup.jpg`, await monthFolder(today.slice(0, 7))) : '';
    await api(SHEETS().replace(/\/values\/$/, '/values:batchUpdate'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data: [
        { range: 'Visits!U' + n, values: [[rows[i][20] || me.name || me.email]] },
        { range: 'Visits!W' + n, values: [['Done']] },
        { range: `Visits!AA${n}:AD${n}`, values: [[el.querySelector('.infoFu').checked ? 'Ya' : 'Tidak', hasil, today + ' · ' + (me.name || me.email), foto]] }
      ] })
    });
    delete fuFoto[id]; el.remove(); toast('Follow up tersimpan di Google Sheet.');
    if (!$('fuList').children.length) $('fuList').innerHTML = '<div class="card">Tidak ada follow up yang belum selesai.</div>';
    loadMaster().then(() => { keep(); infoToko(); }).catch(() => {});
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = 'Sudah difollow up'; }
}
$('tabFu').onclick = followUp;
