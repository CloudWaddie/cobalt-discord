import { createHash } from 'node:crypto';
// Generates an IDA license file (idapro.hexlic) from the embedded key material.
// Ported from keygen.js (IDA 9.4 beta1). May not work for other versions.

const cModulus = Buffer.from('3f0307607fed562fd5a163adc40fcc603373caa28414e64cdc4552a555b13ad4b3ad0a812800a03195300fd71634b90edb0d69ea710efebb2b0b9e72da2effb149de70bcbfa94b86af01ce455dbbd5fa987207651c7b60c2e4cafd0654188d98c30f64dc084d8547f0ac32db91124af82b3b15bf922a31f1d5e332f27615cea7', 'hex');
const privateKey = Buffer.from('8b3f5fdfad7f87239734c530e2ecebeb4fa48d79518756c15fd54636801cf7ea6367100566bf8b52b16bec05258d8426ea94c15841ab2d37802c07349df4c208584e86d25a6bfb82966cb2ddcd3d654e9994e814ca470577362a937cc984e404a0b68d173aab3180130118e1b03ed209a9d8757560a85a3c9b0d3380e7907c4f', 'hex');

const V54 = 127;
const V56 = 95;
const PADKEY = Buffer.from('e2a7c300dfcc777f89b57500d8151c7fb1d97b3f9f170393311234ceeb9e377ae2a7c300dfcc777f89b57500d8151c7fb1d97b3f9f170393311234ceeb9e377ae2a7c300dfcc777f89b57500d8151c7fb1d97b3f9f170393311234ceeb9e377ae2a7c300dfcc777f89b57500d8151c7fb1d97b3f9f170393311234ceeb9e37', 'hex');

function sort(obj: any): string {
  if (Array.isArray(obj)) {
    return '[' + obj.map(sort).join(',') + ']';
  } else if (obj && typeof obj === 'object' && obj !== null) {
    const keys = Object.keys(obj).sort();
    return '{' + keys.map(k => '"' + k + '":' + sort(obj[k])).join(',') + '}';
  }
  return JSON.stringify(obj);
}

function encrypt(message: Buffer): Buffer {
  let modulusBuf = 0n;
  for (let i = cModulus.length - 1; i >= 0; i--) modulusBuf = (modulusBuf << 8n) + BigInt(cModulus[i]);

  let keyBuf = 0n;
  for (let i = privateKey.length - 1; i >= 0; i--) keyBuf = (keyBuf << 8n) + BigInt(privateKey[i]);

  const reversed = Buffer.from(message).reverse();

  let msgBuf = 0n;
  for (let i = reversed.length - 1; i >= 0; i--) msgBuf = (msgBuf << 8n) + BigInt(reversed[i]);

  let base = msgBuf % modulusBuf, exponent = keyBuf, modulus = modulusBuf, encryptedBigInt = 1n;
  while (exponent > 0n) {
    if (exponent % 2n === 1n) encryptedBigInt = (encryptedBigInt * base) % modulus;
    exponent >>= 1n;
    base = (base * base) % modulus;
  }

  const bytes: number[] = [];
  for (let buffer = encryptedBigInt; buffer > 0n; buffer >>= 8n) bytes.push(Number(buffer & 0xFFn));
  return Buffer.from(bytes);
}

function sign(payload: any): string {
  const dataStr = sort({ payload });
  const hash = createHash('sha256').update(dataStr).digest();

  const U = Buffer.alloc(V54, 0);
  hash.copy(U, V56);
  const block = Buffer.alloc(V54);
  for (let i = 0; i < V54; i++) block[i] = U[i] ^ PADKEY[i];
  if (block[0] === 0) block[0] ^= 1;

  const sig = encrypt(block);
  const out = Buffer.alloc(128, 0);
  sig.copy(out, 0);
  return out.toString('hex').toUpperCase();
}

