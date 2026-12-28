// Menu Barang: marketing tools. Minta (nomor SJ langsung keluar) -> diterima toko. Tanpa persetujuan (keputusan 28 Des, sementara).
// Stok dipotong saat diterima toko, sebanyak yang diterima. "Tersedia" = stok gudang dikurangi yang masih dalam permintaan terbuka.
// Data di file gudang (CONFIG.MKT_ID): Permintaan, Tanda Terima, Mutasi Stok. Tab Stok Marketing hanya dibaca.
// Semua ditulis RAW supaya teks tidak pernah dibaca sebagai rumus.
const MKT = () => 'https://sheets.googleapis.com/v4/spreadsheets/' + CONFIG.MKT_ID + '/values';
const mktRead = async range => (await api(MKT() + '/' + encodeURIComponent(range) + '?valueRenderOption=UNFORMATTED_VALUE')).values || [];
const mktPost = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const mktAppend = (tab, rows) => mktPost(MKT() + '/' + encodeURIComponent(tab + '!A1') + ':append?valueInputOption=RAW', { values: rows });
const mktUpdate = data => mktPost(MKT() + ':batchUpdate', { valueInputOption: 'RAW', data });

// Kolom tab Permintaan (A..AA)
const K = ['id','sj','kode','nama','toko','partner','pic','minta','setuju','ambil','terima','tolak','kembali','alasan','foto','ttd','status','tMinta','tSetuju','tTidak','tAmbil','tTerima','tTolak','tKembali','catatan','email','penerima'];
const kol = k => { const i = K.indexOf(k); return i < 26 ? String.fromCharCode(65 + i) : 'A' + String.fromCharCode(65 + i - 26); };
const serial = () => Date.parse(wib().replace(' ', 'T') + 'Z') / 864e5 + 25569; // jam WIB sebagai tanggal Sheet
const pemilik = () => me && me.email.toLowerCase() === CONFIG.OWNER;

let barang = [], baris = [], kodeToko = [], terbuka = {};

async function mktLoad() {
  const [s, p, k] = await Promise.all([mktRead('Stok Marketing!A5:I200'), mktRead('Permintaan!A2:AA'), mktRead('Kode Toko!A2:B')]);
  barang = s.filter(r => r[0] && r[1]).map(r => ({ kode: String(r[0]), nama: String(r[1]), satuan: r[2] || '', stok: typeof r[8] === 'number' ? r[8] : null }));
  baris = p.map((r, i) => { const o = { n: i + 2 }; K.forEach((k, j) => o[k] = r[j] === undefined ? '' : r[j]); return o; }).filter(o => o.id && o.kode);
  kodeToko = k;
}
const namaBarang = x => x.nama || (barang.find(b => b.kode === x.kode) || {}).nama || x.kode;
const stokBarang = kode => (barang.find(b => b.kode === kode) || {}).stok;
const BUKA = ['Diminta', 'Disetujui', 'Diambil tim']; // belum diterima toko
// Yang masih dipesan. "Diambil tim" (alur lama) sudah dipotong dari stok, jadi tidak dihitung lagi.
const dipesan = kode => baris.filter(x => x.kode === kode && (x.status === 'Diminta' || x.status === 'Disetujui')).reduce((n, x) => n + Number(x.setuju || x.minta || 0), 0);
const tersedia = kode => stokBarang(kode) == null ? null : Math.max(0, stokBarang(kode) - dipesan(kode));
const teksStok = kode => tersedia(kode) == null ? 'stok belum diisi' : 'tersedia ' + tersedia(kode);
function grup() {
  const m = new Map();
  baris.forEach(x => { if (!m.has(x.id)) m.set(x.id, []); m.get(x.id).push(x); });
  return [...m].map(([id, items]) => ({ id, items }));
}
// Tahap permintaan dari status tiap barang
function tahap(items) {
  if (items.some(x => BUKA.includes(x.status))) return 'Buka';
  if (items.some(x => Number(x.ambil) > 0 && Number(x.tolak) > Number(x.kembali || 0))) return 'Tunggu balik';
  return 'Selesai';
}
const jumlahBawa = x => Number(x.ambil || x.setuju || x.minta || 0);
function kodeUntuk(partner) {
  const kode = (kodeToko.find(r => String(r[0]).toLowerCase() === String(partner).toLowerCase()) || [])[1];
  if (!kode) throw new Error(`Kode toko untuk "${partner}" belum ada di tab Kode Toko. Kabari gudang.`);
  return kode;
}

