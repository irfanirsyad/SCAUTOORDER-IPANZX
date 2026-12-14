/**
 * Kartu waktu adzan (Rich HTML): tabel waktu, ayat Al-Qur'an, hadits, dan doa setelah adzan.
 */
import fs from 'node:fs';
import path from 'node:path';
import config from '../config/index.js';
import * as U from './ui15.js';
import { pe } from './emoji.js';
import * as imgHost from './imgHost.js';
import { ASSETS_DIR } from '../storage/paths.js';

export const DATA = {
  subuh: {
    nama: 'Subuh',
    ayat: {
      ar: 'أَقِمِ الصَّلَاةَ لِدُلُوكِ الشَّمْسِ إِلَىٰ غَسَقِ اللَّيْلِ وَقُرْآنَ الْفَجْرِ ۖ إِنَّ قُرْآنَ الْفَجْرِ كَانَ مَشْهُودًا',
      arti: 'Dirikanlah salat sejak matahari tergelincir sampai gelap malam dan (dirikanlah pula salat) Subuh. Sesungguhnya salat Subuh itu disaksikan (oleh malaikat).',
      sumber: 'QS. Al-Isra: 78',
    },
    hadits: 'Dua rakaat sebelum Subuh lebih baik daripada dunia dan seisinya. (HR. Muslim)',
  },
  dzuhur: {
    nama: 'Dzuhur',
    ayat: {
      ar: 'إِنَّ الصَّلَاةَ كَانَتْ عَلَى الْمُؤْمِنِينَ كِتَابًا مَّوْقُوتًا',
      arti: 'Sesungguhnya salat itu adalah kewajiban yang waktunya telah ditentukan atas orang-orang yang beriman.',
      sumber: 'QS. An-Nisa: 103',
    },
    hadits: 'Amalan yang pertama kali dihisab dari seorang hamba pada hari kiamat adalah salatnya. (HR. At-Tirmidzi)',
  },
  ashar: {
    nama: 'Ashar',
    ayat: {
      ar: 'حَافِظُوا عَلَى الصَّلَوَاتِ وَالصَّلَاةِ الْوُسْطَىٰ وَقُومُوا لِلَّهِ قَانِتِينَ',
      arti: 'Peliharalah semua salat dan salat wustha (Ashar). Dan laksanakanlah (salat) karena Allah dengan khusyuk.',
      sumber: 'QS. Al-Baqarah: 238',
    },
    hadits: 'Barang siapa meninggalkan salat Ashar, maka terhapuslah amalnya. (HR. Al-Bukhari)',
  },
  maghrib: {
    nama: 'Maghrib',
    ayat: {
      ar: 'وَأَقِمِ الصَّلَاةَ طَرَفَيِ النَّهَارِ وَزُلَفًا مِّنَ اللَّيْلِ ۚ إِنَّ الْحَسَنَاتِ يُذْهِبْنَ السَّيِّئَاتِ',
      arti: 'Dan laksanakanlah salat pada kedua ujung siang dan pada bagian permulaan malam. Sesungguhnya perbuatan baik menghapus kesalahan-kesalahan.',
      sumber: 'QS. Hud: 114',
    },
    hadits: 'Salat lima waktu menghapus dosa-dosa di antaranya selama dosa besar dijauhi. (HR. Muslim)',
  },
  isya: {
    nama: 'Isya',
    ayat: {
      ar: 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ',
      arti: 'Ingatlah, hanya dengan mengingat Allah hati menjadi tenteram.',
      sumber: 'QS. Ar-Ra\u2019d: 28',
    },
    hadits:
      'Salat paling berat bagi munafik adalah Isya dan Subuh; andai mereka tahu pahalanya, mereka akan mendatanginya. (HR. Al-Bukhari & Muslim)',
  },
};

export const DOA = {
  ar: 'اللَّهُمَّ رَبَّ هَذِهِ الدَّعْوَةِ التَّامَّةِ وَالصَّلَاةِ الْقَائِمَةِ آتِ مُحَمَّدًا الْوَسِيلَةَ وَالْفَضِيلَةَ وَابْعَثْهُ مَقَامًا مَحْمُودًا الَّذِي وَعَدْتَهُ',
  arti: 'Ya Allah, Tuhan pemilik seruan yang sempurna dan salat yang ditegakkan ini, berikanlah kepada Nabi Muhammad wasilah dan keutamaan, dan bangkitkanlah beliau pada kedudukan terpuji yang telah Engkau janjikan.',
};

export function buildAdzanHtml(k, jam, imgUrl) {
  const d = DATA[k] || DATA.dzuhur;
  const ayat = `<b>${d.ayat.ar}</b>\n\n<i>${U.esc(d.ayat.arti)}</i>\n— ${U.esc(d.ayat.sumber)}`;
  const doa = `<b>${DOA.ar}</b>\n\n<i>${U.esc(DOA.arti)}</i>`;
  return (
    (imgUrl ? `<img src="${U.escAttr(imgUrl)}"/>` : '') +
    U.rmJudul('🕌', U.mb(`WAKTU ADZAN ${d.nama.toUpperCase()}`)) +
    '\n' +
    U.rmTabel([
      [`${U.ce('waktu')} Waktu`, `<b>${jam} WIB</b>`],
      [`${U.ce('globe')} Zona`, 'Jakarta (WIB)'],
      [`${U.ce('check')} Pengingat`, `Mari tunaikan salat <b>${d.nama}</b> tepat waktu`],
    ]) +
    '\n' +
    U.rmLipat(`${U.ce('catatan')} <b>Ayat Pengingat</b>`, ayat) +
    '\n' +
    U.rmLipat(`${U.ce('star')} <b>Hadits</b>`, U.esc(d.hadits)) +
    '\n' +
    U.rmLipat(`${U.ce('bel')} <b>Doa Setelah Adzan</b>`, doa) +
    '\n' +
    U.rmSorot(
      `${U.ce('sparkle')} <b>Hentikan sejenak aktivitasmu.</b>\nSemoga Allah menerima ibadah kita semua. Aamiin.`
    )
  );
}

export function getAdzanPhotoPath(k) {
  return path.join(ASSETS_DIR, 'adzan', `${k}.jpg`);
}

export function getAdzanAudioPath() {
  return path.join(ASSETS_DIR, 'adzan.mp3');
}

/**
 * Siapkan paket pesan adzan (HTML Rich + path foto/audio + hosted imgUrl).
 */
export async function buildAdzanMessage(k, jam) {
  const photoPath = getAdzanPhotoPath(k);
  const audioPath = getAdzanAudioPath();
  let imgUrl = null;
  if (fs.existsSync(photoPath)) {
    try {
      imgUrl = await imgHost.hostFile(photoPath);
    } catch (_) {
      imgUrl = null;
    }
  }
  return {
    html: buildAdzanHtml(k, jam, imgUrl),
    imgUrl,
    photoPath: fs.existsSync(photoPath) ? photoPath : null,
    audioPath: fs.existsSync(audioPath) ? audioPath : null,
    botName: config.botName,
    pe,
  };
}

export default {
  DATA,
  DOA,
  buildAdzanHtml,
  getAdzanPhotoPath,
  getAdzanAudioPath,
  buildAdzanMessage,
};
