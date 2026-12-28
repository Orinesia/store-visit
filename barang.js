// Menu Barang: marketing tools. Surat jalan (SJ) dibuat gudang atas nama yang membawa; app hanya mencatat barang itu dibagikan ke mana.
// File gudang (CONFIG.MKT_ID): "Surat Jalan" hanya dibaca; app menulis "Tanda Terima" dan "Barang di Toko".
// Stok dicatat gudang: app TIDAK menulis ke Mutasi Stok. Semua ditulis RAW supaya teks tidak pernah dibaca sebagai rumus.
const MKT = () => 'https://sheets.googleapis.com/v4/spreadsheets/' + CONFIG.MKT_ID + '/values';
const mktRead = async range => (await api(MKT() + '/' + encodeURIComponent(range) + '?valueRenderOption=UNFORMATTED_VALUE')).values || [];
const mktPost = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const mktAppend = (tab, rows) => mktPost(MKT() + '/' + encodeURIComponent(tab + '!A1') + ':append?valueInputOption=RAW', { values: rows });
const mktUpdate = data => mktPost(MKT() + ':batchUpdate', { valueInputOption: 'RAW', data });
const tglSheet = () => Math.floor(Date.parse(wib().slice(0, 10) + 'T00:00:00Z') / 864e5 + 25569); // tanggal WIB sebagai tanggal Sheet
const dariSheet = n => typeof n === 'number' ? new Date((n - 25569) * 864e5).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : String(n || '');

let suratJalan = [], tandaTerima = [], sjBuka = '', modeBrg = 'aktif';
const SJ_TEST = /^TEST\/TIM_MKT\/XII\/2026\/000[12]$/; // data uji coba: tidak pernah ditampilkan atau dicatat lagi
const kunciBaris = (sj, kode, jenis) => [sj, kode, jenis].join('|');

async function mktLoad() {
  const [s, t] = await Promise.all([mktRead('Surat Jalan!A2:O'), mktRead('Tanda Terima!A2:N')]);
  tandaTerima = t.filter(r => r[2] && !SJ_TEST.test(r[2]));
  const sj = new Map();
  s.forEach(r => {
    if (!r[0] || !r[3] || SJ_TEST.test(r[0])) return;
    const no = String(r[0]), kode = String(r[3]), jenis = String(r[5] || '');
    if (!sj.has(no)) sj.set(no, { no, pic: String(r[2] || ''), tanggal: r[1], tujuan: String(r[7] || ''), status: String(r[13] || ''), barang: new Map() });
    const h = sj.get(no), k = kunciBaris(no, kode, jenis);
    if (!h.barang.has(k)) h.barang.set(k, { kode, jenis, nama: String(r[4] || kode), harus: r[6], bawa: 0, keluar: 0, kembali: 0, rusak: 0, bagi: r[9], m: r[12], n: 0 });
    const b = h.barang.get(k);
    b.n++; b.bawa += Number(r[8]) || 0; b.keluar += (Number(r[10]) || 0) + (Number(r[11]) || 0);
    b.kembali += Number(r[10]) || 0; b.rusak += Number(r[11]) || 0;
  });
  suratJalan = [...sj.values()].map(h => ({ ...h, barang: [...h.barang.values()].map(b => {
    // Sisa = kolom M "Sisa Belum Cocok". Dihitung sendiri hanya kalau rumusnya kosong atau barang yang sama ditulis 2 baris.
    const dibagi = typeof b.bagi === 'number' ? b.bagi : tandaTerima.filter(r => r[2] === h.no && r[11] === b.kode && r[13] === b.jenis).reduce((n, r) => n + (Number(r[12]) || 0), 0);
    return { ...b, sisa: Math.max(0, b.n === 1 && typeof b.m === 'number' ? b.m : b.bawa - b.keluar - dibagi) };
  }) }));
}