export function generateIdaLicense(options: { name?: string; email?: string } = {}): string {
  const name = options.name ?? 'auth';
  const email = options.email ?? 'admin@hex-rays.com';
  const addonsList = [
    'LUMINA', 'TEAMS',
    'HEXX86', 'HEXX64', 'HEXARM', 'HEXARM64',
    'HEXMIPS', 'HEXMIPS64', 'HEXPPC', 'HEXPPC64',
    'HEXRV', 'HEXRV64', 'HEXARC', 'HEXARC64',
    'HEXV850', 'HEXDALVIK', 'HEXTRICORE', 'HEXQDSP6',
    'MALWARE',
  ];

  const license: any = {
    header: { version: 1 },
    payload: {
      name,
      email,
      licenses: [
        {
          description: 'license',
          edition_id: 'ida-pro',
          id: '14-0000-FFFF-88',
          license_type: 'named',
          product: 'IDA',
          seats: 1,
          start_date: '2024-08-10 00:00:00',
          end_date: '2033-12-31 23:59:59',
          issued_on: '2025-07-20 00:00:00',
          owner: name,
          product_id: 'IDAPRO',
          product_version: '9.5',
          add_ons: [],
          features: [],
        },
      ],
    },
  };

  addonsList.forEach((addon, i) => {
    license.payload.licenses[0].add_ons.push({
      id: `48-1337-B00B-${String(i + 1).padStart(2, '0')}`,
      code: addon,
      owner: license.payload.licenses[0].id,
      start_date: '2025-07-20 00:00:00',
      end_date: '2033-12-31 23:59:59',
    });
  });

  license.signature = sign(license.payload);
  return sort(license);
}


const reMod = Buffer.from('edfd42cbf978546e8911225884436c57140525650bcf6ebfe80edbc5fb1de68f4c66c29cb22eb668788afcb0abbb718044584b810f8970cddf227385f75d5dddd91d4f18937a08aa83b28c49d12dc92e7505bb38809e91bd0fbd2f2e6ab1d2e33c0c55d5bddd478ee8bf845fcef3c82b9d2929ecb71f4d1b3db96e3a8e7aaf93', 'hex');
const ieKey = Buffer.from('77c86abbb7f3bb134436797b68ff47beb1a5457816608dbfb72641814dd464dd640d711d5732d3017a1c4e63d835822f00a4eab619a2c4791cf33f9f57f9c2ae4d9eed9981e79ac9b8f8a411f68f25b9f0c05d04d11e22a3a0d8d4672b56a61f1532282ff4e4e74759e832b70e98b9d102d07e9fb9ba8d15810b144970029874', 'hex');

function encryptV2(message: Buffer): Buffer {
  let modulusBuf = 0n;
  for (let i = reMod.length - 1; i >= 0; i--) modulusBuf = (modulusBuf << 8n) + BigInt(reMod[i]);

  let keyBuf = 0n;
  for (let i = ieKey.length - 1; i >= 0; i--) keyBuf = (keyBuf << 8n) + BigInt(ieKey[i]);

  const reversed = Buffer.from(message).reverse();

  let msgBuf = 0n;
  for (let i = reversed.length - 1; i >= 0; i--) msgBuf = (msgBuf << 8n) + BigInt(reversed[i]);

  let base = msgBuf % modulusBuf, exponent = keyBuf, modulus = modulusBuf, encryptedBigInt = 1n;
  while (exponent > 0n) {
    if (exponent % 2n === 1n) encryptedBigInt = (encryptedBigInt * base) % modulus;
    exponent >>= 1n;
    base = (base * base) % modulus;
  }

  const bytes: number[] = [];
  for (let buffer = encryptedBigInt; buffer > 0n; buffer >>= 8n) bytes.push(Number(buffer & 0xFFn));
  return Buffer.from(bytes);
}