// Nomor SJ: SJ/[KODE]_MKT/[ROMAWI]/[TAHUN]/[4 angka], urut per bulan untuk semua toko
function nomorSj(semua, kode, tanggal) {
  const rom = ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'][Number(tanggal.slice(5, 7)) - 1], ekor = `/${rom}/${tanggal.slice(0, 4)}/`;
  const urut = Math.max(0, ...semua.map(s => { const i = String(s).indexOf(ekor); return i < 0 || !String(s).includes('_MKT/') ? 0 : Number(String(s).slice(i + ekor.length)) || 0; }));
  return `SJ/${kode}_MKT${ekor}${String(urut + 1).padStart(4, '0')}`;
}

// Stok: satu kejadian (ID + kode + jenis) hanya boleh tercatat sekali
async function mutasi(jenis, items, qtyDari) {
  const ada = new Set((await mktRead('Mutasi Stok!B2:G')).map(r => [r[5], r[1], r[0]].join('|')));
  const tgl = Math.floor(serial());
  const rows = items.filter(x => x.kode !== 'LAIN' && qtyDari(x) > 0 && !ada.has([x.id, x.kode, jenis].join('|')))
    .map(x => [tgl, jenis, x.kode, qtyDari(x), x.toko, x.sj, x.id, me.name || me.email, 'Dicatat aplikasi']);
  if (rows.length) await mktAppend('Mutasi Stok', rows);
}
const tulis = (items, isi) => mktUpdate(items.flatMap(x => Object.entries(isi(x)).map(([k, v]) => ({ range: `Permintaan!${kol(k)}${x.n}`, values: [[v]] }))));

// Jalankan satu aksi: baca ulang dulu supaya tidak dobel kalau orang lain sudah memproses
async function aksi(btn, id, harus, kerja) {
  const login = signIn(), label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Menyimpan...';
  try {
    await login; await mktLoad();
    const items = baris.filter(x => x.id === id);
    if (!items.length || tahap(items) !== harus) { gambar(); throw new Error('Permintaan ini sudah diproses. Daftar diperbarui.'); }
    const pesan = await kerja(items);
    delete terbuka[id];
    await mktLoad(); gambar(); toast(pesan);
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = label; }
}

