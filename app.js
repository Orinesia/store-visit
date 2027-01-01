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
  ['login','form','fu','plan','brg','profil','video'].forEach(x => $(x).classList.toggle('hide', x !== v));
  $('nav').classList.toggle('hide', v === 'login');
  $('tabForm').classList.toggle('on', v === 'form');
  $('tabPlan').classList.toggle('on', v === 'plan');
  $('tabFu').classList.toggle('on', v === 'fu');
  $('tabBrg').classList.toggle('on', v === 'brg');
  $('tabVideo').classList.toggle('on', v === 'video');
  $('tabPf').classList.toggle('on', v === 'profil');
}
const opts = (list, first) => `<option value="">${esc(first)}</option>` + list.map(x => `<option>${esc(x)}</option>`).join('');

// Kolom Status di tab Outlet: "Tutup" dan "Stop kerjasama" tidak tampil di app. Kosong = aktif.
const masihAktif = r => !/^(tutup|stop)/i.test(String(r[8] || '').trim());
async function loadMaster() {
  const [o, p, k] = await Promise.all([read('Outlet!A2:M'), read('Produk!A2:B'), read('Kompetitor!A2:A')]);
  master = {
    komp: k.map(r => r[0]).filter(Boolean),
    outlets: o.filter(r => r[1] && masihAktif(r)).map(r => ({ partner: r[0], outlet: r[1], area: r[2] || '', tester: r[5] !== 'Tidak', wobbler: r[6] !== 'Tidak', tag: tagCek(r[12]) })),
    produk: p.filter(r => r[0]).map(r => ({ kode: r[0], nama: r[1] || r[0] })),
    last: terakhirPerToko(await read('Visits!A2:AD')), v: 3,
    cek: await bacaCek(),
    harga: await read('Harga!A2:G1300').catch(() => []),
    batas: Number(((await read('Harga!I2').catch(() => []))[0] || [])[0] ?? 10)
  };
}