export function generateIdaLicenseV2(options: { name?: string; email?: string } = {}): string {
  const name = options.name ?? '';
  const email = options.email ?? '';
  const addonsList = [
    'LUMINA', 'TEAMS',
    'HEXX86', 'HEXX64', 'HEXARM', 'HEXARM64',
    'HEXMIPS', 'HEXMIPS64', 'HEXPPC', 'HEXPPC64',
    'HEXRV', 'HEXRV64', 'HEXARC', 'HEXARC64',
  ];

  const license: any = {
    header: { version: 1 },
    payload: {
      name,
      email,      licenses: [
        {
          description: 'license',
          edition_id: 'ida-pro',
          id: '14-0000-FFFF-88',
          license_type: 'named',
          product: 'IDA',
          seats: 1,
          start_date: '2024-08-10 00:00:00',
          end_date: '2033-12-31 23:59:59',
          issued_on: '2025-07-20 00:00:00',
          owner: name,          product_id: 'IDAPRO',
          product_version: '9.2',
          add_ons: [],
          features: [],
        },
      ],
    },
  };

  addonsList.forEach((addon, i) => {
    license.payload.licenses[0].add_ons.push({
      id: `48-1337-B00B-${String(i + 1).padStart(2, '0')}`,
      code: addon,
      owner: license.payload.licenses[0].id,
      start_date: '2025-07-20 00:00:00',
      end_date: '2033-12-31 23:59:59',
    });
  });

  const dataStr = sort({ payload: license.payload });
  const hash = createHash('sha256').update(dataStr).digest();
  const block = Buffer.alloc(128, 0);
  block.fill(66, 0, 33);
  hash.copy(block, 33);
  license.signature = encryptV2(block).toString('hex').toUpperCase();
  return sort(license);
}


const PATCH_SEARCH = Buffer.from('29f4481f796f9f66f2ff13cc4ab5b54f60845db603ba2c0bac8a9bc4b6cbdefc5c62bfc2f5ee850ac45ea97ad347e8b56dba5085af8c8aad9cc2ec626ca78a068006d658f68651da31a0a77c65a70ed73a40d53b08edd403c095aa0bcffa52f313ebcacaaa2ce5024a4e2b9aa70fc6092f38ae094d71e43f7690b5ddd3e9e4f7', 'hex');
const PATCH_REPLACE = Buffer.from('a107b71c8a08ba5350934f7cf6e81be3a24dc2e35f7200d80cbd70b37ed6811dd2146d3cb7e20ad19b2544c0ef14c5c66ffbbdf226ec3f3d544c04385303ca4a7179299340022f5d50948bcf8a60307e2c196329e51a5296dc419e40fef3ef7c6f015a09ebd979e79615338985643e666c14897f9f597e11f44341f496d56861', 'hex');

export function patchIdaBinary(input: Buffer): { buffer: Buffer; replacements: number } {
  const buf = Buffer.from(input);
  let count = 0;
  let idx = buf.indexOf(PATCH_SEARCH);
  while (idx !== -1) {
    buf.set(PATCH_REPLACE, idx);
    count++;
    idx = buf.indexOf(PATCH_SEARCH, idx + PATCH_SEARCH.length);
  }
  return { buffer: buf, replacements: count };
}

export const IDA_MIRRORS = [
  'https://trap.fail (master)',
  'https://gdb.su',
  'https://hexrays.su',
  'https://hexrays.xs5.ch',
  'http://hexrayst6tfcqxausqtn2dlhngdcvkzux57df6ryrsxi3maupcvzn7id.onion',
];