// Kunci: hanya satu HP yang boleh "cek sisa lalu tulis" pada satu waktu. Google menolak named range ber-ID sama,
// jadi membuatnya = mengambil kunci. Kunci yang tertinggal (HP mati di tengah jalan) dibuang setelah 45 detik.
const KUNCI = 'kunci_app';
const mktBatch = requests => mktPost('https://sheets.googleapis.com/v4/spreadsheets/' + CONFIG.MKT_ID + ':batchUpdate', { requests });
const jeda = ms => new Promise(r => setTimeout(r, ms));
async function denganKunci(kerja) {
  let lama = '', sejak = 0;
  for (let coba = 0; ; coba++) {
    try {
      await mktBatch([{ addNamedRange: { namedRange: { namedRangeId: KUNCI, name: KUNCI + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        range: { sheetId: 102, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 } } } }]);
      break;
    } catch (e) {
      const ada = ((await api('https://sheets.googleapis.com/v4/spreadsheets/' + CONFIG.MKT_ID + '?fields=namedRanges')).namedRanges || []).find(n => n.namedRangeId === KUNCI);
      if (coba >= 40 || (!ada && coba >= 3)) throw e;
      if (ada && ada.name !== lama) { lama = ada.name; sejak = Date.now(); }
      else if (ada && Date.now() - sejak > 45000) await mktBatch([{ deleteNamedRange: { namedRangeId: KUNCI } }]).catch(() => {});
      await jeda(1500);
    }
  }
  try { return await kerja(); }
  finally { await mktBatch([{ deleteNamedRange: { namedRangeId: KUNCI } }]).catch(() => {}); }
}

// HP yang masih menyimpan app versi lama dimuat ulang sebelum boleh menyimpan
const VERSI = (document.querySelector('script[src^="barang.js"]').getAttribute('src').split('?v=')[1]) || '';
async function pastikanVersiBaru() {
  let kini = '';
  try { kini = ((await (await fetch('index.html?t=' + Date.now(), { cache: 'no-store' })).text()).match(/barang\.js\?v=(\d+)/) || [])[1]; } catch (e) { return; }
  if (kini && kini !== VERSI) { setTimeout(() => location.replace(location.pathname + '?v=' + kini), 1500); throw new Error('Ada versi baru. App dimuat ulang, ulangi ya.'); }
}

// Kolom PIC harus sama persis dengan nama akun Google yang tampil di app (besar kecil huruf diabaikan).
// Owner melihat semua SJ.
const rapi = n => String(n || '').trim().toLowerCase();
const pemilik = () => me.email.toLowerCase() === CONFIG.OWNER;
const punyaSaya = h => !!me.name && rapi(me.name) === rapi(h.pic);

const teksJenis = { LANGSUNG: 'Langsung, tidak kembali', SEMENTARA: 'Sementara, sisa balik ke gudang', PINJAM: 'Pinjam, tetap milik Orinesia' };
function kartuSj(h) {
  const sisa = h.barang.reduce((n, b) => n + b.sisa, 0);
  const sudah = tandaTerima.filter(r => r[2] === h.no);
  return `<details class="card" data-sj="${esc(h.no)}"${sjBuka === h.no ? ' open' : ''}>
    <summary>${esc(h.no)}<small>${esc([h.pic, sisa ? 'sisa ' + sisa : 'Habis'].filter(Boolean).join(' · '))}</small></summary>
    ${h.tujuan ? `<small>Tujuan: ${esc(h.tujuan)}</small>` : ''}
    ${h.barang.map(b => `<div class="brg"><span>${esc(b.nama)}<small>${esc(teksJenis[b.jenis] || b.jenis)}${b.harus ? ' · kembali ' + esc(dariSheet(b.harus)) : ''}</small></span><b>${b.sisa ? 'sisa ' + b.sisa : 'Habis'}</b></div>`).join('')}
    <div class="form">${sisa ? '<button type="button" class="primary" data-a="buka">Bagikan ke toko / event</button>' : '<small>Sudah habis dibagikan.</small>'}</div>
    ${sudah.length ? `<details class="sisa"><summary>Sudah dibagikan (${sudah.length})</summary>${sudah.map(r => `<div class="brg"><span>${esc(r[3])}<small>${esc([dariSheet(r[0]), r[5]].filter(Boolean).join(' · '))}</small></span><b>${esc(r[10])}</b></div>`).join('')}</details>` : ''}
  </details>`;
}
// Riwayat: SJ berstatus Selesai, hanya untuk dilihat
function kartuRiwayat(h) {
  return `<details class="card" data-riwayat="${esc(h.no)}">
    <summary>${esc(h.no)}<small>${esc([dariSheet(h.tanggal), h.pic].filter(Boolean).join(' · '))}</small></summary>
    ${h.barang.map(b => {
      const ke = tandaTerima.filter(r => r[2] === h.no && r[11] === b.kode && r[13] === b.jenis);
      return `<div class="brg"><span>${esc(b.nama)}<small>dibawa ${b.bawa} · kembali ${b.kembali} · rusak/hilang ${b.rusak}</small>${ke.map(r => `<small>→ ${esc(r[3])}: ${esc(r[12])} (${esc(dariSheet(r[0]))})</small>`).join('') || '<small>→ tidak dibagikan</small>'}</span></div>`;
    }).join('')}
  </details>`;
}
function gambar() {
  const milik = suratJalan.filter(h => pemilik() || punyaSaya(h));
  const riwayat = modeBrg === 'riwayat';
  // "Batal" tidak pernah ditampilkan
  const daftar = milik.filter(h => h.status === (riwayat ? 'Selesai' : 'Dibawa tim')).sort((a, b) => punyaSaya(b) - punyaSaya(a) || b.no.localeCompare(a.no));
  const kosong = riwayat ? 'Belum ada surat jalan yang selesai.' : `Belum ada surat jalan "Dibawa tim" atas nama ${esc(me.name || me.email)}. Surat jalan dibuat gudang.`;
  $('brgList').innerHTML = `<div class="seg"><button type="button" data-m="aktif"${riwayat ? '' : ' class="on"'}>Aktif</button><button type="button" data-m="riwayat"${riwayat ? ' class="on"' : ''}>Riwayat</button></div>`
    + (daftar.map(riwayat ? kartuRiwayat : kartuSj).join('') || `<div class="card">${kosong}</div>`);
  $('brgList').querySelectorAll('[data-m]').forEach(b => b.onclick = () => { modeBrg = b.dataset.m; gambar(); });
  $('brgList').querySelectorAll('[data-sj]').forEach(el => {
    const b = el.querySelector('[data-a="buka"]');
    if (b) b.onclick = () => formBagi(el, suratJalan.find(h => h.no === el.dataset.sj));
  });
}