// Harga campaign: acuan = harga termurah yang berlaku hari itu (harga tetap atau campaign bertanggal hari itu).
// Boleh lebih murah sampai batas % di tab Harga. Flash sale cuma jam tertentu, jadi tidak jadi acuan.
const rp = n => Number(n).toLocaleString('id-ID');
const angka = v => Number(String(v).replace(/\D/g, ''));
function cekHarga(rows, partner, kode, harga, tanggal, batas) {
  const bulan = 'm' + tanggal.slice(0, 7), hari = Number(tanggal.slice(8, 10));
  const cocok = (rows || []).filter(r => r[0] === bulan && String(r[1]).trim().toLowerCase() === partner.trim().toLowerCase() && r[2] === kode);
  const aktif = cocok.filter(r => r[5] === 'tetap' || (r[5] === 'campaign' && String(r[6]).split(',').includes(String(hari))));
  if (!aktif.length) return { status: 'Belum ada data' };
  const acuan = Math.min(...aktif.map(r => angka(r[4])));
  if (harga > acuan + 500) return { status: 'Kemahalan', acuan };
  if (harga >= acuan * (1 - batas / 100) - 500) return { status: 'Sesuai', acuan };
  if (cocok.some(r => r[5] === 'flash' && Math.abs(angka(r[4]) - harga) <= 500)) return { status: 'Harga flash sale', acuan };
  return { status: 'Terlalu murah', acuan };
}
function tandaiHarga() {
  const partner = $('partner').value;
  $('produk').querySelectorAll('.prod').forEach(d => {
    const el = d.querySelector('.cek'), harga = Number(d.querySelector('.prm').value) || Number(d.querySelector('.hrg').value);
    if (!d.querySelector('.ada').checked || !partner || !$('outlet').value) { el.textContent = ''; return; }
    const c = cekHarga(master.harga, partner, d.dataset.kode, harga, hariIni(), master.batas ?? 10);
    const acuan = c.acuan ? 'Campaign hari ini ' + rp(c.acuan) : '';
    el.className = 'cek' + (harga && (c.status === 'Kemahalan' || c.status === 'Terlalu murah') ? ' salah' : harga && c.status === 'Sesuai' ? ' pas' : '');
    el.textContent = harga && c.acuan ? c.status + ' · ' + acuan : acuan || 'Belum ada data campaign';
  });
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
$('btnOut').onclick = () => { if (token) google.accounts.oauth2.revoke(token); try { localStorage.removeItem(KEY); localStorage.removeItem('orinesia-kartu'); } catch (e) {} location.reload(); };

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
// Pertanyaan per SKU, hanya muncul untuk produk yang dicentang ada
const SOAL = [['wobbler', 'Wobbler', ['Ya', 'Tidak']], ['pricetag', 'Price tag', ['Ya', 'Tidak']],
  ['tester', 'Tester', ['Ada', 'Mau habis', 'Tidak']], ['dekat', 'Tester di sebelah produk', ['Ya', 'Tidak']],
  ['leader', 'Sebelah brand leader', ['Ya', 'Tidak']]];
const pil = daftar => `<div class="pil">${daftar.map(x => `<button type="button">${x}</button>`).join('')}</div>`;
const nyala = (b, on) => { b.className = on ? 'on' + (b.textContent === 'Tidak' ? ' no' : '') : ''; };
const dipilih = el => { const b = el.querySelector('.on'); return b ? b.textContent : null; };
const htmlProduk = (p, denganHarga) => `<div class="prod" data-kode="${esc(p.kode)}">
  <div class="row"><input type="checkbox" class="ada" aria-label="${esc(p.nama)} tersedia"><span>${esc(p.nama)}</span>
  <input type="number" class="qty" min="0" inputmode="numeric" placeholder="Qty" disabled></div>
  ${denganHarga ? `<div class="harga"><input type="number" class="hrg" min="0" inputmode="numeric" placeholder="Harga tercantum" aria-label="Harga tercantum ${esc(p.nama)}" disabled><input type="number" class="prm" min="0" inputmode="numeric" placeholder="Harga promo" aria-label="Harga promo ${esc(p.nama)}" disabled></div>
  <div class="cek" aria-live="polite"></div>` : ''}
  <div class="per hide">${SOAL.map(([k, judul, x]) => `<div class="soal" data-s="${k}"><span>${judul}</span>${pil(x)}</div>`).join('')}</div></div>`;
// Tombol pilihan. "Tester di sebelah produk" hanya ditanya kalau testernya ada
function pasangPilihan(wadah) {
  wadah.querySelectorAll('.pil button').forEach(b => b.onclick = () => {
    [...b.parentNode.children].forEach(x => nyala(x, x === b));
    const d = b.closest('.prod'); if (d) aturDekat(d);
  });
  wadah.querySelectorAll('.prod').forEach(aturDekat);
}
function aturDekat(d) {
  const t = d.querySelector('.soal[data-s="tester"]'), ada = !t.classList.contains('hide') && ['Ada', 'Mau habis'].includes(dipilih(t));
  d.querySelector('.soal[data-s="dekat"]').classList.toggle('hide', !ada);
}
function pasangAda(c) {
  const d = c.closest('.prod');
  d.querySelectorAll('.qty,.hrg,.prm').forEach(i => i.disabled = !c.checked);
  d.querySelector('.per').classList.toggle('hide', !c.checked);
}
// Baca isian per SKU. Nilai null = ditanya tapi belum dijawab
function bacaProduk(wadah) {
  return [...wadah.querySelectorAll('.prod')].map(d => {
    const ada = d.querySelector('.ada').checked, q = d.querySelector('.qty').value;
    const jawab = k => { const el = d.querySelector(`.soal[data-s="${k}"]`); return !ada || el.classList.contains('hide') ? '' : dipilih(el); };
    const angkaHarga = c => { const el = d.querySelector(c); return ada && el ? Number(el.value) || '' : ''; };
    const t = jawab('tester');
    return { kode: d.dataset.kode, ada, qty: ada ? q : 0, tester: t === 'Ada' || t === 'Mau habis',
      harga: angkaHarga('.hrg'), promo: angkaHarga('.prm'),
      wobbler: jawab('wobbler'), pricetag: jawab('pricetag'), leader: jawab('leader'), testerStat: t, dekat: jawab('dekat') };
  });
}
// Toko yang tidak boleh tester / wobbler (tab Outlet) tidak ditanya
function aturSoal() {
  const o = master && master.outlets.find(x => x.outlet === $('outlet').value && x.partner === $('partner').value);
  aturBoleh($('produk'), o);
  tampilCek(o);
}
function aturBoleh(wadah, o) {
  wadah.querySelectorAll('.soal').forEach(el => el.classList.toggle('hide', !!o && o[el.dataset.s] === false));
  wadah.querySelectorAll('.prod').forEach(aturDekat);
}
// Cek khusus diatur dari tab "Cek Khusus" di Sheet: Nama | Partner | Jenis | SKU | Berlaku di | Aktif
const tagCek = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
async function bacaCek() {
  const rows = await read("'Cek Khusus'!A2:F50").catch(() => []);
  return rows.filter(r => r[0] && r[1] && String(r[5]).toUpperCase() === 'TRUE').map(r => ({ nama: String(r[0]).trim(), partner: String(r[1]).trim().toLowerCase(),
    jenis: String(r[2] || '').toLowerCase(), sku: tagCek(r[3]), semua: /^semua/i.test(r[4] || '') }));
}
const punyaTag = (o, t) => (o.tag || []).some(x => x.toLowerCase() === t.toLowerCase());
const cekPartner = o => o ? (master.cek || []).filter(c => c.partner === o.partner.toLowerCase()) : [];
const cekUntuk = o => cekPartner(o).filter(c => !punyaTag(o, '-' + c.nama) && (c.semua || punyaTag(o, c.nama)));
const namaSku = k => (master.produk.find(p => p.kode === k) || { nama: k }).nama;
const butirCek = c => (c.sku.length ? c.sku : ['']).map(k => ({ nama: c.nama, sku: k, jenis: c.jenis, label: c.nama + (k ? ' ' + namaSku(k) : '') }));
function htmlCek(butir) {
  return butir.map(b => `<div class="khusus" data-label="${esc(b.label)}" data-jenis="${/angka/.test(b.jenis) ? 'angka' : /teks/.test(b.jenis) ? 'teks' : 'ya'}">
    <span>${esc(b.nama)}${b.sku ? ' · ' + esc(namaSku(b.sku)) + ' ada?' : ''}</span>${/angka/.test(b.jenis) ? '<input type="number" min="0" inputmode="numeric">' : /teks/.test(b.jenis) ? '<input type="text">' : pil(['Ya', 'Tidak'])}</div>`).join('');
}
const bacaCekIsi = wadah => [...wadah.querySelectorAll('.khusus')].map(el => ({ label: el.dataset.label, jenis: el.dataset.jenis,
  jawab: el.dataset.jenis === 'ya' ? dipilih(el) || '' : el.querySelector('input').value.trim().replace(/;/g, ',') }));
const teksCek = l => l.filter(c => c.jawab).map(c => c.label + ': ' + c.jawab).join('; ');
const temuanCek = l => l.filter(c => c.jenis === 'ya' && c.jawab === 'Tidak').map(c => c.label + ': Tidak');
function tampilCek(o) {
  const el = $('khusus'); if (!el) return;
  const aktif = o ? cekUntuk(o) : [], sembunyi = cekPartner(o).filter(c => punyaTag(o, '-' + c.nama));
  // Jangan digambar ulang kalau isinya sama, supaya jawaban tidak hilang
  const kunci = o ? [o.partner, o.outlet, aktif.map(c => c.nama + c.sku), sembunyi.map(c => c.nama)].join('|') : '';
  if (el.dataset.toko === kunci) return;
  el.dataset.toko = kunci;
  el.innerHTML = aktif.map(c => `<div class="card"><h3>Cek khusus: ${esc(c.nama)}</h3>${htmlCek(butirCek(c))}
      <button type="button" class="kecil" data-c="${esc(c.nama)}">Toko ini nggak punya ${esc(c.nama)}</button></div>`).join('')
    + sembunyi.map(c => `<p class="sembunyi">${esc(c.nama)} disembunyikan untuk toko ini. <button type="button" class="kecil" data-c="${esc(c.nama)}" data-balik="1">Tampilkan lagi</button></p>`).join('');
  pasangPilihan(el);
  el.querySelectorAll('button[data-c]').forEach(b => b.onclick = () => ubahTag(o, b.dataset.c, !b.dataset.balik, b));
}
// Tulis tanda di kolom "Cek khusus" (M) tab Outlet. "-Nama" = toko ini tidak punya
async function ubahTag(o, nama, sembunyikan, btn) {
  const login = signIn();
  btn.disabled = true;
  try {
    await login;
    const rows = await read('Outlet!A1:M'), i = rows.findIndex(r => r[0] === o.partner && r[1] === o.outlet);
    if (i < 0) throw new Error('Toko tidak ada di tab Outlet.');
    const tag = tagCek(rows[i][12]).filter(x => x.toLowerCase() !== ('-' + nama).toLowerCase() && !(sembunyikan && x.toLowerCase() === nama.toLowerCase()));
    if (sembunyikan) tag.push('-' + nama);
    else if (!(master.cek || []).some(c => c.nama === nama && c.semua)) if (!tag.includes(nama)) tag.push(nama);
    await api(SHEETS() + encodeURIComponent('Outlet!M' + (i + 1)) + '?valueInputOption=RAW', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: [[tag.join(', ')]] }) });
    o.tag = tag; keep(); $('khusus').dataset.toko = ''; tampilCek(o);
  } catch (e) { fail(e); btn.disabled = false; }
}
// Ringkasan satu toko untuk kolom lama di Visits: Tidak kalau ada satu SKU saja yang Tidak
const ringkas = (produk, k) => { const j = produk.map(p => p[k]).filter(Boolean); return j.includes('Tidak') ? 'Tidak' : j.length ? 'Ya' : ''; };
function resetForm() {
  photos = []; pick = {}; visitId = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  ['q','outlet','posisi','kompNote','catatan','followup','file'].forEach(i => $(i).value = '');
  $('infoToko').checked = false;
  segments(); thumbs(); kfoto = ''; $('fileKomp').value = ''; thumbKomp();
  $('produk').innerHTML = master.produk.map(p => htmlProduk(p, true)).join('');
  pasangPilihan($('produk'));
  $('khusus').dataset.toko = ''; $('khusus').innerHTML = '';
  $('komp').innerHTML = master.komp.map(k => `<label class="komp"><input type="checkbox" value="${esc(k)}"> ${esc(k)}</label>`).join('');
  $('produk').querySelectorAll('.ada').forEach(c => c.onchange = () => { pasangAda(c); tandaiHarga(); });
  $('produk').querySelectorAll('.hrg,.prm').forEach(i => i.oninput = tandaiHarga);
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
  const produk = bacaProduk($('produk'));
  if (produk.some(p => p.ada && p.qty === '')) return toast('Isi qty untuk produk yang dicentang.');
  const belum = produk.find(p => [p.wobbler, p.pricetag, p.leader, p.testerStat, p.dekat].includes(null));
  if (belum) return toast('Lengkapi cek ' + namaSku(belum.kode) + '.');
  produk.forEach(p => p.qty = Math.max(0, parseInt(p.qty, 10) || 0));
  const khusus = bacaCekIsi($('khusus'));
  const kurang = khusus.find(c => !c.jawab);
  if (kurang) return toast('Lengkapi cek ' + kurang.label + '.');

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
      const temuan = temuanDari(produk).concat(temuanCek(khusus));
      const cek = produk.filter(p => p.promo || p.harga).map(p => ({ kode: p.kode, harga: p.promo || p.harga, ...cekHarga(master.harga, o.partner, p.kode, p.promo || p.harga, date, master.batas ?? 10) }));
      cek.filter(c => c.status === 'Kemahalan' || c.status === 'Terlalu murah').forEach(c => temuan.push(`Harga ${namaSku(c.kode)} ${c.status.toLowerCase()} (${rp(c.harga)}, campaign ${rp(c.acuan)})`));
      const cekTeks = cek.map(c => c.kode + ': ' + c.status).join('; ');
      const catatan = catatanLengkap(temuan, produk, $('catatan').value);
      const stok = produk.filter(p => p.ada).map(p => p.kode + '-' + p.qty).join(' ') || 'Kosong';
      // RAW: teks tidak pernah dibaca sebagai rumus
      await api(SHEETS() + 'Visits!A1:append?valueInputOption=RAW', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [[visitId, now, date, me.email, me.name || me.email, o.partner, o.outlet, o.area,
          ringkas(produk, 'wobbler'), ringkas(produk, 'dekat'), $('posisi').value, ringkas(produk, 'pricetag'), stok, catatan, $('followup').value,
          urls.join('\n'), JSON.stringify(produk), ringkas(produk, 'leader'),
          [...document.querySelectorAll('#komp input:checked')].map(c => c.value).join(', '), $('kompNote').value, '', '', '', harga, kompUrl, temuan.join('; '), $('infoToko').checked ? 'Ya' : 'Tidak', '', '', '', cekTeks, '', teksCek(khusus)]] })
      });
    }
    if (master.last) { master.last = Object.assign(master.last, terakhirPerToko(await read('Visits!A2:AD').catch(() => []))); keep(); }
    uploaded = {}; resetForm(); infoToko(); scrollTo(0, 0); toast('Tersimpan ke Google Sheet dan Drive.');
  } catch (e) { fail(e); }
  $('btnSave').disabled = false; $('btnSave').textContent = 'Simpan kunjungan';
};