function partnerDari(toko) { return (master.outlets.find(o => o.outlet === toko) || {}).partner || ''; }
async function batal(btn, id) {
  if (!confirm('Batalkan permintaan ini?')) return;
  await aksi(btn, id, 'Buka', async all => {
    const items = all.filter(x => BUKA.includes(x.status));
    if (items.some(x => Number(x.ambil) > 0)) throw new Error('Barang ini sudah tercatat keluar. Pakai Terima di toko, isi 0 kalau ditolak.');
    const now = serial();
    await tulis(items, () => ({ status: 'Tidak disetujui', tTidak: now, catatan: 'Dibatalkan ' + (me.name || me.email) }));
    return 'Permintaan dibatalkan.';
  });
}
async function terima(el, btn, id) {
  const d = terbuka[id] || {}, penerima = el.querySelector('.penerima').value.trim(), alasan = el.querySelector('.alasan').value.trim();
  const qty = {};
  let kurang = false, adaTerima = false, salah = false;
  el.querySelectorAll('input[data-kode]').forEach(i => {
    if (i.value === '') salah = true;
    const q = Math.max(0, parseInt(i.value, 10) || 0);
    qty[i.dataset.kode] = q;
    if (q > Number(i.max)) salah = true;
    if (q < Number(i.max)) kurang = true;
    if (q > 0) adaTerima = true;
  });
  if (salah) return toast('Isi qty diterima, tidak boleh lebih dari yang diambil.');
  if (!penerima) return toast('Isi nama orang toko.');
  if (kurang && !alasan) return toast('Ada barang yang ditolak: isi alasannya.');
  if (kurang && !d.foto) return toast('Ada barang yang ditolak: ambil foto.');
  if (adaTerima && !d.ttd) return toast('Minta tanda tangan orang toko dulu.');
  const ttdData = d.ttd ? el.querySelector('canvas').toDataURL('image/jpeg', 0.8) : '';
  await aksi(btn, id, 'Buka', async all => {
    const items = all.filter(x => BUKA.includes(x.status));
    // Permintaan yang diisi gudang langsung di Sheet belum punya nomor SJ
    if (items.some(x => !x.sj)) {
      const partner = items[0].partner || partnerDari(items[0].toko), sj = items.find(x => x.sj)?.sj || nomorSj(baris.map(x => x.sj), kodeUntuk(partner), wib().slice(0, 10));
      await tulis(items, () => ({ sj }));
      items.forEach(x => x.sj = sj);
    }
    const today = hariIni(), folder = await monthFolder(today.slice(0, 7)), base = today.slice(2).replace(/-/g, '') + '_' + String(items[0].sj || id).replace(/\W+/g, '-');
    const foto = d.foto ? await upload(d.foto, base + '_foto.jpg', folder) : '';
    const ttd = ttdData ? await upload(ttdData, base + '_ttd.jpg', folder) : '';
    const now = serial(), hasil = x => qty[x.kode] >= jumlahBawa(x) ? 'Diterima' : qty[x.kode] > 0 ? 'Diterima sebagian' : 'Ditolak toko';
    const semua = !kurang ? 'Diterima' : adaTerima ? 'Diterima sebagian' : 'Ditolak toko';
    // Tanda terima dicatat sekali saja
    if (!(await mktRead('Tanda Terima!B2:B')).some(r => r[0] === id))
      await mktAppend('Tanda Terima', [[now, id, items[0].sj, items[0].toko, me.name || me.email, penerima, semua, kurang ? alasan : '', foto, ttd,
        items.map(x => `${namaBarang(x)}: ${qty[x.kode]}/${jumlahBawa(x)}`).join('; ')]]);
    // Stok dipotong sebanyak yang diterima (yang sudah tercatat keluar tidak dipotong dua kali)
    await mutasi('Keluar', items, x => qty[x.kode]);
    await tulis(items, x => {
      const tolak = jumlahBawa(x) - qty[x.kode];
      return { terima: qty[x.kode], tolak, alasan: tolak ? alasan : '', foto, ttd, penerima, status: hasil(x),
        ...(qty[x.kode] > 0 ? { tTerima: now } : {}), ...(tolak ? { tTolak: now } : {}) };
    });
    return semua === 'Diterima' ? 'Tanda terima tersimpan.' : 'Tersimpan. Bawa balik barang yang ditolak ke gudang.';
  });
}
async function balik(btn, id) {
  await aksi(btn, id, 'Tunggu balik', async all => {
    const items = all.filter(x => Number(x.ambil) > 0 && Number(x.tolak) > Number(x.kembali || 0));
    await mutasi('Kembali', items, x => Number(x.tolak));
    const now = serial();
    await tulis(items, x => ({ kembali: Number(x.tolak), status: 'Kembali ke gudang', tKembali: now }));
    return 'Barang kembali tercatat. Stok sudah ditambah lagi.';
  });
}