function papanTtd(c, state) {
  const g = c.getContext('2d');
  const bersih = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); state.ttd = false; };
  g.lineWidth = 3; g.lineCap = 'round'; bersih();
  const titik = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  let tekan = false;
  c.onpointerdown = e => { e.preventDefault(); tekan = true; c.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(...titik(e)); };
  c.onpointermove = e => { if (!tekan) return; g.lineTo(...titik(e)); g.strokeStyle = '#111'; g.stroke(); state.ttd = true; };
  c.onpointerup = c.onpointercancel = () => tekan = false;
  return bersih;
}

function formBagi(el, h) {
  sjBuka = h.no;
  const state = { event: false, toko: '', foto: '', ttd: false, kirim: null };
  const kotak = el.querySelector('.form');
  kotak.innerHTML = `<div class="seg"><button type="button" class="on" data-t="toko">Toko</button><button type="button" data-t="event">Event</button></div>
    <div class="untukToko"><label>Toko<input type="search" class="cariToko" autocomplete="off" placeholder="Ketik nama toko, mall, atau kota"></label><div class="hasil"></div></div>
    <div class="untukEvent hide"><label>Nama event<input class="event"></label></div>
    <small>Jumlah yang diterima:</small>
    ${h.barang.map((b, i) => `<div class="brg"><span>${esc(b.nama)}<small>${b.sisa ? 'sisa ' + b.sisa : ''}</small></span>${b.sisa ? `<input type="number" min="0" max="${b.sisa}" inputmode="numeric" data-i="${i}" placeholder="Qty" aria-label="Qty ${esc(b.nama)}">` : '<b>Habis</b>'}</div>`).join('')}
    <label>Nama penerima<input class="penerima"></label>
    <label>Foto<input type="file" class="foto" accept="image/*" capture="environment"></label>
    <label class="labelTtd">Tanda tangan penerima</label><canvas class="ttd" width="600" height="240" aria-label="Kotak tanda tangan"></canvas>
    <button type="button" data-a="hapus">Hapus tanda tangan</button><button type="button" class="primary" data-a="simpan">Simpan</button>`;
  const q = s => kotak.querySelector(s);
  q('[data-a="hapus"]').onclick = papanTtd(q('canvas'), state);
  kotak.querySelectorAll('input[data-i]').forEach(i => i.oninput = () => { if (Number(i.value) > Number(i.max)) toast(`Sisa di surat jalan tinggal ${i.max}`); });
  kotak.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
    state.event = b.dataset.t === 'event';
    kotak.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
    q('.untukToko').classList.toggle('hide', state.event); q('.untukEvent').classList.toggle('hide', !state.event);
    q('.labelTtd').textContent = 'Tanda tangan penerima' + (state.event ? ' (tidak wajib)' : '');
    kotak.querySelectorAll('input[data-i]').forEach(i => {
      if (h.barang[i.dataset.i].jenis !== 'PINJAM') return;
      i.disabled = state.event; if (state.event) i.value = '';
      i.closest('.brg').querySelector('small').textContent = state.event ? 'Barang pinjam tidak bisa untuk event' : 'sisa ' + h.barang[i.dataset.i].sisa;
    });
  });
  q('.cariToko').oninput = () => {
    state.toko = '';
    const kata = q('.cariToko').value.toLowerCase().split(/\s+/).filter(Boolean);
    const list = kata.length ? master.outlets.filter(o => kata.every(k => (o.outlet + ' ' + o.partner + ' ' + o.area).toLowerCase().includes(k))).slice(0, 10) : [];
    q('.hasil').innerHTML = list.map(o => `<button type="button" data-o="${esc(o.outlet)}">${esc(o.outlet)}<small>${esc(o.area)}</small></button>`).join('');
  };
  q('.hasil').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    state.toko = q('.cariToko').value = b.dataset.o; q('.hasil').innerHTML = '';
  };
  q('.foto').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { state.foto = await shrink(f); } catch (err) { state.foto = ''; fail(err); }
  };
  q('[data-a="simpan"]').onclick = () => simpan(kotak, h, state);
}