// Tab Rencana: jadwal yang sudah disetujui di Sheet dan kunjungan terakhir
const tglPanjang = t => new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(t + 'T00:00:00Z'));
const tombolToko = (o, info, kelas) => `<button type="button" class="toko ${kelas || ''}" data-o="${esc(o)}"><span>${esc(o)}</span><small>${esc(info)}</small></button>`;
// Tampilkan n pertama, sisanya dilipat
const lipatSisa = (list, n) => list.slice(0, n).join('') + (list.length > n ? `<details class="sisa"><summary>Lihat ${list.length - n} lagi</summary>${list.slice(n).join('')}</details>` : '');
// Rencana dipisah per PIC: nama di kolom PIC dicocokkan ke akun yang login lewat tab Profil (email | nama).
// Boleh ditulis "Haikal", "Andre", atau "Haikal, Andre". PIC kosong / tidak dikenal tampil ke semua orang.
function punyaRencana(pic, profil) {
  const depan = n => String(n || '').trim().toLowerCase().split(/[^a-z0-9]+/)[0];
  const nama = String(pic || '').split(/[,&\/+]|\bdan\b/i).map(depan).filter(Boolean);
  const dikenal = profil.map(p => depan(p[1])).filter(Boolean);
  const saya = profil.filter(p => String(p[0] || '').trim().toLowerCase() === me.email.toLowerCase()).map(p => depan(p[1])).filter(Boolean);
  if (!saya.length || !nama.some(n => dikenal.includes(n))) return true;
  return nama.some(n => saya.includes(n));
}
function susunRencana(rencana, visits, outlets, profil = []) {
  const hari = hariIni(), per = {}, mati = new Set(outlets.filter(r => !masihAktif(r)).map(r => r[1]));
  outlets = outlets.filter(masihAktif);
  let tunggu = 0;
  rencana.filter(r => r[1] && r[0] >= hari && !mati.has(r[1])).forEach(r => {
    if (r[9] === 'Menunggu approve') tunggu++;
    if (r[9] === 'Rencana' || r[9] === 'Selesai') (per[r[0]] = per[r[0]] || []).push({ outlet: r[1], pic: r[2] || '', urut: Number(r[10]) || 999, selesai: r[9] === 'Selesai' });
  });
  const tanggal = Object.keys(per).sort();
  tanggal.forEach(t => per[t].sort((a, b) => a.urut - b.urut));
  const baris = (x, i, daftar) => `<div class="baris" data-o="${esc(x.outlet)}" data-p="${esc(x.pic)}">
    <span class="pegang" aria-label="Geser urutan">☰</span><span class="no">${i + 1}</span>
    <button type="button" class="toko ${x.selesai ? 'selesai' : ''}" data-o="${esc(x.outlet)}"><span>${esc(x.outlet)}</span><small>${esc(x.selesai ? '✓' : x.pic)}</small></button></div>`;
  const kartu = (t, daftar, buka) => `<details class="card hari" data-t="${t}"${buka ? ' open' : ''}>
    <summary>${t === hari ? 'Hari ini' : esc(tglPanjang(t))}<small>${daftar.length} toko</small></summary>
    <div class="urut">${daftar.map(baris).join('')}</div></details>`;
  const kelompok = (milikSaya, bukaPertama) => tanggal.map(t => [t, per[t].filter(x => punyaRencana(x.pic, profil) === milikSaya)])
    .filter(x => x[1].length).map((x, i) => kartu(x[0], x[1], bukaPertama && !i)).join('');
  const saya = kelompok(true, true), lain = kelompok(false, false);
  // Jadwal 7 hari terakhir: yang sudah dikunjungi dicoret, yang belum masih bisa disusulkan
  const lalu7 = {};
  rencana.filter(r => r[1] && r[0] < hari && umur(r[0]) <= 7 && !mati.has(r[1]) && ['Selesai', 'Terlewat', 'Batal'].includes(r[9])).forEach(r => {
    const selesai = r[9] === 'Selesai' || visits.some(v => v[0] && v[6] === r[1] && v[2] >= r[0]);
    (lalu7[r[0]] = lalu7[r[0]] || []).push({ outlet: r[1], pic: r[2] || '', selesai, batal: !selesai && r[9] === 'Batal', urut: Number(r[10]) || 999 });
  });
  const lewat = milikSaya => Object.keys(lalu7).sort().reverse().map(t => {
    const l = lalu7[t].filter(x => punyaRencana(x.pic, profil) === milikSaya).sort((a, b) => a.selesai - b.selesai || a.urut - b.urut);
    if (!l.length) return '';
    const sudah = l.filter(x => x.selesai).length, belum = l.filter(x => !x.selesai && !x.batal).length;
    return `<details class="card hari"><summary>${esc(tglPanjang(t))}<small>${sudah} dari ${l.length} dikunjungi${belum ? ', ' + belum + ' terlewat' : ''}</small></summary>
      ${l.map(x => tombolToko(x.outlet, x.selesai ? '✓' : x.batal ? 'batal' : 'belum · ' + x.pic, x.selesai ? 'selesai' : '')).join('')}</details>`;
  }).join('');
  const lewatSaya = lewat(true), lewatLain = lewat(false);
  const jadwal = saya + (lewatSaya ? '<p class="grp">7 hari terakhir</p>' + lewatSaya : '')
    + (lain + lewatLain ? `<details class="sisa"><summary>Rencana tim lain</summary>${lain}${lewatLain ? '<p class="grp">7 hari terakhir</p>' + lewatLain : ''}</details>` : '');
  const baru = visits.filter(r => r[0] && r[6] && umur(r[2]) >= 0 && umur(r[2]) < 7).sort((a, b) => String(b[1]).localeCompare(String(a[1])));
  const lama = outlets.filter(r => r[1] && (r[4] === 'A' || r[4] === 'B') && r[7]).sort((a, b) => a[7].localeCompare(b[7])).slice(0, 5);
  return (jadwal || '<div class="card">Belum ada rencana yang disetujui. Susun di tab Rencana pada Google Sheet.</div>')
    + (tunggu ? `<div class="card">${tunggu} toko masih menunggu persetujuan.</div>` : '')
    + `<div class="card"><h3>Kunjungan 7 hari terakhir</h3>${lipatSisa(baru.map(r => `<div class="item"><b>${esc(r[6])}</b> <small>${esc(lalu({ tanggal: r[2] }))} · ${esc(r[4])}</small>
      ${kotakTemuan(r[25])}
      ${String(r[15] || '').split('\n').map((u, i) => /^https:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">Foto ${i + 1}</a> ` : '').join('')}</div>`), 3) || 'Belum ada.'}</div>`
    + `<div class="card"><h3>Paling lama belum didatangi</h3>${lama.map(r => tombolToko(r[1], lalu({ tanggal: r[7] }))).join('') || 'Belum ada data.'}</div>`;
}
async function rencana() {
  const login = signIn();
  show('plan');
  $('out').innerHTML = '<div class="card">Memuat...</div>';
  try {
    await login;
    const [r, v, o, p] = await Promise.all([read('Rencana!A2:K'), read('Visits!A2:AD'), read('Outlet!A2:I'), read('Profil!A2:B').catch(() => [])]);
    $('out').innerHTML = susunRencana(r, v, o, p);
  } catch (e) { $('out').innerHTML = ''; fail(e); }
}
// Geser urutan toko lewat pegangan. Baris lain yang dipindah, supaya sentuhan jari tidak putus.
let antre = Promise.resolve();
function nomori(daftar) {
  [...daftar.children].forEach((x, i) => { x.querySelector('.no').textContent = i + 1; });
}
$('out').onpointerdown = e => {
  const pegang = e.target.closest('.pegang'); if (!pegang) return;
  e.preventDefault();
  const baris = pegang.parentNode, daftar = baris.parentNode, awal = [...daftar.children];
  const tengah = x => { const k = x.getBoundingClientRect(); return k.top + k.height / 2; };
  const gerak = ev => {
    while (baris.previousElementSibling && ev.clientY < tengah(baris.previousElementSibling)) daftar.insertBefore(baris.previousElementSibling, baris.nextSibling);
    while (baris.nextElementSibling && ev.clientY > tengah(baris.nextElementSibling)) daftar.insertBefore(baris.nextElementSibling, baris);
    if (ev.clientY > innerHeight - 130) scrollBy(0, 12); else if (ev.clientY < 70) scrollBy(0, -12);
  };
  const lepas = () => {
    removeEventListener('pointermove', gerak); removeEventListener('pointerup', lepas); removeEventListener('pointercancel', lepas);
    baris.classList.remove('digeser');
    nomori(daftar);
    if ([...daftar.children].some((x, i) => x !== awal[i])) simpanUrutan(daftar);
  };
  baris.classList.add('digeser');
  addEventListener('pointermove', gerak); addEventListener('pointerup', lepas); addEventListener('pointercancel', lepas);
};
// Baca ulang tab Rencana sebelum menulis, karena nomor baris di Sheet bisa sudah bergeser.
function simpanUrutan(daftar) {
  const login = signIn(), tanggal = daftar.parentNode.dataset.t;
  const susunan = [...daftar.children].map(x => [x.dataset.o, x.dataset.p]);
  antre = antre.then(async () => {
    await login;
    const rows = await read('Rencana!A2:K'), dipakai = new Set(), data = [];
    susunan.forEach(([o, p], n) => {
      const i = rows.findIndex((r, i) => !dipakai.has(i) && r[0] === tanggal && r[1] === o && (r[2] || '') === p);
      if (i < 0) throw new Error('Rencana berubah di Sheet. Buka tab Rencana lagi.');
      dipakai.add(i); data.push({ range: 'Rencana!K' + (i + 2), values: [[n + 1]] });
    });
    await api(SHEETS().replace(/\/$/, '') + ':batchUpdate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    toast('Urutan tersimpan');
  }).catch(e => { fail(e); toast('Urutan belum tersimpan. ' + (e.message || '')); });
}
// Ketuk toko di rencana = buka form dengan toko sudah terpilih
$('out').onclick = e => {
  const b = e.target.closest('button[data-o]'); if (!b) return;
  const o = master.outlets.find(x => x.outlet === b.dataset.o);
  if (!o) return toast('Toko tidak ada di daftar outlet.');
  otomatis = true;
  $('partner').value = o.partner; $('outlet').value = $('q').value = o.outlet; $('hasil').innerHTML = '';
  show('form'); infoToko(); scrollTo(0, 0);
};
$('tabPlan').onclick = rencana;
$('tabForm').onclick = () => show('form');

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
  $('hasil').innerHTML = list.slice(0, 30).map(o => `<button type="button" data-o="${esc(o.outlet)}">${esc(o.outlet)}<small>${esc([o.area, master.last && lalu(master.last[o.outlet])].filter(Boolean).join(' · '))}</small>${kotakTemuan(((master.last || {})[o.outlet] || {}).temuan)}</button>`).join('')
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
// Temuan ditampilkan sebagai kotak per produk. Merah = tidak ada / habis, kuning = menipis
function kotakTemuan(teks) {
  const nama = k => master ? namaSku(k.trim()) : k.trim(), per = new Map(), umum = [];
  const chip = (t, w) => `<span class="chip ${w}">${w === 'merah' ? '✕ ' : ''}${esc(t)}</span>`;
  const taruh = (sku, t, w) => { const n = nama(sku); if (!per.has(n)) per.set(n, []); per.get(n).push(chip(t, w)); };
  const jenis = { 'Wobbler tidak ada': ['Wobbler', 'merah'], 'Price tag tidak ada': ['Price tag', 'merah'], 'Tester tidak ada': ['Tester', 'merah'],
    'Tester mau habis': ['Tester mau habis', 'kuning'], 'Tester tidak di sebelah produk': ['Tester jauh dari produk', 'merah'],
    'Tidak sebelah brand leader': ['Sebelah brand leader', 'merah'], 'Tidak sebelah Batiste': ['Sebelah Batiste', 'merah'] };
  String(teks || '').split('; ').filter(Boolean).forEach(t => {
    let m;
    const i = t.indexOf(': '), j = jenis[i < 0 ? t : t.slice(0, i)];
    if (j) { if (i < 0) umum.push(chip(j[0], j[1])); else t.slice(i + 2).split(', ').forEach(k => taruh(k, j[0], j[1])); }
    else if ((m = t.match(/^Stok (.+) tinggal (\d+)$/))) taruh(m[1], 'Stok ' + m[2], 'kuning');
    else if ((m = t.match(/^Stok (.+) habis$/))) taruh(m[1], 'Stok habis', 'merah');
    else if ((m = t.match(/^Harga (.+) (kemahalan|terlalu murah) \((.+)\)$/))) taruh(m[1], 'Harga ' + m[2] + ' ' + m[3].split(', ')[0], m[2] === 'kemahalan' ? 'merah' : 'kuning');
    else if ((m = t.match(/^(.+): Tidak$/))) umum.push(chip(m[1], 'merah'));
    else umum.push(chip(t === 'Produk kepisah' ? 'Produk kepisah' : t, 'merah'));
  });
  if (!per.size && !umum.length) return '';
  return `<div class="temuan">${[...per].map(([n, c]) => `<div><b>${esc(n)}</b>${c.join('')}</div>`).join('')}${umum.length ? `<div>${umum.join('')}</div>` : ''}</div>`;
}

// Temuan yang perlu dibereskan, dihitung dari isian kunjungan
function temuanDari(produk) {
  const t = [], sku = (k, v, teks) => { const l = produk.filter(p => p[k] === v).map(p => namaSku(p.kode)); if (l.length) t.push(teks + ': ' + l.join(', ')); };
  sku('wobbler', 'Tidak', 'Wobbler tidak ada');
  sku('pricetag', 'Tidak', 'Price tag tidak ada');
  sku('leader', 'Tidak', 'Tidak sebelah brand leader');
  sku('testerStat', 'Mau habis', 'Tester mau habis');
  sku('testerStat', 'Tidak', 'Tester tidak ada');
  sku('dekat', 'Tidak', 'Tester tidak di sebelah produk');
  produk.filter(p => p.ada && p.qty <= 2).forEach(p => t.push(p.qty ? 'Stok ' + namaSku(p.kode) + ' tinggal ' + p.qty : 'Stok ' + namaSku(p.kode) + ' habis'));
  if (!produk.some(p => p.ada && p.qty > 0)) t.push('Semua produk kosong');
  return t;
}
function catatanLengkap(temuan, produk, catatan) {
  const t = temuan.slice(), kosong = produk.filter(p => !p.ada).map(p => namaSku(p.kode));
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
  if (master) { tandaiHarga(); aturSoal(); }
  if (typeof tampilPinjam === 'function') tampilPinjam();
  const o = $('outlet').value, v = master && master.last && master.last[o];
  if (!o || !master.last) { $('terakhir').innerHTML = ''; return; }
  if (!v) { $('terakhir').innerHTML = '<div class="sebelum">Belum pernah dikunjungi</div>'; return; }
  const baris = (judul, isi, kelas) => isi ? `<div class="${kelas || ''}"><b>${judul}:</b> ${esc(isi)}</div>` : '';
  $('terakhir').innerHTML = `<div class="sebelum"><div>Terakhir dikunjungi ${esc(lalu(v))} (${esc(v.tanggal)}) oleh ${esc(v.pic)}</div>
    ${kotakTemuan(v.temuan)}${baris('Catatan', String(v.catatan || '').replace(/^Temuan: .*\n?/, ''))}${baris('Follow up', v.followup)}
    ${v.status === 'Done' ? baris('Sudah difollow up', v.hasil || 'selesai') : ''}
    ${v.buka ? `<div class="warn"><b>${v.buka} follow up belum selesai</b>, cek tab Follow Up</div>` : ''}</div>`;
}
// Tab Follow Up: rencana hari ini di atas, sisanya dilipat per tanggal. Semua bisa diubah di lapangan
const fuFoto = {};
const siapa = () => me.name || me.email;
function kartuFu(r, mode) {
  const beres = !belumBeres(r);
  return `<div class="card" data-id="${esc(r[0])}">
    <h3>${esc(r[6])}</h3><small>${esc(r[2])} · ${esc(r[4])}${r[31] ? ' · diubah' : ''}</small>
    ${kotakTemuan(r[25])}${r[14] ? `<div><b>Follow up:</b> ${esc(r[14])}</div>` : ''}
    ${r[27] ? `<div><b>Hasil:</b> ${esc(r[27])}</div>` : ''}
    ${!beres ? `<details class="isi"><summary>Isi hasil follow up</summary>
      <label>Hasil follow up<textarea class="hasilFu" rows="2" placeholder="cth: wobbler sudah dipasang"></textarea></label>
      <label class="komp"><input type="checkbox" class="infoFu"${r[26] === 'Ya' ? ' checked' : ''}> Sudah diinfokan ke tim toko</label>
      <label>Foto bukti (opsional)<input type="file" class="fotoFu" accept="image/*"></label>
      <button type="button" class="primary selesaiFu">Sudah difollow up</button></details>` : ''}
    <button type="button" class="kecil ubah">Ubah data</button><div class="edit"></div></div>`;
}
function susunFu(rows, rencanaHari) {
  const urut = rows.filter(r => r[0] && r[6]).sort((a, b) => String(b[1] || b[2]).localeCompare(String(a[1] || a[2])));
  const hari = hariIni(), buka = urut.filter(belumBeres), atas = buka.filter(r => rencanaHari.has(r[6])), sisa = buka.filter(r => !rencanaHari.has(r[6]));
  const tanggal = [...new Set(sisa.map(r => r[2]))].sort().reverse();
  const lipat = (judul, list, terbuka) => `<details class="tgl"${terbuka ? ' open' : ''}><summary>${esc(judul)} (${list.length})</summary>${list.map(r => kartuFu(r)).join('')}</details>`;
  const hariItu = urut.filter(r => r[2] === hari && !buka.includes(r));
  const selesai = urut.filter(r => r[22] === 'Done' && r[2] !== hari && umur(r[2]) <= 30);
  return (atas.length ? '<p class="grp">Rencana hari ini</p>' + atas.map(r => kartuFu(r)).join('') : '')
    + (buka.length ? tanggal.map((t, i) => lipat(tglPanjang(t), sisa.filter(r => r[2] === t), !atas.length && !i)).join('') : '<div class="card">Tidak ada follow up yang belum selesai.</div>')
    + (hariItu.length ? lipat('Kunjungan lain hari ini', hariItu) : '')
    + (selesai.length ? lipat('Sudah selesai, 30 hari terakhir', selesai) : '');
}
async function followUp() {
  const login = signIn();
  show('fu');
  $('fuList').innerHTML = '<div class="card">Memuat...</div>';
  try {
    await login;
    const [rows, ren] = await Promise.all([read('Visits!A2:AG'), read('Rencana!A2:K').catch(() => [])]);
    const rencanaHari = new Set(ren.filter(r => r[0] === hariIni() && (r[9] === 'Rencana' || r[9] === 'Selesai')).map(r => r[1]));
    $('fuList').innerHTML = susunFu(rows, rencanaHari);
    $('fuList').querySelectorAll('.card[data-id]').forEach(el => {
      const id = el.dataset.id, r = rows.find(x => x[0] === id);
      delete fuFoto[id];
      const foto = el.querySelector('.fotoFu');
      if (foto) foto.onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        try { fuFoto[id] = await shrink(f); } catch (err) { fail(err); }
      };
      const sel = el.querySelector('.selesaiFu');
      if (sel) sel.onclick = () => selesaiFu(el, id);
      el.querySelector('.ubah').onclick = () => bukaUbah(el, r);
    });
  } catch (e) { $('fuList').innerHTML = ''; fail(e); }
}
async function tulis(data) {
  await api(SHEETS().replace(/\/values\/$/, '/values:batchUpdate'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valueInputOption: 'RAW', data }) });
}
async function selesaiFu(el, id) {
  const hasil = el.querySelector('.hasilFu').value.trim(), btn = el.querySelector('.selesaiFu');
  if (!hasil) return toast('Isi hasil follow up dulu.');
  const login = signIn();
  btn.disabled = true; btn.textContent = 'Menyimpan...';
  try {
    await login;
    const rows = await read('Visits!A1:AD'), i = rows.findIndex(r => r[0] === id);
    if (i < 0) throw new Error('Data kunjungannya sudah tidak ada di Sheet.');
    const n = i + 1, today = hariIni();
    const foto = fuFoto[id] ? await upload(fuFoto[id], `${today.slice(2).replace(/-/g, '')}_${String(rows[i][6]).replace(/[^\w \-]/g, '')}_followup.jpg`, await monthFolder(today.slice(0, 7))) : '';
    await tulis([
      { range: 'Visits!U' + n, values: [[rows[i][20] || siapa()]] },
      { range: 'Visits!W' + n, values: [['Done']] },
      { range: `Visits!AA${n}:AD${n}`, values: [[el.querySelector('.infoFu').checked ? 'Ya' : 'Tidak', hasil, today + ' · ' + siapa(), foto]] }
    ]);
    delete fuFoto[id]; toast('Follow up tersimpan di Google Sheet.');
    loadMaster().then(() => { keep(); infoToko(); }).catch(() => {});
    await followUp();
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = 'Sudah difollow up'; }
}
const bacaJson = v => { try { const l = JSON.parse(v); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
function bukaUbah(el, r) {
  const wadah = el.querySelector('.edit');
  if (wadah.innerHTML) { wadah.innerHTML = ''; return; }
  const lama = bacaJson(r[16]), o = master.outlets.find(x => x.outlet === r[6] && x.partner === r[5]);
  // Cek khusus: yang berlaku sekarang, ditambah yang sudah pernah diisi di kunjungan ini
  const isian = {};
  String(r[32] || '').split('; ').filter(Boolean).forEach(x => { const i = x.lastIndexOf(': '); isian[x.slice(0, i)] = x.slice(i + 2); });
  const butir = (o ? cekUntuk(o) : []).flatMap(butirCek);
  Object.keys(isian).filter(l => !butir.some(b => b.label === l)).forEach(l => butir.push({ nama: l, sku: '', label: l, jenis: /^(Ya|Tidak)$/.test(isian[l]) ? 'ya' : 'teks' }));
  wadah.innerHTML = `${lama.length ? '<div class="eprod">' + master.produk.map(p => htmlProduk(p)).join('') + '</div>' : ''}
    <div class="ecek">${htmlCek(butir)}</div>
    <label>Follow up<input class="efu"></label><label>Catatan<textarea class="ecat" rows="2"></textarea></label>
    ${r[22] === 'Done' ? '<label>Hasil follow up<textarea class="ehasil" rows="2"></textarea></label>' : ''}
    <button type="button" class="primary simpanUbah">Simpan perubahan</button>`;
  const prod = wadah.querySelector('.eprod');
  if (prod) {
    prod.querySelectorAll('.prod').forEach(d => {
      const p = lama.find(x => x.kode === d.dataset.kode); if (!p) return;
      d.querySelector('.ada').checked = !!p.ada; d.querySelector('.qty').value = p.ada ? p.qty : '';
      d.querySelectorAll('.soal').forEach(s => s.querySelectorAll('button').forEach(b => nyala(b, b.textContent === (s.dataset.s === 'tester' ? p.testerStat || (p.tester ? 'Ada' : '') : p[s.dataset.s]))));
      pasangAda(d.querySelector('.ada'));
    });
    prod.querySelectorAll('.ada').forEach(c => c.onchange = () => pasangAda(c));
    pasangPilihan(prod); aturBoleh(prod, o);
  }
  const ecek = wadah.querySelector('.ecek');
  pasangPilihan(ecek);
  ecek.querySelectorAll('.khusus').forEach(k => {
    const v = isian[k.dataset.label] || '';
    if (k.dataset.jenis === 'ya') k.querySelectorAll('button').forEach(b => nyala(b, b.textContent === v));
    else k.querySelector('input').value = v;
  });
  wadah.querySelector('.efu').value = r[14] || '';
  wadah.querySelector('.ecat').value = catatanSaja(r[13]);
  if (wadah.querySelector('.ehasil')) wadah.querySelector('.ehasil').value = r[27] || '';
  // Keadaan awal, untuk tahu apa yang benar-benar diubah
  const awal = { produk: prod ? JSON.stringify(bacaProduk(prod)) : '', cek: JSON.stringify(bacaCekIsi(ecek)), catatan: wadah.querySelector('.ecat').value };
  wadah.querySelector('.simpanUbah').onclick = () => simpanUbah(el, r, awal);
}
const catatanSaja = v => String(v || '').replace(/^Temuan: .*\n?/, '');
async function simpanUbah(el, r, awal) {
  const q = c => el.querySelector(c), prod = q('.eprod'), btn = q('.simpanUbah');
  const produk = prod ? bacaProduk(prod) : null, khusus = bacaCekIsi(q('.ecek'));
  const ubahProduk = !!prod && JSON.stringify(produk) !== awal.produk, ubahCek = JSON.stringify(khusus) !== awal.cek;
  if (ubahProduk && produk.some(p => p.ada && p.qty === '')) return toast('Isi qty untuk produk yang dicentang.');
  if (ubahProduk) produk.forEach(p => { p.qty = Math.max(0, parseInt(p.qty, 10) || 0); ['wobbler', 'pricetag', 'leader', 'testerStat', 'dekat'].forEach(k => p[k] = p[k] || ''); });
  const fu = q('.efu').value.trim(), cat = q('.ecat').value.trim(), hasil = q('.ehasil') ? q('.ehasil').value.trim() : null;
  const login = signIn();
  btn.disabled = true; btn.textContent = 'Menyimpan...';
  try {
    await login;
    const rows = await read('Visits!A1:AG'), i = rows.findIndex(x => x[0] === r[0]);
    if (i < 0) throw new Error('Data kunjungannya sudah tidak ada di Sheet.');
    const n = i + 1, kini = rows[i], v = k => kini[k] === undefined ? '' : kini[k];
    const data = [], apa = [], set = (kol, nilai) => data.push({ range: `Visits!${kol}${n}`, values: [[nilai]] });
    let temuan = String(v(25)).split('; ').filter(Boolean);
    if (ubahProduk) {
      const lama = bacaJson(v(16));
      produk.forEach(p => { const x = lama.find(y => y.kode === p.kode); if (x && p.ada) { p.harga = x.harga || ''; p.promo = x.promo || ''; } });
      // Data lama belum punya jawaban per SKU: nilai dan temuan lama dipertahankan sampai ada jawaban baru
      const w = ringkas(produk, 'wobbler'), pt = ringkas(produk, 'pricetag'), ld = ringkas(produk, 'leader'), dk = ringkas(produk, 'dekat');
      const simpan = t => /^Harga /.test(t) || (t === 'Produk kepisah' && !dk) || (t === 'Wobbler tidak ada' && !w) || (t === 'Price tag tidak ada' && !pt) || (t === 'Tidak sebelah Batiste' && !ld);
      const produkIni = /^(Wobbler tidak ada|Price tag tidak ada|Tidak sebelah|Tester |Stok |Semua produk kosong|Produk kepisah|Harga )/;
      temuan = temuanDari(produk).concat(temuan.filter(t => simpan(t) || !produkIni.test(t)));
      set('I', w || v(8)); set('J', dk || v(9)); set('L', pt || v(11)); set('R', ld || v(17));
      set('M', produk.filter(p => p.ada).map(p => p.kode + '-' + p.qty).join(' ') || 'Kosong');
      set('Q', JSON.stringify(produk)); apa.push('produk (stok lama ' + v(12) + ')');
    }
    if (ubahCek) {
      const label = khusus.map(c => c.label);
      temuan = temuan.filter(t => !label.some(l => t === l + ': Tidak')).concat(temuanCek(khusus));
      set('AG', teksCek(khusus)); apa.push('cek khusus');
    }
    temuan = [...new Set(temuan)];
    if (ubahProduk || ubahCek) set('Z', temuan.join('; '));
    if (ubahProduk || ubahCek || cat !== awal.catatan.trim()) {
      set('N', [temuan.length ? 'Temuan: ' + temuan.join('; ') : '', cat].filter(Boolean).join('\n'));
      if (cat !== awal.catatan.trim()) apa.push('catatan');
    }
    if (fu !== String(v(14)).trim()) { set('O', fu); apa.push('follow up (lama: ' + (v(14) || '-') + ')'); }
    if (hasil !== null && hasil !== String(v(27)).trim()) { set('AB', hasil); apa.push('hasil (lama: ' + (v(27) || '-') + ')'); }
    if (!apa.length) { q('.edit').innerHTML = ''; return toast('Tidak ada yang diubah.'); }
    set('AF', [v(31), wib().slice(0, 16) + ' ' + siapa() + ': ' + apa.join(', ')].filter(Boolean).join('; '));
    await tulis(data);
    toast('Perubahan tersimpan.');
    loadMaster().then(() => { keep(); infoToko(); }).catch(() => {});
    await followUp();
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = 'Simpan perubahan'; }
}
$('tabFu').onclick = followUp;