const JUDUL = { 'Buka': 'Belum diterima toko', 'Tunggu balik': 'Ditolak, belum balik ke gudang', 'Selesai': 'Selesai' };
const inputQty = (x, nilai, max) => `<div class="brg"><span>${esc(namaBarang(x))}</span><input type="number" min="0" max="${esc(max)}" inputmode="numeric" data-kode="${esc(x.kode)}" value="${esc(nilai)}" aria-label="Qty ${esc(namaBarang(x))}"></div>`;
function kartu(g, t) {
  const x0 = g.items[0];
  const lama = t === 'Buka' && typeof x0.tMinta === 'number' ? Math.floor(serial() - x0.tMinta) : 0;
  const kepala = `<h3>${esc(x0.toko)}</h3><small>${esc(x0.sj || g.id)} · ${esc(x0.pic)}</small>${lama >= 3 ? `<div class="warn">Sudah ${lama} hari belum diterima toko</div>` : ''}${x0.catatan ? `<div>${esc(x0.catatan)}</div>` : ''}`;
  const daftar = f => g.items.map(x => `<div class="brg"><span>${esc(namaBarang(x))}</span><b>${esc(f(x))}</b></div>`).join('');
  const buka = g.items.filter(x => BUKA.includes(x.status));
  let isi;
  if (t === 'Buka') isi = !terbuka[g.id]
    ? daftar(jumlahBawa) + '<button type="button" class="primary" data-a="buka">Terima di toko</button>'
      + (buka.every(x => !Number(x.ambil)) && (pemilik() || x0.email === me.email) ? '<button type="button" data-a="batal">Batalkan permintaan</button>' : '')
    : '<small>Qty yang diterima toko:</small>' + buka.map(x => inputQty(x, jumlahBawa(x), jumlahBawa(x))).join('')
      + `<label>Nama orang toko<input class="penerima"></label>
      <label>Alasan (wajib kalau ada yang ditolak)<input class="alasan"></label>
      <label>Foto (wajib kalau ada yang ditolak)<input type="file" class="fotoBrg" accept="image/*"></label>
      <label>Tanda tangan orang toko</label><canvas class="ttd" width="600" height="240" aria-label="Kotak tanda tangan"></canvas>
      <button type="button" data-a="hapus">Hapus tanda tangan</button><button type="button" class="primary" data-a="terima">Simpan tanda terima</button>`;
  else if (t === 'Tunggu balik') isi = daftar(x => 'ditolak ' + (x.tolak || 0)) + `<div class="warn">${esc(g.items.map(x => x.alasan).find(Boolean) || '')}</div>`
    + (pemilik() ? '<button type="button" class="primary" data-a="balik">Barang sudah balik ke gudang</button>' : '<small>Serahkan ke gudang, owner yang konfirmasi.</small>');
  else isi = daftar(x => x.status === 'Tidak disetujui' ? 'batal' : x.status === 'Diterima' ? 'diterima ' + x.terima : `diterima ${x.terima || 0}, ditolak ${x.tolak || 0}`)
    + (g.items.some(x => x.alasan) ? `<div class="warn">${esc(g.items.map(x => x.alasan).find(Boolean))}</div>` : '');
  return `<div class="card" data-id="${esc(g.id)}">${kepala}${isi}</div>`;
}
function papanTtd(el, id) {
  const c = el.querySelector('canvas'); if (!c) return;
  const g = c.getContext('2d');
  const bersih = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); terbuka[id].ttd = false; };
  g.lineWidth = 3; g.lineCap = 'round'; bersih();
  const titik = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  let gambarTtd = false;
  c.onpointerdown = e => { e.preventDefault(); gambarTtd = true; c.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(...titik(e)); };
  c.onpointermove = e => { if (!gambarTtd) return; g.lineTo(...titik(e)); g.strokeStyle = '#111'; g.stroke(); terbuka[id].ttd = true; };
  c.onpointerup = c.onpointercancel = () => gambarTtd = false;
  el.querySelector('[data-a="hapus"]').onclick = bersih;
}
function pasang(el) {
  const id = el.dataset.id, on = (a, f) => { const b = el.querySelector(`[data-a="${a}"]`); if (b) b.onclick = () => f(b); };
  on('batal', b => batal(b, id));
  on('terima', b => terima(el, b, id));
  on('balik', b => balik(b, id));
  on('buka', () => {
    terbuka[id] = {};
    const g = grup().find(g => g.id === id), t = document.createElement('div');
    t.innerHTML = kartu(g, 'Buka');
    const baru = t.firstChild; el.replaceWith(baru); pasang(baru); papanTtd(baru, id);
    baru.querySelector('.fotoBrg').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { terbuka[id].foto = await shrink(f); } catch (err) { fail(err); }
    };
  });
}
function gambar() {
  terbuka = {};
  const semua = grup().reverse().map(g => ({ g, t: tahap(g.items) }));
  $('brgList').innerHTML = Object.keys(JUDUL).map(t => {
    const list = semua.filter(x => x.t === t).slice(0, t === 'Selesai' ? 5 : 50);
    return list.length ? `<details class="lipat"${t === 'Selesai' ? '' : ' open'}><summary>${JUDUL[t]} (${list.length})</summary>${list.map(x => kartu(x.g, t)).join('')}</details>` : '';
  }).join('') || '<div class="card">Belum ada permintaan.</div>';
  $('brgList').querySelectorAll('.card[data-id]').forEach(pasang);
}

