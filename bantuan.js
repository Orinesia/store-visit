// Video cara pakai dan FAQ. Video = semua file video di folder Drive (judul = nama file). FAQ = tab FAQ.
const namaVideo = n => n.replace(/\.[a-z0-9]+$/i, '').replace(/\s*\(\d+\)$/, '');
const linkVideo = id => `https://drive.google.com/file/d/${id}/view`;

function kartuVideo(v) {
  const publik = (v.permissionIds || []).includes('anyoneWithLink'), judul = namaVideo(v.name);
  const wa = 'https://wa.me/?text=' + encodeURIComponent(`Cara pakai Orinesia: ${judul}\n${linkVideo(v.id)}`);
  return `<div class="card" data-v="${esc(v.id)}"><h3>${esc(judul)}</h3><div class="putar"><button type="button" class="primary" data-a="putar">Putar video</button></div>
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
    const q = `'${CONFIG.VIDEO_ID}' in parents and mimeType contains 'video/' and trashed=false`;
    const [v, faq] = await Promise.all([
      api('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=100&orderBy=name&fields=files(id,name,permissionIds)&q=' + encodeURIComponent(q)),
      read('FAQ!A2:B').catch(() => [])
    ]);
    $('vdList').innerHTML = v.files.map(kartuVideo).join('') || '<div class="card">Belum ada video.</div>';
    $('vdList').querySelectorAll('.card[data-v]').forEach(pasangVideo);
    const isi = faq.filter(r => r[0] && r[1]);
    $('faqList').innerHTML = isi.length ? isi.map(r => `<details class="card"><summary>${esc(r[0])}</summary><p>${esc(r[1])}</p></details>`).join('') : '<div class="card">Belum ada FAQ.</div>';
  } catch (e) { $('vdList').innerHTML = ''; fail(e); }
}
$('tabVideo').onclick = tabVideo;
