// Video cara pakai dan FAQ, dilipat per produk.
// Video: file di folder Drive (judul = nama file); produk = nama subfolder, file tanpa subfolder masuk "Umum".
// FAQ: tab FAQ (A pertanyaan, B jawaban, C produk).
const namaVideo = n => n.replace(/\.[a-z0-9]+$/i, '').replace(/\s*\(\d+\)$/, '');
const linkVideo = id => `https://drive.google.com/file/d/${id}/view`;

function kartuVideo(v) {
  const publik = (v.permissionIds || []).includes('anyoneWithLink'), judul = namaVideo(v.name);
  const wa = 'https://wa.me/?text=' + encodeURIComponent(`Cara pakai Orinesia: ${judul}\n${linkVideo(v.id)}`);
  return `<div class="vid" data-v="${esc(v.id)}"><h3>${esc(judul)}</h3><div class="putar"><button type="button" class="primary" data-a="putar">Putar video</button></div>
    ${publik ? `<a class="tombol" href="${esc(wa)}" target="_blank" rel="noopener">Kirim lewat WhatsApp</a><button type="button" data-a="qr">Tampilkan QR</button><div class="qr"></div>`
      : '<small class="warn">SPG belum bisa buka: di Drive, ubah akses video ini jadi "Siapa saja yang punya link".</small>'}
    <a class="tombol" href="${esc(linkVideo(v.id))}" target="_blank" rel="noopener">Buka di Drive</a></div>`;
}
function pasangVideo(el) {
  const id = el.dataset.v;
  el.querySelector('[data-a="putar"]').onclick = () => {
    el.querySelector('.putar').innerHTML = `<iframe src="https://drive.google.com/file/d/${encodeURIComponent(id)}/preview" allow="autoplay; fullscreen" allowfullscreen title="Video"></iframe>`;
  };
  const b = el.querySelector('[data-a="qr"]');
  if (b) b.onclick = () => {
    const kotak = el.querySelector('.qr');
    if (kotak.innerHTML) { kotak.innerHTML = ''; return; }
    const q = qrcode(0, 'M'); q.addData(linkVideo(id)); q.make();
    kotak.innerHTML = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
  };
}
async function tabVideo() {
  const login = signIn();
  show('video');
  if (!$('vdList').innerHTML) $('vdList').innerHTML = '<div class="card">Memuat...</div>';
  try {
    await login;
    const cari = (q, fields) => api('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=200&orderBy=name&fields=' + encodeURIComponent(`files(${fields})`) + '&q=' + encodeURIComponent(q + ' and trashed=false')).then(r => r.files);
    const [folder, faq] = await Promise.all([
      cari(`'${CONFIG.VIDEO_ID}' in parents and mimeType='application/vnd.google-apps.folder'`, 'id,name'),
      read('FAQ!A2:C').catch(() => [])
    ]);
    const induk = [CONFIG.VIDEO_ID, ...folder.map(f => f.id)].map(id => `'${id}' in parents`).join(' or ');
    const video = await cari(`(${induk}) and mimeType contains 'video/'`, 'id,name,permissionIds,parents');
    const lipat = (judul, n, isi) => `<details class="card"><summary>${esc(judul)} (${n})</summary>${isi}</details>`;
    const grupVideo = [...folder, { id: CONFIG.VIDEO_ID, name: 'Umum' }].map(f => ({ nama: f.name, isi: video.filter(v => (v.parents || []).includes(f.id)) })).filter(g => g.isi.length);
    $('vdList').innerHTML = grupVideo.map(g => lipat(g.nama, g.isi.length, g.isi.map(kartuVideo).join(''))).join('') || '<div class="card">Belum ada video.</div>';
    $('vdList').querySelectorAll('.vid').forEach(pasangVideo);
    const produk = new Map();
    faq.filter(r => r[0] && r[1]).forEach(r => { const p = String(r[2] || 'Umum').trim(); if (!produk.has(p)) produk.set(p, []); produk.get(p).push(r); });
    $('faqList').innerHTML = [...produk].map(([p, list]) => lipat(p, list.length, list.map(r => `<details class="tanya"><summary>${esc(r[0])}</summary><p>${esc(r[1])}</p></details>`).join(''))).join('') || '<div class="card">Belum ada FAQ.</div>';
  } catch (e) { $('vdList').innerHTML = ''; fail(e); }
}
$('tabVideo').onclick = tabVideo;
