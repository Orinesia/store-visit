// Tanda pengenal: ketuk nama di atas. Data dari tab Profil, gambar kartu dari Drive (privat, tidak di GitHub).
const KEY_KARTU = 'orinesia-kartu';
const simpananKartu = () => { try { const k = JSON.parse(localStorage.getItem(KEY_KARTU)); return k && me && k.email === me.email ? k : null; } catch (e) { return null; } };

async function gambarDrive(id) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) throw new Error('Kartu tidak bisa dibuka. Minta admin share folder Tanda Pengenal ke email kamu.');
  const b = await r.blob();
  return new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b); });
}
function isiProfil(k) {
  $('pfBody').innerHTML = `<div class="card"><h3>${esc(k ? k.nama : me.name || me.email)}</h3>
    ${k && k.jabatan ? `<div>${esc(k.jabatan)}</div>` : ''}<small>Login: ${esc(me.email)}</small></div>`
    + (k && k.depan ? `<img class="idcard" src="${k.depan}" alt="Tanda pengenal ${esc(k.nama)}">` + (k.belakang ? `<img class="idcard" src="${k.belakang}" alt="Bagian belakang kartu">` : '')
      : '<div class="card">Belum ada tanda pengenal untuk email ini.</div>');
}
async function tabProfil() {
  if (!me) return;
  const lama = simpananKartu();
  show('profil');
  if (lama) return isiProfil(lama), perbarui().catch(() => {}); // tampil dulu walau sinyal jelek
  $('pfBody').innerHTML = '<div class="card">Memuat...</div>';
  try { await perbarui(); } catch (e) { isiProfil(null); fail(e); }
}
async function perbarui() {
  await signIn();
  const r = (await read('Profil!A2:E')).find(r => String(r[0] || '').trim().toLowerCase() === me.email.toLowerCase());
  if (!r) { try { localStorage.removeItem(KEY_KARTU); } catch (e) {} return isiProfil(null); }
  const lama = simpananKartu(), sama = lama && lama.idDepan === r[3] && lama.idBelakang === r[4];
  const k = { email: me.email, nama: r[1] || me.name, jabatan: r[2] || '', idDepan: r[3], idBelakang: r[4],
    depan: sama ? lama.depan : r[3] ? await gambarDrive(r[3]) : '', belakang: sama ? lama.belakang : r[4] ? await gambarDrive(r[4]) : '' };
  try { localStorage.setItem(KEY_KARTU, JSON.stringify(k)); } catch (e) {}
  isiProfil(k);
}
$('who').onclick = $('tabPf').onclick = tabProfil;