// Form minta kirim
function formMinta() {
  $('mQ').value = $('mToko').value = $('mCat').value = ''; $('mHasil').innerHTML = '';
  const baris1 = b => `<div class="brg"><span>${esc(b.nama)}<small>${esc(teksStok(b.kode))}</small></span><input type="number" min="0" inputmode="numeric" data-kode="${esc(b.kode)}" placeholder="Qty" aria-label="Qty ${esc(b.nama)}"></div>`;
  const lipat = (judul, isi) => `<details class="kat"><summary>${judul}<b></b></summary>${isi}</details>`;
  $('mBarang').innerHTML = Object.entries(KATEGORI).map(([awalan, judul]) => {
    const list = barang.filter(b => (KATEGORI[b.kode.slice(0, 3)] ? b.kode.slice(0, 3) : '') === awalan);
    return list.length ? lipat(judul, list.map(baris1).join('')) : '';
  }).join('') + lipat('Lainnya (di luar daftar)', `<label>Nama barang<input id="mLain" placeholder="Contoh: standing acrylic"></label><div class="brg"><span>Jumlah</span><input type="number" min="0" inputmode="numeric" data-kode="LAIN" placeholder="Qty" aria-label="Qty barang lain"></div>`);
}
const KATEGORI = { WOB: 'Wobbler', DSP: 'Display', BNR: 'Banner', '': 'Barang lain di daftar' };
// Tandai kategori yang sudah diisi supaya kelihatan walau terlipat
$('mBarang').oninput = e => {
  const d = e.target.closest('details'); if (!d) return;
  const n = [...d.querySelectorAll('input[data-kode]')].filter(i => Number(i.value) > 0).length;
  d.querySelector('summary b').textContent = n ? ` · ${n} dipilih` : '';
};
$('mQ').oninput = () => {
  $('mToko').value = '';
  const kata = $('mQ').value.toLowerCase().split(/\s+/).filter(Boolean);
  const list = kata.length ? master.outlets.filter(o => kata.every(k => (o.outlet + ' ' + o.partner + ' ' + o.area).toLowerCase().includes(k))).slice(0, 15) : [];
  $('mHasil').innerHTML = list.map(o => `<button type="button" data-o="${esc(o.outlet)}">${esc(o.outlet)}<small>${esc(o.area)}</small></button>`).join('');
};
$('mHasil').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  $('mToko').value = $('mQ').value = b.dataset.o; $('mHasil').innerHTML = '';
};
let idBaru = '';
$('btnMinta').onclick = async () => {
  const toko = $('mToko').value;
  const pilih = [...$('mBarang').querySelectorAll('input')].map(i => ({ kode: i.dataset.kode, qty: parseInt(i.value, 10) || 0 })).filter(x => x.qty > 0);
  if (!toko) return toast('Pilih toko dulu.');
  if (!pilih.length) return toast('Isi qty minimal 1 barang.');
  const namaLain = $('mLain').value.trim();
  if (pilih.some(p => p.kode === 'LAIN') && !namaLain) return toast('Tulis nama barang lainnya.');
  const login = signIn();
  $('btnMinta').disabled = true; $('btnMinta').textContent = 'Mengirim...';
  try {
    await login;
    idBaru = idBaru || 'P-' + wib().slice(2, 10).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    await mktLoad();
    if (!baris.some(x => x.id === idBaru)) {
      const lebih = pilih.find(p => tersedia(p.kode) != null && p.qty > tersedia(p.kode));
      if (lebih) throw new Error(`${namaBarang(lebih)}: tersedia cuma ${tersedia(lebih.kode)}.`);
      const now = serial(), catatan = $('mCat').value.trim();
      const sj = nomorSj(baris.map(x => x.sj), kodeUntuk(partnerDari(toko)), wib().slice(0, 10));
      await mktAppend('Permintaan', pilih.map(p => {
        const x = { id: idBaru, sj, kode: p.kode, nama: p.kode === 'LAIN' ? namaLain : (barang.find(b => b.kode === p.kode) || {}).nama, toko, partner: partnerDari(toko), pic: me.name || me.email, minta: p.qty, status: 'Diminta', tMinta: now, catatan, email: me.email };
        return K.map(k => x[k] === undefined ? '' : x[k]);
      }));
    }
    await mktLoad();
    // Kalau dua orang minta bersamaan dan dapat nomor sama, yang belakangan ganti nomor
    const punya = baris.filter(x => x.id === idBaru), dulu = baris.find(x => x.sj === punya[0].sj);
    if (dulu && dulu.id !== idBaru) {
      const sj = nomorSj(baris.map(x => x.sj), kodeUntuk(punya[0].partner), wib().slice(0, 10));
      await tulis(punya, () => ({ sj })); await mktLoad();
    }
    const nomor = (baris.find(x => x.id === idBaru) || {}).sj;
    idBaru = ''; formMinta(); gambar(); toast('Terkirim. ' + nomor);
  } catch (e) { fail(e); }
  $('btnMinta').disabled = false; $('btnMinta').textContent = 'Minta kirim';
};

async function tabBarang() {
  const login = signIn();
  show('brg');
  $('brgList').innerHTML = '<div class="card">Memuat...</div>';
  try { await login; await mktLoad(); formMinta(); gambar(); }
  catch (e) { $('brgList').innerHTML = ''; fail(e); }
}
$('tabBrg').onclick = tabBarang;