async function simpan(kotak, h, state) {
  const q = s => kotak.querySelector(s), btn = q('[data-a="simpan"]');
  const toko = state.event ? q('.event').value.trim() : state.toko, penerima = q('.penerima').value.trim();
  let lebih = null, salah = false;
  const pilih = [...kotak.querySelectorAll('input[data-i]')].map(i => {
    const b = h.barang[i.dataset.i], qty = Number(i.value || 0);
    if (!Number.isInteger(qty) || qty < 0) salah = true;
    if (qty > b.sisa) lebih = b;
    return { ...b, qty };
  }).filter(x => x.qty > 0);
  if (lebih) return toast(`Sisa di surat jalan tinggal ${lebih.sisa}`);
  if (salah) return toast('Qty harus angka bulat.');
  if (state.event && pilih.some(p => p.jenis === 'PINJAM')) return toast('Barang PINJAM tidak bisa untuk event.');
  if (!toko) return toast(state.event ? 'Isi nama event.' : 'Pilih toko dulu.');
  if (!pilih.length) return toast('Isi qty minimal 1 barang.');
  if (!penerima) return toast('Isi nama penerima.');
  if (!state.foto) return toast('Ambil foto dulu.');
  if (!state.event && !state.ttd) return toast('Minta tanda tangan penerima dulu.');
  const ttdData = state.ttd ? q('canvas').toDataURL('image/jpeg', 0.8) : '';
  const login = signIn();
  btn.disabled = true; btn.textContent = 'Menyimpan...';
  try {
    await login;
    // ID tetap sama kalau tombol ditekan lagi setelah gagal, supaya tidak dobel
    const tanda = JSON.stringify([toko, penerima, pilih.map(p => [p.kode, p.jenis, p.qty])]);
    if (!state.kirim || state.kirim.tanda !== tanda)
      state.kirim = { tanda, id: 'D-' + wib().slice(2, 10).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 7).toUpperCase() };
    const k = state.kirim;
    await pastikanVersiBaru();
    // Sisa dibaca ulang dari Sheet; true kalau kiriman ini sudah pernah tercatat
    const cekSisa = async () => {
      await mktLoad();
      if (tandaTerima.some(r => r[1] === k.id)) return true;
      const baru = suratJalan.find(x => x.no === h.no);
      if (!baru || baru.status !== 'Dibawa tim') { gambar(); throw new Error('Surat jalan ini sudah tidak berstatus Dibawa tim.'); }
      for (const p of pilih) {
        const sisa = (baru.barang.find(b => b.kode === p.kode && b.jenis === p.jenis) || {}).sisa || 0;
        if (p.qty > sisa) { gambar(); throw new Error(`Sisa di surat jalan tinggal ${sisa} (${p.nama}). Daftar diperbarui.`); }
      }
      return false;
    };
    await cekSisa();
    const folder = await monthFolder(wib().slice(0, 7)), base = wib().slice(2, 10).replace(/-/g, '') + '_' + (h.no + ' ' + toko).replace(/\W+/g, '-').slice(0, 80);
    k.foto = k.foto || await upload(state.foto, base + '_foto.jpg', folder);
    if (ttdData) k.ttd = k.ttd || await upload(ttdData, base + '_ttd.jpg', folder);
    const tgl = tglSheet(), pic = me.name || me.email;
    await denganKunci(async () => {
      if (!(await cekSisa()))
        await mktAppend('Tanda Terima', pilih.map(p => [tgl, k.id, h.no, toko, pic, penerima, 'Diterima', '', k.foto, k.ttd || '', `${p.nama}: ${p.qty}`, p.kode, p.qty, p.jenis]));
      const pinjam = pilih.filter(p => p.jenis === 'PINJAM');
      if (pinjam.length) {
        const ada = (await mktRead('Barang di Toko!A2:H')).filter(r => r[7] === k.foto).map(r => r[2]);
        const rows = pinjam.filter(p => !ada.includes(p.kode)).map(p => [tgl, h.no, p.kode, p.nama, p.qty, toko, pic, k.foto, 'Di toko']);
        if (rows.length) await mktAppend('Barang di Toko', rows);
      }
    });
    state.kirim = null;
    pinjamToko = ''; tampilPinjam();
    await mktLoad(); gambar(); toast('Tersimpan: ' + toko);
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = 'Simpan'; }
}

