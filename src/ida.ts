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

export function generateIdaLicense(): string {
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
      name: 'auth',
      email: 'admin@hex-rays.com',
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
          owner: 'auth',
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