export const IDA_MAGNETS: { label: string; magnet: string }[] = [
  { label: 'Assist 1.2.0', magnet: 'magnet:?xt=urn:btih:39262f6881a7cf6b6f7af7f77e2bed15ecd19128&dn=Assist120&xl=460766720&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'Assist 1.1.0', magnet: 'magnet:?xt=urn:btih:bded964849fb9a31fe6922182ce074735e0b1117&dn=Assist110&xl=218061748&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'Assist 1.0.2', magnet: 'magnet:?xt=urn:btih:c3057eed3952d877cca6729ab81062cdd265f983&dn=Assist102&xl=202876138&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'Assist 1.0.1', magnet: 'magnet:?xt=urn:btih:5c65201c6d3f1508a5a815e9f1eab16e785d9d48&dn=Assist101&xl=188915016&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'IDA Pro 9.5.261026 - 10/27/2026', magnet: 'magnet:?xt=urn:btih:ed810311f1af78b9f9872da12076d2a413bd9ae5&dn=ida95&xl=5820581379&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'IDA Pro 9.5.261001 Beta 1 - 10/03/2026', magnet: 'magnet:?xt=urn:btih:ffb182b7024f3356722c6082663ab5a83817dcb2&dn=ida95b1&xl=4756528480&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'IDA Pro 9.4.260915 SP1 - 09/24/2026', magnet: 'magnet:?xt=urn:btih:9abff06f074734094e5a241bbd83d33b279508e2&dn=ida94sp1&xl=3682681299&tr=udp%3A%2F%2Ftracker.corpscorp.online%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftracker.7471.top%3A443%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.nyaa.vc%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.waaa.moe%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce' },
  { label: 'IDA Pro 9.4.260714 Hotfix - 07/15/2026', magnet: 'magnet:?xt=urn:btih:2b0e738cd3762331db0c16e47ac386c85cf65a4c&dn=ida94hotfix&xl=3681781199&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=http%3A%2F%2Fipv4.rer.lol%3A2710%2Fannounce&tr=udp%3A%2F%2Fopen.demonii.com%3A1337%2Fannounce&tr=udp%3A%2F%2Ftracker.dler.com%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.bt4g.com%3A2095%2Fannounce' },
  { label: 'IDA Pro 9.4.260713 - 07/14/2026', magnet: 'magnet:?xt=urn:btih:030c6b9ae9abb8a9af07863c30ce69475100a76b&dn=ida94&xl=3681934918&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=http%3A%2F%2Flucke.fenesisu.moe%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=udp%3A%2F%2Ftracker.1h.is%3A1337%2Fannounce&tr=http%3A%2F%2Fipv4.rer.lol%3A2710%2Fannounce&tr=https%3A%2F%2Ftracker.manager.v6.navy%3A443%2Fannounce&tr=udp%3A%2F%2Fopen.demonii.com%3A1337%2Fannounce&tr=udp%3A%2F%2Ftracker.tryhackx.org%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.4.260610b1 - 06/10/2026', magnet: 'magnet:?xt=urn:btih:2549ce21f48e12141ca4259cd50da8a09a118d10&dn=ida94b1&xl=4117950205&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=http%3A%2F%2Flucke.fenesisu.moe%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=udp%3A%2F%2Ftracker.1h.is%3A1337%2Fannounce&tr=http%3A%2F%2Fipv4.rer.lol%3A2710%2Fannounce&tr=https%3A%2F%2Ftracker.manager.v6.navy%3A443%2Fannounce&tr=udp%3A%2F%2Fopen.demonii.com%3A1337%2Fannounce&tr=udp%3A%2F%2Ftracker.tryhackx.org%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.3.260421 - 05/04/2026', magnet: 'magnet:?xt=urn:btih:57bd6e22aa74309330f6613c0cf9302edd1c586e&xt=urn:btmh:12209a2919bd4b6517d5df765e66dc9fc2f7173231e17bbe78056f4d75e60dc37455&dn=ida93sp2&xl=6803161088&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.demonii.com%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.tracker.cl%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Fvito-tracker.space%3A6969%2Fannounce&tr=udp%3A%2F%2Fvito-tracker.duckdns.org%3A6969%2Fannounce&tr=udp%3A%2F%2Fudp.tracker.projectk.org%3A23333%2Fannounce&tr=udp%3A%2F%2Ftracker.torrust-demo.com%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=udp%3A%2F%2Ftracker.theoks.net%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.qu.ax%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.plx.im%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.gmi.gd%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.fnix.net%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.004430.xyz%3A1337%2Fannounce&tr=udp%3A%2F%2Ftracker-udp.gbitt.info%3A80%2Fannounce&tr=udp%3A%2F%2Ftr4ck3r.duckdns.org%3A6969%2Fannounce&tr=udp%3A%2F%2Ftorrents.tmtime.dev%3A6969%2Fannounce&tr=udp%3A%2F%2Fmartin-gebhardt.eu%3A25%2Fannounce&tr=udp%3A%2F%2Fipv4announce.sktorrent.eu%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.3.260327 - 03/28/2026', magnet: 'magnet:?xt=urn:btih:32c56c8bd735b457ad7d620a6b9d554b1438f9ae&dn=ida93sp1&xl=4459641133&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=http%3A%2F%2Flucke.fenesisu.moe%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=udp%3A%2F%2Ftracker.1h.is%3A1337%2Fannounce&tr=http%3A%2F%2Fipv4.rer.lol%3A2710%2Fannounce&tr=https%3A%2F%2Ftracker.manager.v6.navy%3A443%2Fannounce&tr=udp%3A%2F%2Fopen.demonii.com%3A1337%2Fannounce&tr=udp%3A%2F%2Ftracker.tryhackx.org%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.3.260213 - 02/14/2026', magnet: 'magnet:?xt=urn:btih:4520c7a7369ef43b7da462cabb85c44c23493158&dn=ida93&xl=4467442676&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=http%3A%2F%2Flucke.fenesisu.moe%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=udp%3A%2F%2Ftracker.1h.is%3A1337%2Fannounce&tr=http%3A%2F%2Fipv4.rer.lol%3A2710%2Fannounce&tr=https%3A%2F%2Ftracker.manager.v6.navy%3A443%2Fannounce&tr=udp%3A%2F%2Fopen.demonii.com%3A1337%2Fannounce&tr=udp%3A%2F%2Ftracker.tryhackx.org%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.2.250908 - 09/08/2025', magnet: 'magnet:?xt=urn:btih:ce86306a417dd64fab8d26a4983a58412008aa9e&dn=ida92&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.qu.ax%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=https%3A%2F%2Ftracker.bjut.jp%3A443%2Fannounce&tr=http%3A%2F%2Ffleira.no%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.1.250226 - 03/11/2025', magnet: 'magnet:?xt=urn:btih:f24cfadb8a66b343bf1ff4f0c1386a5f6991c818&dn=ida91&tr=http%3A%2F%2Ftracker.mywaifu.best%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.qu.ax%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.renfei.net%3A8080%2Fannounce&tr=https%3A%2F%2Ftracker.bjut.jp%3A443%2Fannounce&tr=http%3A%2F%2Ffleira.no%3A6969%2Fannounce' },
  { label: 'IDA Pro 9.0.240925 - 10/01/2024', magnet: 'magnet:?xt=urn:btih:920c1a578e815e9d0e4b843179306cdcb5e8e00d&dn=idapro90rc1' },
  { label: 'IDA Pro 9.0.240925 - 10/01/2024', magnet: 'magnet:?xt=urn:btih:38b0b4be77217147933d97583d1a5b67c96e751b&dn=macos_rel&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Fevan.im%3A6969%2Fannounce&tr=http%3A%2F%2Ftracker.bt4g.com%3A2095%2Fannounce&tr=udp%3A%2F%2Fexplodie.org%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce&tr=https%3A%2F%2Ftrackers.mlsub.net%3A443%2Fannounce&tr=https%3A%2F%2Ftracker.lilithraws.org%3A443%2Fannounce' },
  { label: 'IDA Pro 9.0.240807 - 08/15/2024', magnet: 'magnet:?xt=urn:btih:38d12741f80d444d7e365a0971d26dfc70d23c0c' },
  { label: 'IDA Pro 8.3.230608 - 11/23/2023', magnet: 'magnet:?xt=urn:btih:eb0af3ca688a74f94d88f22c13ab6138ac7455cf' },
  { label: 'IDA Pro 7.7.220118 SP1 - 7/24/2022', magnet: 'magnet:?xt=urn:btih:e50b694c36326da7ca464e1b0bed199f7914db8e' },
];