async function tabBarang() {
  const login = signIn();
  show('brg');
  $('brgList').innerHTML = '<div class="card">Memuat...</div>';
  try { await login; await pastikanVersiBaru(); await mktLoad(); gambar(); }
  catch (e) { $('brgList').innerHTML = ''; fail(e); }
}
$('tabBrg').onclick = tabBarang;

// Barang pinjaman di toko yang sedang dikunjungi: cek kondisinya (kolom J dan K)
let pinjamToko = '';
async function tampilPinjam() {
  const toko = $('outlet').value;
  const tombolCek = teks => {
    pinjamToko = '';
    $('pinjam').innerHTML = `<div class="sebelum">${teks}<button type="button">Cek barang pinjaman di toko ini</button></div>`;
    $('pinjam').querySelector('button').onclick = async () => { try { await signIn(); await tampilPinjam(); } catch (e) { fail(e); } };
  };
  if (!toko || !token) { pinjamToko = ''; $('pinjam').innerHTML = ''; return; }
  if (Date.now() >= expires) return tombolCek('');
  if (toko === pinjamToko) return;
  pinjamToko = toko; $('pinjam').innerHTML = '';
  let rows;
  try { rows = await mktRead('Barang di Toko!A2:M'); } catch (e) { return tombolCek('Barang pinjaman belum bisa dicek. '); }
  if ($('outlet').value !== toko) return;
  const ada = rows.map((r, i) => ({ r, n: i + 2 })).filter(x => x.r[5] === toko && x.r[8] === 'Di toko');
  if (!ada.length) return;
  $('pinjam').innerHTML = '<div class="sebelum"><b>Barang pinjaman di toko ini, cek kondisinya:</b>' + ada.map(({ r, n }) =>
    `<div class="brg"><span>${esc(r[3] || r[2])} (${esc(r[4])})<small>ditaruh ${esc(dariSheet(r[0]))}${r[9] ? ' · dicek ' + esc(dariSheet(r[9])) : ''}</small></span>
    <select data-n="${n}" aria-label="Kondisi ${esc(r[3] || r[2])}">${opts(['Bagus', 'Rusak', 'Tidak ada'], 'Kondisi').replace(`<option>${esc(r[10] || '-')}</option>`, `<option selected>${esc(r[10])}</option>`)}</select></div>`).join('') + '</div>';
  $('pinjam').querySelectorAll('select').forEach(s => s.onchange = async () => {
    if (!s.value) return;
    const login = signIn(), { r, n } = ada.find(x => x.n === Number(s.dataset.n));
    try {
      await login;
      const kini = (await mktRead(`Barang di Toko!A${n}:I${n}`))[0] || [];
      if (kini[1] !== r[1] || kini[2] !== r[2] || kini[5] !== toko) { pinjamToko = ''; tampilPinjam(); throw new Error('Daftar berubah, pilih lagi kondisinya.'); }
      await mktUpdate([{ range: `Barang di Toko!J${n}:K${n}`, values: [[tglSheet(), s.value]] }]);
      toast('Kondisi tersimpan.');
    } catch (e) { fail(e); }
  });
}
