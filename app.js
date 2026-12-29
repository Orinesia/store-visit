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
  const [o, p, k] = await Promise.all([read('Outlet!A2:I'), read('Produk!A2:B'), read('Kompetitor!A2:A')]);
  master = {
    komp: k.map(r => r[0]).filter(Boolean),
    outlets: o.filter(r => r[1] && masihAktif(r)).map(r => ({ partner: r[0], outlet: r[1], area: r[2] || '' })),
    produk: p.filter(r => r[0]).map(r => ({ kode: r[0], nama: r[1] || r[0] })),
    last: terakhirPerToko(await read('Visits!A2:AD')), v: 2,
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
  document.querySelectorAll('.prod').forEach(d => {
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
function resetForm() {
  photos = []; pick = {}; visitId = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  ['q','outlet','posisi','kompNote','catatan','followup','file'].forEach(i => $(i).value = '');
  $('infoToko').checked = false;
  segments(); thumbs(); kfoto = ''; $('fileKomp').value = ''; thumbKomp();
  $('produk').innerHTML = master.produk.map(p => `<div class="prod" data-kode="${esc(p.kode)}">
    <div class="row"><input type="checkbox" class="ada" aria-label="${esc(p.nama)} tersedia"><span>${esc(p.nama)} (${esc(p.kode)})</span>
    <input type="number" class="qty" min="0" inputmode="numeric" placeholder="Qty" disabled></div>
    <div class="harga"><input type="number" class="hrg" min="0" inputmode="numeric" placeholder="Harga tercantum" aria-label="Harga tercantum ${esc(p.kode)}" disabled><input type="number" class="prm" min="0" inputmode="numeric" placeholder="Harga promo" aria-label="Harga promo ${esc(p.kode)}" disabled></div>
    <div class="cek" aria-live="polite"></div>
    <label class="tester"><input type="checkbox" class="tst"> Tester ada</label></div>`).join('');
  $('komp').innerHTML = master.komp.map(k => `<label class="komp"><input type="checkbox" value="${esc(k)}"> ${esc(k)}</label>`).join('');
  document.querySelectorAll('.ada').forEach(c => c.onchange = () => { c.closest('.prod').querySelectorAll('.qty,.hrg,.prm').forEach(i => i.disabled = !c.checked); tandaiHarga(); });
  document.querySelectorAll('.hrg,.prm').forEach(i => i.oninput = tandaiHarga);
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
      const cek = produk.filter(p => p.promo || p.harga).map(p => ({ kode: p.kode, harga: p.promo || p.harga, ...cekHarga(master.harga, o.partner, p.kode, p.promo || p.harga, date, master.batas ?? 10) }));
      cek.filter(c => c.status === 'Kemahalan' || c.status === 'Terlalu murah').forEach(c => temuan.push(`Harga ${c.kode} ${c.status.toLowerCase()} (${rp(c.harga)}, campaign ${rp(c.acuan)})`));
      const cekTeks = cek.map(c => c.kode + ': ' + c.status).join('; ');
      const catatan = catatanLengkap(temuan, produk, $('catatan').value);
      const stok = produk.filter(p => p.ada).map(p => p.kode + '-' + p.qty).join(' ') || 'Kosong';
      // RAW: teks tidak pernah dibaca sebagai rumus
      await api(SHEETS() + 'Visits!A1:append?valueInputOption=RAW', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [[visitId, now, date, me.email, me.name || me.email, o.partner, o.outlet, o.area,
          pick.wobbler, pick.susunan, $('posisi').value, pick.pricetag, stok, catatan, $('followup').value,
          urls.join('\n'), JSON.stringify(produk), pick.batiste,
          [...document.querySelectorAll('#komp input:checked')].map(c => c.value).join(', '), $('kompNote').value, '', '', '', harga, kompUrl, temuan.join('; '), $('infoToko').checked ? 'Ya' : 'Tidak', '', '', '', cekTeks]] })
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
// Perkiraan waktu antar toko dari titik lokasi: jarak lurus x 1,4, rata-rata 22 km/jam, tanpa data macet.
function antar(a, b) {
  if (!a || !b) return null;
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  const lurus = 12742 * Math.asin(Math.sqrt(h));
  if (lurus < 0.35) return { menit: 0, km: 0 };
  return { menit: Math.max(5, Math.round(lurus * 1.4 / 22 * 12) * 5), km: Math.max(1, Math.round(lurus * 1.4)) };
}
const teksAntar = x => !x ? '' : x.menit ? `± ${x.menit} mnt · ${x.km} km dari atas` : 'satu lokasi dengan atas';
const teksTotal = (jumlah, legs) => {
  const ada = legs.filter(Boolean), m = ada.reduce((n, x) => n + x.menit, 0);
  return `${jumlah} toko` + (m ? ` · ± ${m >= 60 ? Math.floor(m / 60) + ' j ' : ''}${m % 60} mnt jalan${ada.length < jumlah - 1 ? ' (belum semua)' : ''}` : '');
};
const angkaTitik = v => Number(String(v == null ? '' : v).replace(',', '.')) || 0;

function susunRencana(rencana, visits, outlets, profil = []) {
  const hari = hariIni(), per = {}, titik = {}, mati = new Set();
  outlets.forEach(r => {
    if (!masihAktif(r)) mati.add(r[1]);
    else if (angkaTitik(r[9]) && angkaTitik(r[10])) titik[r[1]] = [angkaTitik(r[9]), angkaTitik(r[10])];
  });
  outlets = outlets.filter(masihAktif);
  let tunggu = 0;
  rencana.filter(r => r[1] && r[0] >= hari && !mati.has(r[1])).forEach(r => {
    if (r[9] === 'Menunggu approve') tunggu++;
    if (r[9] === 'Rencana' || r[9] === 'Selesai') (per[r[0]] = per[r[0]] || []).push({ outlet: r[1], pic: r[2] || '', urut: Number(r[10]) || 999, selesai: r[9] === 'Selesai' });
  });
  const tanggal = Object.keys(per).sort();
  tanggal.forEach(t => per[t].sort((a, b) => a.urut - b.urut));
  const baris = (x, i, daftar) => `<div class="baris" data-o="${esc(x.outlet)}" data-p="${esc(x.pic)}" data-titik="${titik[x.outlet] || ''}">
    <span class="pegang" aria-label="Geser urutan">☰</span><span class="no">${i + 1}</span>
    <button type="button" class="toko ${x.selesai ? 'selesai' : ''}" data-o="${esc(x.outlet)}"><span>${esc(x.outlet)}<i>${esc(i ? teksAntar(antar(titik[daftar[i - 1].outlet], titik[x.outlet])) : '')}</i></span><small>${esc(x.selesai ? '✓' : x.pic)}</small></button></div>`;
  const kartu = (t, daftar, buka) => `<details class="card hari" data-t="${t}"${buka ? ' open' : ''}>
    <summary>${t === hari ? 'Hari ini' : esc(tglPanjang(t))}<small>${esc(teksTotal(daftar.length, daftar.slice(1).map((x, i) => antar(titik[daftar[i].outlet], titik[x.outlet]))))}</small></summary>
    <div class="urut">${daftar.map(baris).join('')}</div></details>`;
  const kelompok = (milikSaya, bukaPertama) => tanggal.map(t => [t, per[t].filter(x => punyaRencana(x.pic, profil) === milikSaya)])
    .filter(x => x[1].length).map((x, i) => kartu(x[0], x[1], bukaPertama && !i)).join('');
  const saya = kelompok(true, true), lain = kelompok(false, false);
  const jadwal = saya + (lain ? `<details class="sisa"><summary>Rencana tim lain</summary>${lain}</details>` : '');
  const baru = visits.filter(r => r[0] && r[6] && umur(r[2]) >= 0 && umur(r[2]) < 7).sort((a, b) => String(b[1]).localeCompare(String(a[1])));
  const lama = outlets.filter(r => r[1] && (r[4] === 'A' || r[4] === 'B') && r[7]).sort((a, b) => a[7].localeCompare(b[7])).slice(0, 5);
  return (jadwal || '<div class="card">Belum ada rencana yang disetujui. Susun di tab Rencana pada Google Sheet.</div>')
    + (tunggu ? `<div class="card">${tunggu} toko masih menunggu persetujuan.</div>` : '')
    + `<div class="card"><h3>Kunjungan 7 hari terakhir</h3>${lipatSisa(baru.map(r => `<div class="item"><b>${esc(r[6])}</b> <small>${esc(lalu({ tanggal: r[2] }))} · ${esc(r[4])}</small>
      ${r[25] ? `<div class="warn">${esc(r[25])}</div>` : ''}
      ${String(r[15] || '').split('\n').map((u, i) => /^https:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">Foto ${i + 1}</a> ` : '').join('')}</div>`), 3) || 'Belum ada.'}</div>`
    + `<div class="card"><h3>Paling lama belum didatangi</h3>${lama.map(r => tombolToko(r[1], lalu({ tanggal: r[7] }))).join('') || 'Belum ada data.'}</div>`;
}
async function rencana() {
  const login = signIn();
  show('plan');
  $('out').innerHTML = '<div class="card">Memuat...</div>';
  try {
    await login;
    const [r, v, o, p] = await Promise.all([read('Rencana!A2:K'), read('Visits!A2:AD'), read('Outlet!A2:K'), read('Profil!A2:B').catch(() => [])]);
    $('out').innerHTML = susunRencana(r, v, o, p);
  } catch (e) { $('out').innerHTML = ''; fail(e); }
}
// Geser urutan toko lewat pegangan. Baris lain yang dipindah, supaya sentuhan jari tidak putus.
let antre = Promise.resolve();
function nomori(daftar) {
  const b = [...daftar.children], t = b.map(x => x.dataset.titik ? x.dataset.titik.split(',').map(Number) : null);
  const legs = b.slice(1).map((x, i) => antar(t[i], t[i + 1]));
  b.forEach((x, i) => { x.querySelector('.no').textContent = i + 1; x.querySelector('i').textContent = i ? teksAntar(legs[i - 1]) : ''; });
  daftar.parentNode.querySelector('summary small').textContent = teksTotal(b.length, legs);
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
  if (j.susunan === 'Tidak') t.push('Produk kepisah');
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
  if (master) tandaiHarga();
  if (typeof tampilPinjam === 'function') tampilPinjam();
  const o = $('outlet').value, v = master && master.last && master.last[o];
  if (!o || !master.last) { $('terakhir').innerHTML = ''; return; }
  if (!v) { $('terakhir').innerHTML = '<div class="sebelum">Belum pernah dikunjungi</div>'; return; }
  const baris = (judul, isi, kelas) => isi ? `<div class="${kelas || ''}"><b>${judul}:</b> ${esc(isi)}</div>` : '';
  $('terakhir').innerHTML = `<div class="sebelum"><div>Terakhir dikunjungi ${esc(lalu(v))} (${esc(v.tanggal)}) oleh ${esc(v.pic)}</div>
    ${baris('Temuan', v.temuan, 'warn')}${baris('Catatan', String(v.catatan || '').replace(/^Temuan: .*\n?/, ''))}${baris('Follow up', v.followup)}
    ${v.status === 'Done' ? baris('Sudah difollow up', v.hasil || 'selesai') : ''}
    ${v.buka ? `<div class="warn"><b>${v.buka} follow up belum selesai</b>, cek tab Follow Up</div>` : ''}</div>`;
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