export function renderIdaHelp(): string {
  const lines: string[] = [];
  lines.push('# IDA mirrors');
  for (const m of IDA_MIRRORS) lines.push(`- ${m}`);
  lines.push('');
  lines.push('# Magnet links');
  for (const { label, magnet } of IDA_MAGNETS) lines.push(`## ${label}\n${magnet}`);
  lines.push('');
  lines.push('# How to use');
  lines.push('1. Download a build from the mirrors/magnets above.');
  lines.push('2. Generate a license with /ida license (9.5 or 9.2 variant) -> idapro.hexlic.');
  lines.push('3. Patch the binary with /ida patch (upload ida.dll/libida.so/etc.) -> patched file.');
  lines.push('4. Place the patched binary and idapro.hexlic in your IDA directory.');
  lines.push('');
  lines.push('# Patching');
  lines.push('Applies to: ida.dll, ida32.dll, libida.so, libida32.so, libida.dylib, libida32.dylib.');
  return lines.join('\n');
}

export function compactMagnet(item: { label: string; magnet: string }): string {
  const hash = item.magnet.match(/urn:btih:([^&]+)/)?.[1] ?? '';
  const rawName = item.magnet.match(/dn=([^&]+)/)?.[1] ?? item.label;
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(rawName)}`;
}
